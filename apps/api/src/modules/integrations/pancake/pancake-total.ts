import { resolvePancakeStatus } from './pancake-status.map';
import { payloadNonNegInt } from './pancake-payload';
import { ATTENTION_DUE_LABEL, ATTENTION_SEPARATOR, ATTENTION_TOTAL_MISMATCH, ATTENTION_UNDERPAID } from './pancake-attention';
import { pancakePaidAmount, pancakeShowsDelivered } from './pancake-payment.util';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { formatVnd } from '../../orders/refund-destination';

/**
 * Số đồng nguyên không âm từ một ô của payload (số hoặc chuỗi số kiểu máy); ô thiếu hoặc không đọc được → null. `Number(v)` đọc
 * "   ", [] và false thành 0 (báo lệch giả với mọi đơn) và "269.000" (dấu chấm ngăn nghìn) thành 269.
 */
function amount(v: unknown): number | null {
  return payloadNonNegInt(v, { round: true });
}

const TOTAL_FIELDS = ['total_price_after_sub_discount', 'total_price', 'total_discount', 'shipping_fee'] as const;

/** Phí giao gửi lên có thể lệch phí của đơn vài đồng để tổng khớp (spreadOrderDiscount); dưới mức này không phải nhân viên đổi phí giao. */
const SHIP_ROUNDING = 1_000;

/** Tên các ô tổng tiền có mặt (khác null/undefined/'') mà không đọc được: người gọi ghi warn để biết vì sao đơn không được so tổng. */
export function unreadableTotalFields(data: Record<string, unknown>): string[] {
  return TOTAL_FIELDS.filter((f) => {
    const v = data[f];
    return v !== undefined && v !== null && v !== '' && amount(v) === null;
  });
}

/**
 * Các cách đọc "tổng khách phải trả" của một đơn Pancake, theo schema "Đơn hàng" của Pancake POS Open API:
 * `total_price_after_sub_discount` (tổng sau giảm đơn) + `shipping_fee`, hoặc `total_price` − `total_discount` + ship.
 * Hợp đồng field chưa đối chiếu được với một payload webhook thật (như prepaid/bank_payment, xem pancake-payment.util),
 * nên cách đọc thứ ba — total_price_after_sub_discount đã gộp sẵn phí ship — chỉ dùng để KHÔNG báo nhầm: một đơn lệch
 * thật mà trùng một trong ba cách đọc là hiếm, còn báo nhầm từng đơn thì nhân viên sẽ quen bỏ qua cả hàng đợi.
 * Cách đọc thứ ba không cộng ship nên sẽ che ca chỉ sửa phí ship (đơn freeship 269.000, Pancake thêm ship 30.000 vẫn ra
 * 269.000): chỉ nhận nó khi Pancake không gửi `shipping_fee` hoặc phí đó bằng phí ship của đơn Tubu (`orderShippingFee`).
 * Số đầu tiên là cách đọc chính (dùng để tính chênh lệch hiện cho người xử lý). Không ô tổng nào đọc được → mảng rỗng.
 */
export function pancakeTotalReadings(data: Record<string, unknown>, orderShippingFee: number): number[] {
  const afterSub = amount(data['total_price_after_sub_discount']);
  const price = amount(data['total_price']);
  const discount = amount(data['total_discount']);
  const rawShip = amount(data['shipping_fee']);
  const ship = rawShip ?? 0;
  const readings: number[] = [];
  if (afterSub !== null) readings.push(afterSub + ship);
  if (price !== null && discount !== null && price >= discount) readings.push(price - discount + ship);
  if (afterSub !== null && (rawShip === null || Math.abs(rawShip - orderShippingFee) < SHIP_ROUNDING)) readings.push(afterSub);
  return [...new Set(readings)];
}

/**
 * Tổng trên Pancake có lệch với `order.total` của Tubu không. null = khớp (theo bất kỳ cách đọc nào) hoặc payload không
 * mang số tổng để so. `diff` = số Pancake trừ số Tubu (dương: Pancake cao hơn).
 */
export function pancakeTotalMismatch(
  data: Record<string, unknown>,
  order: { total: number; shippingFee: number },
): { pancakeTotal: number; diff: number } | null {
  const readings = pancakeTotalReadings(data, order.shippingFee);
  if (readings.length === 0 || readings.includes(order.total)) return null;
  const pancakeTotal = readings[0]!;
  return { pancakeTotal, diff: pancakeTotal - order.total };
}

/** Số tiền Tubu trông đợi trên đơn Pancake: `total` là phần đơn giao qua Pancake, `cod` là số shipper phải thu (null = không so COD). */
export interface PancakeMoneyExpected {
  total: number;
  shippingFee: number;
  cod: number | null;
}

export interface PancakeMoneyMismatch {
  /** Tổng Pancake đang ghi khi lệch; null khi tổng khớp hoặc không đọc được. */
  pancakeTotal: number | null;
  diff: number;
  /** COD Pancake đang ghi khi lệch; null khi COD khớp hoặc không so. */
  pancakeCod: number | null;
}

/**
 * So cả tổng lẫn COD. COD là số shipper thật sự thu, và nó bắt được ca mà các cách đọc tổng che mất: giảm giá đúng bằng phí giao thì
 * `total_price_after_sub_discount` (chưa trừ giảm) trùng tổng của Tubu.
 * `exact` dùng ngay sau lệnh tạo/sửa của ta. `over` dùng cho webhook, chỉ báo khi thu dư: nhân viên ghi nhận khách chuyển trước một phần thì COD
 * giảm là đúng. `codRule` chỉ quyết định CÓ báo không: đã báo vì tổng lệch thì COD khác số phải thu luôn được nêu, để hai nơi ra cùng một câu.
 */
export function pancakeMoneyMismatch(data: Record<string, unknown>, expected: PancakeMoneyExpected, codRule: 'exact' | 'over'): PancakeMoneyMismatch | null {
  const total = pancakeTotalMismatch(data, expected);
  const cod = amount(data['cod']);
  const codOff = expected.cod !== null && cod !== null && cod !== expected.cod;
  if (!total && !(codOff && (codRule === 'exact' || cod > expected.cod!))) return null;
  return { pancakeTotal: total?.pancakeTotal ?? null, diff: total?.diff ?? 0, pancakeCod: codOff ? cod : null };
}

/** Số COD Pancake đang ghi; null khi payload không có hoặc không đọc được. */
export const pancakeCodAmount = (data: Record<string, unknown>): number | null => amount(data['cod']);

/** Đơn Pancake có mang số tiền nào so được không (tổng hoặc COD). */
export const hasPancakeMoney = (data: Record<string, unknown>): boolean => pancakeTotalReadings(data, 0).length > 0 || amount(data['cod']) !== null;

/**
 * Lời nhắc lệch tổng gỡ được chưa. Webhook chỉ BÁO khi COD cao hơn, nhưng GỠ thì COD phải đúng số phải thu, hoặc phần thiếu là tiền Pancake
 * ghi khách đã trả: không thì lời báo "COD thấp" sau lệnh tạo đơn bị webhook kế tiếp xoá và kho giao thu thiếu.
 */
export function pancakeMoneySettled(data: Record<string, unknown>, expected: PancakeMoneyExpected): boolean {
  const m = pancakeMoneyMismatch(data, expected, 'exact');
  if (!m) return true;
  return m.pancakeTotal === null && m.pancakeCod !== null && m.pancakeCod < expected.cod! && m.pancakeCod + pancakePaidAmount(data) >= expected.cod!;
}

export const pancakeDueText = (cod: number): string => `${ATTENTION_DUE_LABEL}: ${formatVnd(cod)}`;

/**
 * Câu mô tả lệch tiền cho nhân viên. Số phải thu (khi biết) và COD đang ghi đứng ĐẦU: tin trên điện thoại chỉ giữ khoảng 110 ký tự
 * (opsAlertSlot), và khi ô "Cần xử lý" đang giữ việc khác thì tin đó là chỗ duy nhất nhân viên thấy số này.
 */
export function pancakeMoneyMismatchText(m: PancakeMoneyMismatch, expected: PancakeMoneyExpected): string {
  const lead: string[] = [];
  if (expected.cod !== null) lead.push(pancakeDueText(expected.cod));
  if (m.pancakeCod !== null) lead.push(`COD trên Pancake ${formatVnd(m.pancakeCod)}`);
  const total =
    m.pancakeTotal === null
      ? ''
      : `Pancake ghi ${formatVnd(m.pancakeTotal)}, Tubu ghi ${formatVnd(expected.total)}, lệch ${m.diff > 0 ? '+' : '-'}${formatVnd(Math.abs(m.diff))}`;
  return `${[lead.join(', '), total].filter(Boolean).join('; ')}.`;
}

/**
 * Số shipper còn phải thu của đơn COD: trừ phần Pancake ghi khách đã chuyển. Hàng đã giao thì không trừ, vì Pancake có thể ghi chính tiền thu hộ COD
 * vào `prepaid`.
 */
export function pancakeCodLeft(data: Record<string, unknown>, cod: number): number {
  return pancakeShowsDelivered(data) ? cod : Math.max(0, cod - pancakePaidAmount(data));
}

/**
 * Lời nhắc lệch tiền, chung cho bước đọc lại sau lệnh tạo/sửa và cho webhook: ô "Cần xử lý" và phần chống báo lặp so nguyên câu, hai nơi viết khác nhau
 * thì một chỗ lệch thành hai tin.
 */
export function pancakeMoneyMismatchReason(m: PancakeMoneyMismatch, expected: PancakeMoneyExpected, pancakeOrderId: string | null): string {
  return (
    `${ATTENTION_TOTAL_MISMATCH}: ${pancakeMoneyMismatchText(m, expected)} Sửa tay đơn Pancake${pancakeOrderId ? ` #${pancakeOrderId}` : ''} (món, giảm giá, ` +
    'phí ship, COD) cho đúng số của Tubu trước khi giao, hoặc huỷ đơn rồi đặt lại. Tubu KHÔNG tự sửa đơn, hoàn tiền/hoa hồng/đối soát vẫn tính theo số của Tubu.'
  );
}

/**
 * Pancake thu tiền cả đơn mà đơn có dòng đối tác tự giao. Không khẳng định số phải thu: món đổi sang đối tác giao SAU khi đơn đã sang Pancake thì kho
 * vẫn giao đủ món và thu cả đơn là đúng; bảo hạ COD là thu thiếu.
 */
export function pancakeWholeCodReason(cod: number, partDue: number, pancakeOrderId: string | null): string {
  return (
    `${ATTENTION_TOTAL_MISMATCH}: COD ${formatVnd(cod)} là cả đơn. Thiếu món đối tác giao thì sửa còn ${formatVnd(partDue)}, đủ món thì giữ nguyên. ` +
    `Mở đơn Pancake${pancakeOrderId ? ` #${pancakeOrderId}` : ''} xem có món của gian hàng đối tác không, trước khi giao.`
  );
}

/**
 * Lời nhắc lệch tiền có nêu số COD sai trên Pancake (hai mẫu câu ở trên), hoặc nêu số phải thu mà chưa kiểm được đơn: chỉ gỡ được khi thấy số COD
 * mới, tổng khớp không nói gì về COD.
 */
export const mismatchCitesCod = (part: string): boolean =>
  part.includes('COD trên Pancake ') ||
  part.startsWith(`${ATTENTION_TOTAL_MISMATCH}: COD `) ||
  part.startsWith(`${ATTENTION_TOTAL_MISMATCH} hoặc chưa kiểm được: ${ATTENTION_DUE_LABEL}`);

/** Phần "COD phải sửa còn bao nhiêu" trong lời báo khách đã chuyển một phần: bước so tiền tìm đúng cụm này để không báo lại cùng số. */
export const codSwitchDueText = (due: number): string => `sửa số thu COD còn ${formatVnd(due)}`;

/**
 * Lời "khách chuyển thiếu" trong ô đã bảo sửa COD còn đúng `due`, và Pancake chỉ sai ở chỗ COD còn nguyên tiền chưa trừ (`fullCod`): báo thêm là hai
 * tin cùng số. COD đã bị sửa thành số khác, hay tổng cũng lệch, thì vẫn phải báo.
 */
export const underpaidAlreadyTellsDue = (cell: string | null | undefined, m: PancakeMoneyMismatch, fullCod: number | null, due: number | null): boolean =>
  m.pancakeTotal === null &&
  due !== null &&
  m.pancakeCod === fullCod &&
  (cell ?? '').split(ATTENTION_SEPARATOR).some((part) => part.startsWith(ATTENTION_UNDERPAID) && part.includes(codSwitchDueText(due)));

const MONEY_ALERT_MEMORY = 500;
const moneyAlerted = new WeakMap<object, Set<string>>();

/** Đúng tin này đã gửi chưa (không ghi nhớ gì). */
export const moneyAlertSent = (alerts: object, orderId: string, reason: string): boolean => moneyAlerted.get(alerts)?.has(`${orderId}|${reason}`) ?? false;

/**
 * Ghi nhớ tin lệch tiền đã gửi; false khi đúng tin đó đã gửi rồi. Dùng khi ô "Cần xử lý" không giữ được dấu đã báo (đã bấm "Đã xử lý"). Gắn với
 * dịch vụ báo động vì hai nơi báo dùng chung nó. API khởi động lại thì có thể báo lại một lần.
 */
export function firstMoneyAlert(alerts: object, orderId: string, reason: string): boolean {
  const sent = moneyAlerted.get(alerts) ?? new Set<string>();
  moneyAlerted.set(alerts, sent);
  const key = `${orderId}|${reason}`;
  if (sent.has(key)) return false;
  if (sent.size >= MONEY_ALERT_MEMORY) sent.clear();
  sent.add(key);
  return true;
}

/** Tiền trên Pancake đã đúng: quên các tin đã gửi của đơn, để lần sai lại sau đó được báo như lần đầu. */
export function forgetMoneyAlerts(alerts: object, orderId: string): void {
  const sent = moneyAlerted.get(alerts);
  for (const key of sent ?? []) if (key.startsWith(`${orderId}|`)) sent!.delete(key);
}

/** Công tắc so tiền Pancake với đơn Tubu (mặc định bật); tắt nếu hợp đồng field thật làm báo nhầm hàng loạt. */
export const PANCAKE_TOTAL_CHECK_KEY = 'pancake.total_mismatch_check';

export async function pancakeTotalCheckEnabled(config: Pick<SystemConfigService, 'get'> | undefined): Promise<boolean> {
  if (!config) return true;
  try {
    return (await config.get<boolean>(PANCAKE_TOTAL_CHECK_KEY, true)) !== false;
  } catch {
    return true;
  }
}

/**
 * Sự kiện hoàn/huỷ/xoá đơn của Pancake: tổng trên Pancake đổi theo phiếu hoàn hoặc đơn đã đóng, không phải ai đó sửa đơn
 * đang chạy — việc đó đã có luồng riêng (trả hàng, huỷ), không so tổng ở đây.
 */
export function pancakeStatusSkipsTotalCheck(data: Record<string, unknown>): boolean {
  const action = resolvePancakeStatus(data['status'] ?? data['status_name']);
  if (!action) return false;
  return action.kind !== 'status' || action.status === 'CANCELLED';
}
