import { ANY_TUBU_ORDER_CODE_RE } from '@tubutree/shared-types';
import { parseTypedVnPhone } from '../../common/phone';
import { foldVietnamese } from '../catalog/search-text';
import { pancakeEventOrderCode } from '../integrations/pancake/pancake-webhook-dedupe';
import { RECIPIENT_PAYLOAD_KEY, recipientFingerprint } from './claim-trust-signals';
import type { OrderSourceMap } from './external-order.config';
import { parseOrderPhoneForMatch, visibleDigits, type OrderPhonePattern } from './order-phone-match';

/**
 * Hàm thuần nhận biết và đọc đơn Pancake ngoài app. Tên field theo Pancake POS Open API; chưa có payload webhook thật
 * để đối chiếu (xem docs/launch/deploy-rollback-runbook.md, "Bắt payload thật"), nên mọi hàm đọc lỏng và trả null thay vì ném.
 */

type Data = Record<string, unknown>;

export type ExternalOrderKind = 'APP' | 'MARKETPLACE' | 'CHAT' | 'UNKNOWN';
export type ExternalOrderStatusName = 'OPEN' | 'DELIVERED' | 'RETURNING' | 'RETURNED' | 'CANCELLED' | 'PARTIAL_RETURN' | 'DELETED';

export interface OrderClass {
  kind: ExternalOrderKind;
  /** Tên sàn (shopee, lazada, tiktok…) khi biết; luôn null với đơn không phải sàn. */
  channel: string | null;
}

/** Mã đơn Tubu ở custom_id: mã ngắn TB/DL/TS hoặc mã dài cũ TUBU/TUBUSUB/DLR + số (cùng khuôn với common/order-code). */
const TUBU_CUSTOM_ID = ANY_TUBU_ORDER_CODE_RE;
const APP_TAGS: ReadonlySet<string> = new Set(['MINIAPP', 'WEB']);

const asRecord = (v: unknown): Data | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Data) : null);

/** Số hữu hạn từ số hoặc chuỗi số (id sàn có thể âm); còn lại null. */
function finiteNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim()) : NaN;
  return Number.isFinite(n) ? n : null;
}

const part = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

/** Khoá nguồn đơn: `order_sources|account|marketplace_id`. Bảng "nguồn đã thấy" của admin và `chatSources` dùng đúng khoá này. */
export function sourceKeyOf(data: Data): string {
  return `${part(data['order_sources'])}|${part(data['account'])}|${part(data['marketplace_id'])}`;
}

function tagNames(data: Data): string[] {
  const raw = data['tags'];
  const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  return items
    .map((t) => (typeof t === 'string' ? t : (asRecord(t)?.['name'] ?? '')))
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim().toUpperCase());
}

function isAppOrder(data: Data): boolean {
  if (pancakeEventOrderCode(data) !== null) return true;
  const customId = data['custom_id'];
  if (typeof customId === 'string' && TUBU_CUSTOM_ID.test(customId.trim())) return true;
  return tagNames(data).some((t) => APP_TAGS.has(t));
}

/**
 * APP (đơn đặt trong app, không bao giờ là đơn ngoài) | MARKETPLACE | CHAT | UNKNOWN. Đơn app thắng mọi dấu hiệu khác:
 * một đơn Tubu mà nhân viên gắn nhầm nguồn sàn vẫn là đơn app.
 */
export function classifyPancakeOrder(data: Data, map: OrderSourceMap): OrderClass {
  if (isAppOrder(data)) return { kind: 'APP', channel: null };
  const marketplaceId = finiteNumber(data['marketplace_id']);
  const channel = marketplaceId === null ? undefined : map.marketplaceIds[String(marketplaceId)];
  if (channel !== undefined) return { kind: 'MARKETPLACE', channel };
  if (data['is_from_ecommerce'] === true) return { kind: 'MARKETPLACE', channel: null };
  if (map.chatSources.includes(sourceKeyOf(data))) return { kind: 'CHAT', channel: null };
  return { kind: 'UNKNOWN', channel: null };
}

/** Chữ hoa, bỏ khoảng trắng, gạch ngang và gạch dưới; chỉ nhận A-Z0-9 dài 8–30, còn lại null. */
export function normalizeTrackingCode(raw: unknown): string | null {
  const text = typeof raw === 'string' ? raw : typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : null;
  if (text === null) return null;
  const code = text.toUpperCase().replace(/[\s_-]+/g, '');
  return /^[A-Z0-9]{8,30}$/.test(code) ? code : null;
}

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Mã đơn trên sàn mà Pancake dùng làm `id` của đơn sàn. Dò PROD 27/11 (W44, 50 đơn mỗi sàn): `invoice_info_list` không có ở cả 3 sàn,
 * còn `id` của đơn sàn là mã đơn khách thấy trên app sàn (Lazada 15 số, TikTok 18 số, Shopee 14 ký tự), không trùng giữa các đơn và
 * `search` tra ra đúng đơn 10/10 mỗi sàn. Đơn POS/chat không có `marketplace_id` nên `id` nội bộ của Pancake không bao giờ thành mã.
 * Số vượt Number.MAX_SAFE_INTEGER đã mất chữ số khi parse JSON nên bỏ.
 */
export function marketplaceOrderIdCode(data: Data): string | null {
  const marketplaceId = finiteNumber(data['marketplace_id']);
  if ((marketplaceId === null || marketplaceId === 0) && data['is_from_ecommerce'] !== true) return null;
  const id = data['id'];
  if (typeof id === 'number' && !Number.isSafeInteger(id)) return null;
  return normalizeTrackingCode(id);
}

/**
 * Mã vận đơn và mã đơn sàn đã chuẩn hoá, không trùng, theo thứ tự ưu tiên (phần tử đầu là mã chính). Mã đơn sàn lấy từ `id` đứng cuối
 * để mã chính của đơn đã có vận đơn không đổi.
 */
export function extractTrackingCodes(data: Data): string[] {
  const partner = asRecord(data['partner']);
  const raw: unknown[] = [
    partner?.['extend_code'],
    ...asArray(partner?.['extend_update']).map((u) => asRecord(u)?.['tracking_id']),
    data['order_number_vtp'],
    ...asArray(data['invoice_info_list']).map((i) => asRecord(i)?.['order_sn']),
    data['tracking_number'],
    marketplaceOrderIdCode(data),
  ];
  const codes: string[] = [];
  for (const r of raw) {
    const code = normalizeTrackingCode(r);
    if (code && !codes.includes(code)) codes.push(code);
  }
  return codes;
}

/** Mã đơn trên sàn đã chuẩn hoá: `invoice_info_list[].order_sn`, không có thì `id` của đơn sàn; null khi không có. */
export function marketplaceOrderSn(data: Data): string | null {
  for (const i of asArray(data['invoice_info_list'])) {
    const sn = normalizeTrackingCode(asRecord(i)?.['order_sn']);
    if (sn) return sn;
  }
  return marketplaceOrderIdCode(data);
}

/** Đơn Pancake mang đúng mã `code` (đã chuẩn hoá): vị từ của tra Pancake (`search` là tìm chữ tự do) và của bản dò. */
export function orderCarriesCode(data: Data, code: string): boolean {
  return extractTrackingCodes(data).includes(code) || marketplaceOrderSn(data) === code;
}

const GOODS_TOLERANCE = 0.01;
/** Cột Int của Postgres: số lớn hơn làm Prisma ném và sự kiện FAILED mãi. */
const INT4_MAX = 2_147_483_647;

const near = (value: number, reference: number): boolean => reference > 0 && Math.abs(value - reference) / reference <= GOODS_TOLERANCE;

/** Ba cách đọc tiền hàng của một đơn, không cộng ship. */
export interface GoodsReadings {
  /** Σ số lượng × giá niêm yết. */
  list: number;
  /** Tiền sau giảm giá của tiệm: Σ số lượng × (giá niêm yết − giảm mỗi món) − total_discount. */
  lines: number;
  /** `total_price_after_sub_discount`; null khi payload không có, 0 khi có mà không đọc được. */
  pancake: number | null;
}

/**
 * `total_price` của Pancake là "Tổng giá trị sản phẩm" TRƯỚC giảm từng món: đúng với 1.427/1.427 đơn sàn trên PROD ngày 24/12, nên không đối chiếu
 * riêng với tiền sau giảm. Đơn chat hay bản đọc cũ có thể gửi tổng đã giảm: nhận cả hai; không khớp cách nào (quá 1%) hay thiếu số thì null.
 */
export function goodsReadings(data: Data): GoodsReadings | null {
  const items = asArray(data['items']);
  if (items.length === 0) return null;
  let list = 0;
  let lines = 0;
  for (const item of items) {
    const rec = asRecord(item);
    const qty = finiteNumber(rec?.['quantity']);
    const retail = finiteNumber(asRecord(rec?.['variation_info'])?.['retail_price']);
    if (qty === null || !Number.isInteger(qty) || qty <= 0 || retail === null || retail < 0) return null;
    const off = finiteNumber(rec?.['discount_each_product'] ?? 0);
    if (off === null) return null;
    const each = rec?.['is_discount_percent'] === true ? (retail * off) / 100 : off;
    if (each < 0 || each > retail) return null;
    list += qty * retail;
    lines += qty * (retail - each);
  }
  const discount = finiteNumber(data['total_discount'] ?? 0);
  const totalPrice = finiteNumber(data['total_price']);
  if (totalPrice === null || discount === null || discount < 0) return null;
  const value = Math.round(lines - discount);
  if (!near(list, totalPrice) && !near(value, totalPrice - discount)) return null;
  const after = data['total_price_after_sub_discount'];
  return { list, lines: value, pancake: after === undefined || after === null ? null : Math.round(finiteNumber(after) ?? 0) };
}

/**
 * Tiền hàng để tính điểm: số THẤP HƠN giữa tiền sau giảm tự tính và `total_price_after_sub_discount`, để không cộng thừa điểm. Số của Pancake tụt
 * thêm sau khi đơn giao (đo PROD: có đơn âm), nhiều khả năng vì đã trừ phí sàn, nên thường thấp hơn tiền khách trả. Đổi mức tính thì sửa đúng hàm này
 * rồi chạy lại `scripts/backfill-goods-value.ts`. Số không dương thì null: claim vào REVIEW, và chưa duyệt được cho tới khi có tiền hàng.
 */
export function goodsValue(data: Data): number | null {
  const r = goodsReadings(data);
  if (!r) return null;
  const value = r.pancake === null ? r.lines : Math.min(r.lines, r.pancake);
  return value > 0 && value <= INT4_MAX ? value : null;
}

/**
 * Sàn ĐÃ gửi tiền hàng và số đó bằng 0 hoặc âm, khác với chưa gửi hay gửi thứ không đọc được: chờ thêm có thể không bao giờ có số, nên phải có người
 * kiểm. Đọc được cả payload gốc lẫn bản lưu ở `lastPayload`.
 */
export function goodsNotPositive(payload: unknown): boolean {
  const data = asRecord(payload);
  const r = data && goodsReadings(data);
  if (!data || !r) return false;
  if (r.lines <= 0) return true;
  return r.pancake !== null && r.pancake <= 0 && finiteNumber(data['total_price_after_sub_discount']) !== null;
}

/** Chuỗi giờ không mang múi giờ (dạng Pancake gửi thật). */
export const isZonelessTime = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && !/(Z|[+-]\d{2}:?\d{2})$/i.test(v.trim());

/**
 * Mốc Pancake. Chuỗi không mang múi giờ là giờ UTC: đo PROD 26/12, 1.503/1.503 đơn sàn không có múi giờ, đọc theo UTC thì 1.327 đơn được hệ thống
 * thấy trong nửa giờ sau `inserted_at` và không đơn nào thấy trước khi tạo. So hai bản tin thì vẫn so Pancake với Pancake, không so với đồng hồ máy chủ.
 */
export function pancakeTime(v: unknown): Date | null {
  let d: Date;
  if (typeof v === 'string') {
    const s = v.trim().replace(' ', 'T');
    if (!s) return null;
    d = new Date(isZonelessTime(s) ? `${s}Z` : s);
  } else if (typeof v === 'number' && Number.isFinite(v)) {
    d = new Date(v > 1e11 ? v : v * 1000);
  } else {
    return null;
  }
  return Number.isNaN(d.getTime()) ? null : d;
}

const DELIVERED_STATUSES: readonly number[] = [3, 16];

/** Mốc sớm nhất trong status_history có status 3 (đã nhận) hoặc 16 (đã thu tiền); null khi lịch sử không có. */
export function deliveredAt(data: Data, readTime: (v: unknown) => Date | null = pancakeTime): Date | null {
  let earliest: Date | null = null;
  for (const h of asArray(data['status_history'])) {
    const rec = asRecord(h);
    const status = finiteNumber(rec?.['status']);
    if (status === null || !DELIVERED_STATUSES.includes(status)) continue;
    const at = readTime(rec?.['updated_at']);
    if (at && (!earliest || at < earliest)) earliest = at;
  }
  return earliest;
}

/** SĐT người mua dạng 0xxxxxxxxx; sàn che số (có dấu *) hoặc không đọc được thì null. */
export function buyerPhone(data: Data): string | null {
  const candidates = [data['bill_phone_number'], asRecord(data['shipping_address'])?.['phone_number']];
  for (const c of candidates) {
    if (typeof c !== 'string') continue;
    const phone = parseTypedVnPhone(c);
    if (phone) return phone;
  }
  return null;
}

/**
 * SĐT người mua để đối chiếu với SĐT Zalo của khách gửi mã (W42): cùng hai nguồn và thứ tự như buyerPhone, nhận cả số đã che. Số đầy đủ
 * thắng; không có thì lấy mẫu che có nhiều chữ số nhìn thấy nhất. buyerPhone giữ nguyên vì đường đơn chat cần số đầy đủ để ghép.
 *
 * Hai nguồn đó không có chữ số nào thì xét nguồn thứ 3 là hồ sơ khách Pancake (`customer.phone_numbers`). Dò PROD 27/11 (W44): Lazada
 * che hẳn SĐT (`***`) ở 9/50 đơn đã nhận, 3/9 đơn đó có số trong hồ sơ người mua. Chỉ nhận khi hồ sơ có đúng một số đọc được, để không
 * chọn bừa một trong nhiều số rồi từ chối nhầm khách. Số đó phải đầy đủ: số hồ sơ có thể của người nhà, nên lệch chỉ được coi là thiếu dữ liệu
 * (orderPhoneMatch hạ MISMATCH xuống NO_DATA khi phoneMask là số đầy đủ). Mẫu che từ hồ sơ lưu vào phoneMask sẽ không phân biệt được với mẫu
 * che của chính đơn, và lệch sẽ thành từ chối.
 */
export function buyerPhonePattern(data: Data): OrderPhonePattern {
  let best: OrderPhonePattern = { kind: 'NONE' };
  for (const c of [data['bill_phone_number'], asRecord(data['shipping_address'])?.['phone_number']]) {
    const p = parseOrderPhoneForMatch(c);
    if (p.kind === 'FULL') return p;
    if (visibleDigits(p) > visibleDigits(best)) best = p;
  }
  return best.kind === 'NONE' ? (customerProfilePhone(data) ?? best) : best;
}

function customerProfilePhone(data: Data): OrderPhonePattern | null {
  const found = asArray(asRecord(data['customer'])?.['phone_numbers'])
    .map((c) => parseOrderPhoneForMatch(c))
    .filter((p) => p.kind !== 'NONE');
  const distinct = new Set(found.map((p) => (p.kind === 'FULL' ? p.phone : p.kind === 'MASK' ? p.mask : '')));
  return distinct.size === 1 && found[0]!.kind === 'FULL' ? found[0]! : null;
}

export interface PancakeCreatorRef {
  id: string | null;
  /** Tên đã bỏ dấu, hạ thường (so khớp với tên nhân viên Tubu). */
  name: string | null;
}

const CREATOR_FIELDS = ['creator', 'assigning_seller', 'assigning_care'] as const;

/**
 * Người tạo đơn và người phụ trách trên Pancake (id và tên nhân viên, không SĐT hay email). Dùng để chặn người đó tự duyệt điểm cho đơn
 * mình tạo. Tên field theo Open API, chưa kiểm bằng payload thật: thiếu thì trả mảng rỗng (không có gì để so).
 */
export function pancakeCreatorRefs(data: Data): PancakeCreatorRef[] {
  const refs: PancakeCreatorRef[] = [];
  for (const field of CREATOR_FIELDS) {
    const rec = asRecord(data[field]);
    if (!rec) continue;
    const rawId = rec['id'];
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId) : null;
    const name = typeof rec['name'] === 'string' && rec['name'].trim() ? foldVietnamese(rec['name']) : null;
    if (id || name) refs.push({ id, name });
  }
  return refs;
}

/** Id nhân viên TẠO đơn (`creator.id`, không lấy người phụ trách): khoá để áp trần điểm tự cộng theo người tạo. null khi payload không có. */
export function pancakeCreatorId(data: Data): string | null {
  const raw = asRecord(data['creator'])?.['id'];
  const id = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
  return id !== '' && id.length <= 100 ? id : null;
}

const STATUS_BY_CODE: Record<number, ExternalOrderStatusName> = {
  3: 'DELIVERED',
  16: 'DELIVERED',
  4: 'RETURNING',
  5: 'RETURNED',
  6: 'CANCELLED',
  7: 'DELETED',
  15: 'PARTIAL_RETURN',
};

/** Mã trạng thái Pancake → trạng thái đơn ngoài. Mã chưa chốt (mới, đã gửi hàng, chờ in…) là OPEN. */
export function externalStatusOf(data: Data): { pancakeStatus: number | null; status: ExternalOrderStatusName } {
  const code = finiteNumber(data['status']);
  const pancakeStatus = code !== null && Number.isInteger(code) && code >= 0 && code <= INT4_MAX ? code : null;
  return { pancakeStatus, status: (pancakeStatus !== null ? STATUS_BY_CODE[pancakeStatus] : undefined) ?? 'OPEN' };
}

/**
 * Bản payload lưu ở `external_orders.lastPayload`: chỉ các field phục vụ phân loại, tính tiền, trạng thái và mã vận đơn. Không giữ
 * tên khách, SĐT, địa chỉ, ghi chú tự do — bảng này không nằm dưới hạn xoá của pancake_webhook_events nên không được giữ PII vô hạn.
 * Tên người nhận chỉ để lại mã băm HMAC từng chữ (`tubu_recipient`, W45) để người kiểm claim so với tên thành viên.
 */
export function payloadForStorage(data: Data): Data {
  const pick = (src: Data | null, keys: readonly string[]): Data => {
    const out: Data = {};
    for (const k of keys) if (src && src[k] !== undefined) out[k] = src[k];
    return out;
  };
  const partner = asRecord(data['partner']);
  const out = pick(data, [
    'id', 'order_id', 'status', 'status_name', 'marketplace_id', 'is_from_ecommerce', 'order_sources', 'account', 'custom_id',
    'tags', 'total_price', 'total_discount', 'total_price_after_sub_discount', 'shipping_fee', 'order_number_vtp',
    'tracking_number', 'inserted_at', 'updated_at',
  ]);
  if (Array.isArray(out['tags'])) out['tags'] = (out['tags'] as unknown[]).map((t) => (typeof t === 'string' ? t : pick(asRecord(t), ['name'])));
  if (data['items'] !== undefined) {
    out['items'] = asArray(data['items']).map((i) => {
      const rec = asRecord(i);
      return { ...pick(rec, ['quantity', 'discount_each_product', 'is_discount_percent']), variation_info: pick(asRecord(rec?.['variation_info']), ['retail_price']) };
    });
  }
  if (partner) {
    out['partner'] = {
      ...pick(partner, ['extend_code']),
      extend_update: asArray(partner['extend_update']).map((u) => pick(asRecord(u), ['tracking_id'])),
    };
  }
  // Chỉ id và tên NHÂN VIÊN tạo đơn (không phải khách) để chặn tự duyệt điểm đơn chat; không giữ SĐT hay email của họ.
  for (const field of CREATOR_FIELDS) {
    const rec = asRecord(data[field]);
    if (rec) out[field] = pick(rec, ['id', 'name']);
  }
  if (data['invoice_info_list'] !== undefined) out['invoice_info_list'] = asArray(data['invoice_info_list']).map((i) => pick(asRecord(i), ['order_sn']));
  if (data['status_history'] !== undefined) out['status_history'] = asArray(data['status_history']).map((h) => pick(asRecord(h), ['status', 'updated_at']));
  // Payload webhook lưu đã bỏ tên và chỉ còn dấu vân tay: lần cắt thứ hai (nạp vào external_orders) phải giữ lại dấu đó.
  const recipient = recipientFingerprint(data) ?? asRecord(data[RECIPIENT_PAYLOAD_KEY]);
  if (recipient) out[RECIPIENT_PAYLOAD_KEY] = recipient;
  return out;
}
