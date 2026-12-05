import { createHash } from 'node:crypto';
import type { Queue } from 'bullmq';
import { withQueueTimeout } from '../../jobs/queue-timeout';

/** Webhook rút đồng ý không có nonce: nhớ chữ ký (băm) của body đã xử lý trong ngần này để body đó gửi lại không tạo lại yêu cầu xoá. */
export const CONSENT_REPLAY_TTL_MS = 7 * 24 * 3600 * 1000;
export const CONSENT_REPLAY_STORE = Symbol('CONSENT_REPLAY_STORE');

export interface ConsentReplayStore {
  seen(key: string): Promise<boolean>;
  remember(key: string, ttlMs: number): Promise<void>;
}

/** Khoá theo băm của chữ ký đã xác minh: chữ ký đã phụ thuộc mọi trường của body và khoá API, nên một chữ ký là một sự kiện. Không lưu chữ ký thô. */
export const consentReplayKey = (signature: string): string =>
  `tubu:users:consent-replay:${createHash('sha256').update(signature.trim().toLowerCase()).digest('hex')}`;

const REDIS_TIMEOUT_MS = 2000;

interface RedisCmds {
  exists(key: string): Promise<number>;
  set(key: string, value: string, px: 'PX', ttlMs: number): Promise<unknown>;
}

/** Trên kết nối Redis sẵn có của BullMQ (cùng cách RedisEmailOtpStore). */
export class RedisConsentReplayStore implements ConsentReplayStore {
  constructor(private readonly queue: Pick<Queue, 'client'>) {}

  private run<T>(label: string, fn: (c: RedisCmds) => Promise<T>): Promise<T> {
    return withQueueTimeout(this.queue.client.then((c) => fn(c as unknown as RedisCmds)), `consent-replay:${label}`, REDIS_TIMEOUT_MS);
  }

  async seen(key: string): Promise<boolean> {
    return (await this.run('exists', (c) => c.exists(key))) > 0;
  }

  async remember(key: string, ttlMs: number): Promise<void> {
    await this.run('set', (c) => c.set(key, '1', 'PX', Math.max(1, Math.round(ttlMs))));
  }
}

/** Trong bộ nhớ một tiến trình: dùng khi app dựng không có hàng đợi (test, dev không Redis). */
export class MemoryConsentReplayStore implements ConsentReplayStore {
  private readonly until = new Map<string, number>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  async seen(key: string): Promise<boolean> {
    const u = this.until.get(key);
    if (u === undefined) return false;
    if (u <= this.now()) {
      this.until.delete(key);
      return false;
    }
    return true;
  }

  async remember(key: string, ttlMs: number): Promise<void> {
    this.until.set(key, this.now() + ttlMs);
  }
}
