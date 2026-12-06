import { Logger } from '@nestjs/common';
import { maskPhoneLikeRuns } from '../common/mask-pii';

/**
 * Hạn chờ cho một lệnh BullMQ trên đường request (checkout, webhook, health).
 *
 * Khi Redis mất kết nối, BullMQ để retryStrategy của ioredis thử lại không giới hạn và giữ lệnh
 * trong offline queue (maxRetriesPerRequest=null bắt buộc cho Worker). Lúc đó queue.add/getJob
 * không resolve cũng không reject, nên try/catch quanh nó không bao giờ chạy và request treo tới
 * khi client tự huỷ. Chặn bằng một hạn ngắn: quá hạn thì ném lỗi để caller rơi về cron reconcile
 * như thiết kế. Lệnh gốc vẫn có thể chạy khi Redis lên lại; mọi job đều có jobId cố định nên
 * BullMQ tự chặn trùng.
 */
export const QUEUE_COMMAND_TIMEOUT_MS = 2000;

const logger = new Logger('QueueTimeout');
/** Cùng một label chỉ log lỗi muộn một lần mỗi cửa sổ này: Redis sập có thể làm hàng trăm lệnh cùng reject một lúc. */
const LATE_ERROR_LOG_WINDOW_MS = 60_000;
const lateErrorLoggedAt = new Map<string, number>();

/**
 * Lệnh gốc reject khi caller đã nhận QueueTimeoutError (hoặc QueueBreakerOpenError): lỗi thật không còn đường nào tới ai, nên ghi
 * một dòng warn theo label. Không in giá trị job: chỉ label do caller đặt và message lỗi (số giống SĐT bị che).
 */
function logLateError(label: string, err: unknown): void {
  const now = Date.now();
  const last = lateErrorLoggedAt.get(label);
  if (last !== undefined && now - last < LATE_ERROR_LOG_WINDOW_MS) return;
  if (lateErrorLoggedAt.size > 200) lateErrorLoggedAt.clear();
  lateErrorLoggedAt.set(label, now);
  logger.warn(`Lệnh Redis (${label}) lỗi sau khi đã quá hạn/ngắt, caller đã rơi về đường dự phòng: ${maskPhoneLikeRuns(err instanceof Error ? err.message : String(err)).slice(0, 200)}`);
}

export class QueueTimeoutError extends Error {
  constructor(label: string, ms: number) {
    super(`Redis không phản hồi sau ${ms}ms (${label})`);
    this.name = 'QueueTimeoutError';
  }
}

/**
 * Breaker: Redis sập thì mỗi lệnh đều chờ đủ 2 giây rồi mới lỗi, nên mọi request có notify/enqueue chậm thêm 2 giây một lần.
 * QUEUE_BREAKER_THRESHOLD lần quá hạn liên tiếp thì mở QUEUE_BREAKER_OPEN_MS: trong lúc mở, lệnh lỗi ngay (caller đi đường dự phòng
 * sẵn có: ghi log, rơi về cron reconcile). Hết hạn mở thì cho đúng một lệnh dò; dò xong thì đóng, dò hỏng thì mở lại ngay.
 * Trạng thái theo từng tiến trình (mỗi replica tự phát hiện) và dùng chung cho mọi hàng đợi vì chỉ có một Redis. Chỉ quá hạn mới
 * tính: lệnh bị Redis trả lỗi nghĩa là Redis còn trả lời.
 * Giới hạn: lệnh gốc đã được caller gọi trước khi vào đây nên vẫn nằm trong offline queue của ioredis; breaker chỉ cắt thời gian chờ.
 */
export const QUEUE_BREAKER_THRESHOLD = 3;
export const QUEUE_BREAKER_OPEN_MS = 30_000;

export class QueueBreakerOpenError extends QueueTimeoutError {
  constructor(label: string) {
    super(label, 0);
    this.message = `Redis tạm ngắt do lỗi liên tiếp, bỏ qua lệnh (${label})`;
    this.name = 'QueueBreakerOpenError';
  }
}

function withPlainTimeout<T>(command: Promise<T>, label: string, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let expired = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new QueueTimeoutError(label, ms));
    }, ms);
  });
  command.catch((err: unknown) => {
    if (expired) logLateError(label, err);
  });
  return Promise.race([command, timeout])
    .then((value) => {
      // Redis trả lời được: đóng breaker để enqueue thường không còn bị chặn trong khi /health báo Redis đã lên. Lỗi/quá hạn của lời gọi này không đếm.
      breakerFailures = 0;
      breakerOpenUntil = 0;
      return value;
    })
    .finally(() => clearTimeout(timer));
}

let breakerFailures = 0;
let breakerOpenUntil = 0;
let breakerProbing = false;

export function resetQueueBreaker(): void {
  lateErrorLoggedAt.clear();
  breakerFailures = 0;
  breakerOpenUntil = 0;
  breakerProbing = false;
}

/**
 * `breaker: false` cho lời gọi sức khoẻ (quét 9 hàng đợi, ping): lô nặng hoặc event loop bận có thể quá hạn khi Redis vẫn khoẻ, và
 * lúc breaker mở chính lời gọi này phải chạy thật để báo Redis đã lên lại. Không bị chặn và lỗi/quá hạn không đếm; thành công thì đóng breaker.
 */
export function withQueueTimeout<T>(command: Promise<T>, label: string, ms = QUEUE_COMMAND_TIMEOUT_MS, opts: { breaker?: boolean } = {}): Promise<T> {
  if (opts.breaker === false) return withPlainTimeout(command, label, ms);
  let probe = false;
  if (breakerFailures >= QUEUE_BREAKER_THRESHOLD) {
    command.catch((err: unknown) => logLateError(label, err));
    if (Date.now() < breakerOpenUntil || breakerProbing) return Promise.reject(new QueueBreakerOpenError(label));
    breakerProbing = true;
    probe = true;
  }
  let timer: NodeJS.Timeout | undefined;
  let expired = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new QueueTimeoutError(label, ms));
    }, ms);
  });
  command.catch((err: unknown) => {
    if (expired) logLateError(label, err);
  });
  return Promise.race([command, timeout])
    .then(
      (value) => {
        breakerFailures = 0;
        return value;
      },
      (err: unknown) => {
        if (err instanceof QueueTimeoutError) {
          breakerFailures += 1;
          if (breakerFailures >= QUEUE_BREAKER_THRESHOLD) breakerOpenUntil = Date.now() + QUEUE_BREAKER_OPEN_MS;
        } else {
          breakerFailures = 0;
        }
        throw err;
      },
    )
    .finally(() => {
      clearTimeout(timer);
      if (probe) breakerProbing = false;
    });
}
