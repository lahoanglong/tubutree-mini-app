import type { JobsOptions, Queue } from 'bullmq';
import { withQueueTimeout } from '../../../jobs/queue-timeout';

export const CHODELI_PARTNER_ORDER_QUEUE = 'chodeli-partner-order';
export const CHODELI_PARTNER_ORDER_JOB = 'push';
export const CHODELI_PARTNER_ORDER_CANCEL_JOB = 'cancel';

/** 8 lần, backoff mũ từ 10 giây (≈ 21 phút). Lỗi tạm dài hơn do bộ quét xếp lại mỗi 15 phút tới hạn `retryUntil` (hợp đồng v1.1 mục A.3). */
export const CHODELI_PARTNER_ORDER_JOB_OPTIONS = { attempts: 8, backoff: { type: 'exponential', delay: 10_000 } } as const satisfies JobsOptions;

/** jobId = mã đơn (gửi) hoặc `cancel-<mã>` (huỷ): một đơn một job mỗi loại, xếp lặp chỉ ra một lần (BullMQ bỏ qua jobId đã có, kể cả đã xong hay đã hỏng). */
export const chodeliPartnerOrderJobId = (code: string): string => code;
export const chodeliPartnerOrderCancelJobId = (code: string): string => `cancel-${code}`;

export interface ChodeliPartnerOrderJobData {
  code: string;
  /** ISO: hết hạn này bộ quét thôi xếp lại job lỗi tạm (trước giờ chốt của ngày giao). */
  retryUntil?: string;
  /** Đã báo Admin vì chưa đẩy được sau 30 phút. */
  alerted?: boolean;
}

export function enqueueChodeliPartnerOrder(queue: Queue, code: string, retryUntil?: Date): Promise<void> {
  const data: ChodeliPartnerOrderJobData = { code, ...(retryUntil ? { retryUntil: retryUntil.toISOString() } : {}) };
  return withQueueTimeout(queue.add(CHODELI_PARTNER_ORDER_JOB, data, { ...CHODELI_PARTNER_ORDER_JOB_OPTIONS, jobId: chodeliPartnerOrderJobId(code) }).then(() => undefined), `${queue.name} ${code}`);
}

export function enqueueChodeliPartnerOrderCancel(queue: Queue, code: string, retryUntil?: Date): Promise<void> {
  const data: ChodeliPartnerOrderJobData = { code, ...(retryUntil ? { retryUntil: retryUntil.toISOString() } : {}) };
  return withQueueTimeout(queue.add(CHODELI_PARTNER_ORDER_CANCEL_JOB, data, { ...CHODELI_PARTNER_ORDER_JOB_OPTIONS, jobId: chodeliPartnerOrderCancelJobId(code) }).then(() => undefined), `${queue.name} cancel ${code}`);
}

/** Lỗi tạm: bộ quét được xếp lại. Lỗi dứt khoát (4xx, chuyển hướng) thì không. */
export const isTransientFailure = (failedReason: string | undefined): boolean => /^chodeli_(network|timeout|disabled|inflight|db|http_(5\d\d|401|408|425|429))$/.test(failedReason ?? '');

/**
 * Hạn xếp lại job lỗi tạm: trước giờ chốt của ngày giao (21:00 hôm trước, giờ Việt Nam; `food.date` và `food.cutoff` máy chủ ghi lúc đặt).
 * Đơn không có ngày giao thì 24 giờ sau khi tạo.
 */
export function retryUntilOf(order: { createdAt: Date; shippingAddress: unknown }): Date {
  const addr = order.shippingAddress && typeof order.shippingAddress === 'object' ? (order.shippingAddress as { food?: { date?: unknown; cutoff?: unknown } }) : {};
  const date = typeof addr.food?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(addr.food.date) ? addr.food.date : null;
  if (!date) return new Date(order.createdAt.getTime() + 24 * 3600_000);
  const cut = typeof addr.food?.cutoff === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(addr.food.cutoff) ? addr.food.cutoff : '21:00';
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [h, min] = cut.split(':').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, d - 1, h - 7, min));
}

/**
 * Xếp job theo DB làm chuẩn (Redis chỉ là hàng đợi): job còn sống (chờ/trễ/đang chạy/hỏng chờ bộ quét xếp lại) thì giữ; job đã `completed` mà DB vẫn nói chưa xong
 * (ghi DB hụt sau khi ERP đã nhận) hoặc job đã bị mất khỏi Redis thì xếp lại. Gửi lặp an toàn vì ERP idempotent theo `Idempotency-Key`.
 */
export async function ensureChodeliJob(queue: Queue, jobId: string, add: () => Promise<void>): Promise<boolean> {
  const job = await queue.getJob(jobId);
  if (job) {
    const state = await job.getState();
    if (state !== 'completed') return false;
    await job.remove().catch(() => undefined);
  }
  await add();
  return true;
}
