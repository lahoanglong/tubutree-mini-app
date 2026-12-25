import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Trạng thái Pancake tới muộn (webhook bị từ chối nhiều ngày rồi mở lại, hay một lượt kéo bù): đơn đặt quá số ngày này chỉ đổi trạng thái
 * và làm việc sau giao, chủ đơn không nhận tin nào. Tin "Đang giao" cho đơn đã nhận từ mấy tuần trước chỉ làm khách hoang mang.
 *
 * Giữ trong AsyncLocalStorage vì tin khách phát từ nhiều tầng (đổi trạng thái, nhận tiền, cộng điểm, hoàn tiền, outbox MSS): truyền cờ qua
 * từng chữ ký thì chỉ cần quên một chỗ là tin lọt. Hai cửa ra duy nhất đọc cờ là NotificationsService và MssOrderEventRecorder.
 */
export const LATE_ORDER_NOTICE_DAYS = 7;

/**
 * Lúc webhook Pancake nhận lại được. Đơn đặt từ mốc này trở đi được Pancake báo đúng giờ nên khách luôn nhận tin, kể cả giao chậm hay hàng
 * hoàn về kho sau nhiều tuần (tiền đã vào Ví mà không báo là khách tưởng mất tiền). Chưa đặt mốc thì im với mọi đơn quá hạn.
 */
export const PANCAKE_WEBHOOK_REOPENED_AT_KEY = 'pancake.webhook_reopened_at';
export const PANCAKE_WEBHOOK_REOPENED_AT_DEFAULT = '';

const ISO_WITH_ZONE = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Lý do từ chối giá trị mốc lúc ghi; null = hợp lệ. Rỗng = chưa đặt mốc. */
export function pancakeWebhookReopenedAtProblem(value: unknown): string | null {
  if (value === PANCAKE_WEBHOOK_REOPENED_AT_DEFAULT) return null;
  const m = typeof value === 'string' ? ISO_WITH_ZONE.exec(value) : null;
  if (!m || Number.isNaN(Date.parse(value as string))) return 'phải để trống hoặc là thời điểm có múi giờ, vd "2026-12-25T16:30:00+07:00"';
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return day.getUTCMonth() === Number(m[2]) - 1 && day.getUTCDate() === Number(m[3]) ? null : 'ngày không có thật, kiểm lại ngày và tháng';
}

interface ConfigReader {
  get<T>(key: string, fallback?: T): Promise<T>;
}

/** Chưa đặt, sai dạng hay đọc lỗi đều là null: im thừa với đơn quá hạn đỡ hại hơn dội tin muộn cho loạt đơn cũ. */
async function webhookReopenedAt(config: ConfigReader | undefined): Promise<Date | null> {
  try {
    const raw = await config?.get<unknown>(PANCAKE_WEBHOOK_REOPENED_AT_KEY, PANCAKE_WEBHOOK_REOPENED_AT_DEFAULT);
    return typeof raw === 'string' && raw !== '' && pancakeWebhookReopenedAtProblem(raw) === null ? new Date(raw) : null;
  } catch {
    return null;
  }
}

const als = new AsyncLocalStorage<{ ownerId: string }>();

/** Đơn đặt đã quá hạn báo tại lúc `at`. */
export function isPastNoticeWindow(createdAt: Date | null | undefined, at: Date = new Date()): createdAt is Date {
  return createdAt instanceof Date && at.getTime() - createdAt.getTime() > LATE_ORDER_NOTICE_DAYS * 86_400_000;
}

/** Chạy `fn` với tin tới chủ đơn bị chặn nếu đơn đã quá hạn báo tại lúc `at` và đặt trước mốc mở lại webhook; còn lại chạy như thường. */
export async function withLatePancakeSilence<T>(
  config: ConfigReader | undefined,
  order: { userId: string; createdAt?: Date | null },
  fn: () => Promise<T>,
  at?: Date,
): Promise<T> {
  if (!isPastNoticeWindow(order.createdAt, at)) return fn();
  const reopenedAt = await webhookReopenedAt(config);
  return reopenedAt && order.createdAt >= reopenedAt ? fn() : als.run({ ownerId: order.userId }, fn);
}

/** Đang xử lý trạng thái Pancake tới muộn của một đơn cũ. */
export function customerNoticesSilenced(): boolean {
  return als.getStore() !== undefined;
}

/** Tin vận hành và tin gian hàng vẫn phải tới, kể cả khi người nhận cũng chính là chủ đơn (ADMIN tự đặt hàng). */
const STAFF_TEMPLATE = /^(OPS|MERCHANT)_/;

export function silencesNotice(userIds: readonly string[], templateCode: string): boolean {
  const silenced = als.getStore();
  return silenced !== undefined && userIds.includes(silenced.ownerId) && !STAFF_TEMPLATE.test(templateCode);
}
