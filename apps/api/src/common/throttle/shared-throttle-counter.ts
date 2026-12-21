import type { Queue } from 'bullmq';
import { withQueueTimeout } from '../../jobs/queue-timeout';

/** Kết quả một lượt đếm ở kho chung. `ms` là thời gian còn lại của cửa sổ đếm, hoặc của khoá chặn khi `blocked`. */
export interface SharedThrottleHit {
  hits: number;
  blocked: boolean;
  ms: number;
}

/**
 * Bộ đếm trần dùng chung mọi tiến trình API (Redis). Ngữ nghĩa giống bộ nhớ của @nestjs/throttler: vượt `limit` trong cửa sổ `ttlMs` thì chặn
 * `blockMs`, lượt bị chặn không đếm, hết chặn thì đếm lại từ 1. Khác: cửa sổ cố định (bắt đầu ở lượt đầu) thay cho mỗi lượt tự hết hạn.
 */
export interface SharedThrottleCounter {
  hit(key: string, ttlMs: number, limit: number, blockMs: number): Promise<SharedThrottleHit>;
  /** Số ms khoá còn bị chặn, 0 khi không bị chặn. Chỉ đọc. */
  blockedMs(key: string): Promise<number>;
}

/** Token Nest cho bộ đếm chung tự cấp (test); app thật dựng bộ đếm Redis từ kết nối của hàng đợi. */
export const THROTTLE_SHARED_COUNTER = Symbol('THROTTLE_SHARED_COUNTER');

export const THROTTLE_REDIS_PREFIX = 'tubu:throttle:';
/** Trần nằm trên đường request: Redis chậm hơn mức này thì lượt đó chỉ đếm trong bộ nhớ tiến trình. */
const THROTTLE_REDIS_TIMEOUT_MS = 500;
const THROTTLE_REDIS_BREAKER_THRESHOLD = 3;
const THROTTLE_REDIS_BREAKER_OPEN_MS = 30_000;

// KEYS[1] bộ đếm, KEYS[2] khoá chặn; ARGV ttl ms, limit, block ms. Đọc chặn, đếm, đặt hạn và chuyển sang chặn trong một lệnh: các tiến trình
// gọi cùng lúc không đếm hụt hay cùng lọt qua lượt cuối.
const HIT_LUA = `
local b = redis.call('PTTL', KEYS[2])
if b > 0 then return {tonumber(ARGV[2]) + 1, 1, b} end
local h = redis.call('INCR', KEYS[1])
local t = redis.call('PTTL', KEYS[1])
if t < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  t = tonumber(ARGV[1])
end
if h > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  redis.call('DEL', KEYS[1])
  return {h, 1, tonumber(ARGV[3])}
end
return {h, 0, t}
`;

/** Phần ioredis cần dùng; client của BullMQ chuyển lệnh sang ioredis nhưng không khai báo đủ kiểu. */
interface RedisLike {
  status?: string;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
  pttl(key: string): Promise<number>;
}

/**
 * Bộ đếm trên kết nối Redis sẵn có của BullMQ (không mở kết nối mới). Kết nối chưa `ready` thì lỗi ngay thay vì xếp lệnh vào hàng đợi
 * offline của ioredis (lệnh dồn chạy sau sẽ đếm lệch); quá hạn đi qua breaker chung của withQueueTimeout. Người gọi rơi về bộ nhớ.
 */
export class RedisThrottleCounter implements SharedThrottleCounter {
  private failures = 0;
  private openUntil = 0;
  private probing = false;

  constructor(private readonly queue: Pick<Queue, 'client'>) {}

  async hit(key: string, ttlMs: number, limit: number, blockMs: number): Promise<SharedThrottleHit> {
    const out = await this.run('hit', (c) => c.eval(HIT_LUA, 2, `${THROTTLE_REDIS_PREFIX}${key}:h`, `${THROTTLE_REDIS_PREFIX}${key}:b`, ms(ttlMs), limit, ms(blockMs)));
    const [hits, blocked, left] = (Array.isArray(out) ? out : []).map(Number);
    if (!Number.isFinite(hits) || !Number.isFinite(left)) throw new Error('Kết quả đếm trần từ Redis không hợp lệ');
    return { hits: hits!, blocked: blocked === 1, ms: Math.max(0, left!) };
  }

  async blockedMs(key: string): Promise<number> {
    return Math.max(0, await this.run('blocked', (c) => c.pttl(`${THROTTLE_REDIS_PREFIX}${key}:b`)));
  }

  /**
   * Hạn chờ phủ cả lúc chờ `queue.client`: kết nối chưa từng lên thì promise đó không resolve. Không dùng breaker chung của hàng đợi
   * (`breaker: false`): hạn 500 ms ngắn hơn hạn 2 s của enqueue, và lỗi "chưa sẵn sàng" không phải quá hạn, nên đếm chung sẽ mở breaker
   * sai lúc Redis chỉ chậm hoặc xoá số lần quá hạn của enqueue lúc Redis sập. Breaker riêng: lỗi liên tiếp thì lỗi ngay một lúc.
   */
  private async run<T>(label: string, fn: (c: RedisLike) => Promise<T>): Promise<T> {
    let probe = false;
    if (this.failures >= THROTTLE_REDIS_BREAKER_THRESHOLD) {
      // Hết hạn ngắt chỉ cho đúng một lượt dò: lượt khác cùng lúc lỗi ngay, không dồn mỗi request 3 lệnh chờ 500 ms vào Redis còn treo.
      if (Date.now() < this.openUntil || this.probing) throw new Error(`Kho đếm trần Redis tạm ngắt (${label})`);
      this.probing = true;
      probe = true;
    }
    try {
      return await this.send(label, fn);
    } finally {
      if (probe) this.probing = false;
    }
  }

  private async send<T>(label: string, fn: (c: RedisLike) => Promise<T>): Promise<T> {
    const command = this.queue.client.then((raw) => {
      const client = raw as unknown as RedisLike;
      if (client.status !== undefined && client.status !== 'ready') throw new Error(`Redis chưa sẵn sàng (${client.status})`);
      return fn(client);
    });
    try {
      const out = await withQueueTimeout(command, `throttle:${label}`, THROTTLE_REDIS_TIMEOUT_MS, { breaker: false });
      this.failures = 0;
      return out;
    } catch (err) {
      this.failures += 1;
      if (this.failures >= THROTTLE_REDIS_BREAKER_THRESHOLD) this.openUntil = Date.now() + THROTTLE_REDIS_BREAKER_OPEN_MS;
      throw err;
    }
  }
}

const ms = (value: number) => Math.max(1, Math.round(value));
