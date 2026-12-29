import { DEFAULT_ORDER_SOURCE_MAP } from '../../external-points/external-order.config';
import { classifyPancakeOrder, payloadForStorage } from '../../external-points/external-order.mapper';
import { payloadId } from './pancake-payload';
import { NOTE_ORDER_CODE, pancakeEventData } from './pancake-webhook-dedupe';

type Data = Record<string, unknown>;

const asRecord = (v: unknown): Data | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Data) : null);

function pick(src: Data | null, keys: readonly string[]): Data {
  const out: Data = {};
  for (const k of keys) if (src && src[k] !== undefined) out[k] = src[k];
  return out;
}

/** Ô mà PancakeProcessor đọc thêm ngoài phần payloadForStorage đã giữ. Bộ xử lý đọc ô mới thì phải thêm ở đây, nếu không ô đó luôn trống. */
const PROCESSOR_FIELDS = [
  'shop_id', 'type', 'cod', 'prepaid', 'bank_payment', 'is_paid', 'payment_status', 'shipping_status', 'tracking_link', 'partner_name',
  'invoice_url', 'variation_id', 'remain_quantity',
] as const;

/**
 * Bản payload lưu ở `pancake_webhook_events.rawPayload` (giữ 90 ngày): đủ ô để xử lý và chạy lại, không có tên, địa chỉ, email, ghi chú tự
 * do. SĐT chỉ giữ ở đơn không phải đơn Tubu, vì ghép đơn chat/sàn với thành viên cần đúng số đó; đơn Tubu đã có SĐT trong bảng orders.
 */
export function pancakePayloadForStorage(body: unknown): Data {
  const payload = asRecord(body) ?? {};
  const data = pancakeEventData(payload);
  const kept = orderForStorage(data);
  return data === payload ? { ...pick(payload, ['event']), ...kept } : { ...pick(payload, ['event', 'type', 'shop_id']), data: kept };
}

function orderForStorage(data: Data): Data {
  const out: Data = { ...payloadForStorage(data), ...pick(data, PROCESSOR_FIELDS) };
  const partner = asRecord(data['partner']);
  if (partner) out['partner'] = { ...pick(partner, ['partner_name', 'partner_status', 'printed_form']), ...asRecord(out['partner']) };
  const externalCode = asRecord(data['extension'])?.['external_order_id'];
  if (typeof externalCode === 'string') out['extension'] = { external_order_id: externalCode };
  const code = typeof data['note'] === 'string' ? data['note'].match(NOTE_ORDER_CODE)?.[1] : undefined;
  if (code) out['note'] = `Order code: ${code}`;
  if (classifyPancakeOrder(data, DEFAULT_ORDER_SOURCE_MAP).kind !== 'APP') {
    Object.assign(out, pick(data, ['bill_phone_number']));
    const shipping = pick(asRecord(data['shipping_address']), ['phone_number']);
    const customer = pick(asRecord(data['customer']), ['phone_numbers']);
    if (Object.keys(shipping).length > 0) out['shipping_address'] = shipping;
    if (Object.keys(customer).length > 0) out['customer'] = customer;
  }
  return out;
}

/** `shop_id` của sự kiện, ở đơn hoặc ở vỏ {event, data}; null khi thiếu hay không đọc được. */
export function pancakePayloadShopId(rawPayload: unknown): string | null {
  return payloadId(pancakeEventData(rawPayload)['shop_id']) ?? payloadId(asRecord(rawPayload)?.['shop_id']);
}

const FIELD_NAME = /^[a-z][a-z0-9_]{0,39}$/i;
const MAX_FIELD_NAMES = 200;

/** TÊN các trường của payload (tới tầng 3, mảng xem phần tử đầu), không bao giờ có giá trị: để đối chiếu hợp đồng field với payload thật. */
export function pancakePayloadFieldNames(body: unknown): string[] {
  const names = new Set<string>();
  const walk = (node: unknown, prefix: string, depth: number): void => {
    const rec = asRecord(Array.isArray(node) ? node[0] : node);
    if (!rec || depth > 3) return;
    for (const [key, value] of Object.entries(rec)) {
      if (names.size >= MAX_FIELD_NAMES) return;
      if (!FIELD_NAME.test(key)) continue;
      names.add(prefix + key);
      walk(value, `${prefix}${key}.`, depth + 1);
    }
  };
  walk(body, '', 1);
  return [...names].sort();
}
