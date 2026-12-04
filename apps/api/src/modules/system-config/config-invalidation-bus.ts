import { Inject, Injectable, Logger, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { randomUUID } from 'node:crypto';
import type { Queue } from 'bullmq';
import { QUEUE_NOTIFICATIONS } from '../../jobs/queues';
import { withQueueTimeout } from '../../jobs/queue-timeout';

/**
 * Cờ bật báo chéo tiến trình khi một khoá cấu hình được ghi (W285). TẮT (mặc định) = hành vi cũ: mỗi tiến trình API giữ cache 60 giây riêng và
 * `set()` chỉ xoá cache của tiến trình đang ghi. Bật thì tiến trình ghi báo qua Redis pub/sub, mọi tiến trình khác xoá khoá đó khỏi cache ngay,
 * nên tắt khẩn một cờ có hiệu lực ở mọi instance trong vài trăm ms thay vì tới 60 giây.
 */
export const CONFIG_CROSS_INVALIDATE_KEY = 'config.cross_process_invalidate_enabled';
export const CONFIG_INVALIDATE_CHANNEL = 'tubu:config:invalidate';
/** Lệnh báo không được chặn lần ghi của admin: quá hạn này thì bỏ (cache tự hết hạn sau 60 giây như cũ). */
export const CONFIG_INVALIDATE_PUBLISH_TIMEOUT_MS = 500;
/** Khoá đặc biệt: xoá cả cache (sau khi kết nối Redis nối lại có thể đã lỡ tin). */
export const CONFIG_INVALIDATE_ALL = '*';

export type ConfigInvalidateHandler = (key: string) => void;

interface Subscriber {
  subscribe(channel: string): Promise<unknown>;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  quit(): Promise<unknown>;
  disconnect(): void;
}
interface PubClient {
  publish(channel: string, message: string): Promise<number>;
  duplicate(): Subscriber;
}

/**
 * Cầu nối Redis pub/sub cho cache cấu hình. Dùng lại kết nối Redis của hàng đợi thông báo (REDIS_URL); thêm đúng MỘT kết nối đăng ký riêng
 * (pub/sub chiếm trọn một kết nối). Không có Redis (test, `@Optional`) hay lỗi bất kỳ: chỉ ghi log, cache tự hết hạn như cũ. Không bao giờ ném.
 * Tin chỉ mang tên khoá, không mang giá trị.
 */
@Injectable()
export class ConfigInvalidationBus implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConfigInvalidationBus.name);
  /** Phân biệt tin do chính tiến trình này gửi (đã xoá cache cục bộ rồi). */
  readonly id = randomUUID();
  private readonly handlers: ConfigInvalidateHandler[] = [];
  private sub: Subscriber | null = null;

  constructor(@Optional() @Inject(getQueueToken(QUEUE_NOTIFICATIONS)) private readonly queue?: Queue) {}

  listen(handler: ConfigInvalidateHandler): void {
    this.handlers.push(handler);
  }

  onModuleInit(): void {
    if (!this.queue) return;
    void this.start().catch((err) => this.logger.warn(`Không đăng ký được kênh báo đổi cấu hình: ${err instanceof Error ? err.message : err}`));
  }

  async onModuleDestroy(): Promise<void> {
    const sub = this.sub;
    this.sub = null;
    if (!sub) return;
    try {
      await sub.quit();
    } catch {
      sub.disconnect();
    }
  }

  /** Báo mọi tiến trình khác xoá khoá khỏi cache. Không ném, không chờ quá CONFIG_INVALIDATE_PUBLISH_TIMEOUT_MS. */
  async publish(key: string): Promise<void> {
    if (!this.queue) return;
    try {
      const client = (await this.queue.client) as unknown as PubClient;
      await withQueueTimeout(client.publish(CONFIG_INVALIDATE_CHANNEL, JSON.stringify({ o: this.id, k: key })), 'config-invalidate', CONFIG_INVALIDATE_PUBLISH_TIMEOUT_MS, { breaker: false });
    } catch (err) {
      this.logger.warn(`Không báo được đổi cấu hình "${key}" cho tiến trình khác (cache tự hết hạn sau 60 giây): ${err instanceof Error ? err.message : err}`);
    }
  }

  /** Xử lý một tin nhận được; tin của chính mình và tin hỏng bị bỏ. */
  receive(raw: unknown): void {
    try {
      const msg = JSON.parse(String(raw)) as { o?: unknown; k?: unknown };
      if (typeof msg.k !== 'string' || msg.k === '' || msg.o === this.id) return;
      this.fire(msg.k);
    } catch {
      /* tin hỏng: bỏ */
    }
  }

  private fire(key: string): void {
    for (const h of this.handlers) {
      try {
        h(key);
      } catch (err) {
        this.logger.warn(`Xử lý báo đổi cấu hình lỗi: ${err instanceof Error ? err.message : err}`);
      }
    }
  }

  private async start(): Promise<void> {
    const client = (await this.queue!.client) as unknown as PubClient;
    const sub = client.duplicate();
    this.sub = sub;
    sub.on('error', (err) => this.logger.warn(`Kết nối đăng ký đổi cấu hình lỗi: ${err instanceof Error ? err.message : err}`));
    sub.on('message', (_channel, message) => this.receive(message));
    // Nối lại sau khi mất kết nối (lần `ready` thứ hai trở đi; lần đầu là kết nối ban đầu, cache còn trống): có thể đã lỡ tin, xoá cả cache cho chắc.
    let readyCount = 0;
    sub.on('ready', () => {
      readyCount += 1;
      if (readyCount > 1) this.fire(CONFIG_INVALIDATE_ALL);
    });
    await sub.subscribe(CONFIG_INVALIDATE_CHANNEL);
  }
}
