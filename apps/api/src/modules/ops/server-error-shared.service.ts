import { Inject, Injectable, Logger, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { QUEUE_NOTIFICATIONS } from '../../jobs/queues';
import { withQueueTimeout } from '../../jobs/queue-timeout';
import { SystemConfigService } from '../system-config/system-config.service';
import {
  SERVER_ERROR_MAX_KEYS_PER_MINUTE,
  SERVER_ERROR_WINDOW_MINUTES,
  serverErrorKey,
  serverErrorOtherKey,
  serverErrorWindow,
  type ServerErrorBuckets,
  type ServerErrorWindow,
  type SharedErrorWindow,
} from './server-error-window';

/** Nơi đếm lỗi 5xx cho trang Theo dõi 12.12 và cảnh báo 12.12: `memory` (mặc định, mỗi tiến trình đếm riêng) hoặc `redis` (cộng mọi instance). */
export const SERVER_ERROR_STORE_KEY = 'ops.server_error_store';
export type ServerErrorStoreMode = 'memory' | 'redis';

/** Giá trị lạ hay thiếu đều là `memory`: không bao giờ bật Redis ngoài ý. */
export function parseServerErrorStore(value: unknown): ServerErrorStoreMode {
  return value === 'redis' ? 'redis' : 'memory';
}

/** Mỗi 5 giây đọc lại cấu hình (đường request chỉ đọc một biến). */
export const SERVER_ERROR_MODE_REFRESH_MS = 5_000;
/** Ghi chạy trên mọi phản hồi 5xx nên hạn rất ngắn; đọc chạy ở trang admin nên rộng hơn. */
export const SERVER_ERROR_REDIS_WRITE_TIMEOUT_MS = 300;
export const SERVER_ERROR_REDIS_READ_TIMEOUT_MS = 800;
export const SERVER_ERROR_BREAKER_THRESHOLD = 3;
export const SERVER_ERROR_BREAKER_OPEN_MS = 10_000;
/** Bucket sống lâu hơn cửa sổ một chút (đồng hồ lệch nhẹ giữa các máy) rồi Redis tự xoá. */
export const SERVER_ERROR_BUCKET_TTL_S = (SERVER_ERROR_WINDOW_MINUTES + 10) * 60;
const KEY_PREFIX = 'tubu:5xx:';
const MINUTE_MS = 60_000;

// Lỗi vượt SERVER_ERROR_MAX_KEYS_PER_MINUTE khoá khác nhau trong một phút thì gom vào "(khác)": cùng luật với bộ đếm trong bộ nhớ, nguyên tử trong Redis.
const RECORD_LUA = `
local k = KEYS[1]
local field = ARGV[1]
if redis.call('HEXISTS', k, field) == 0 and redis.call('HLEN', k) >= tonumber(ARGV[3]) then field = ARGV[2] end
redis.call('HINCRBY', k, field, 1)
redis.call('EXPIRE', k, tonumber(ARGV[4]))
return 1
`;

interface RedisClientLike {
  status?: string;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
  hgetall(key: string): Promise<Record<string, string>>;
}

/**
 * Bộ đếm 5xx dùng chung nhiều instance (W286). Mặc định `memory` = hành vi cũ: không ghi gì ra Redis. Chế độ `redis` (Config `ops.server_error_store`)
 * thì mỗi phản hồi 5xx cũng cộng vào hash `tubu:5xx:<phút>` (dùng lại kết nối Redis của hàng đợi, không mở kết nối mới), và trang Theo dõi đọc tổng
 * của mọi instance. Bộ nhớ trong tiến trình vẫn luôn được ghi: Redis lỗi/quá hạn/breaker mở thì trang rơi về số của instance đang trả lời, không bao giờ chặn khách
 * hay làm hỏng phản hồi. Chỉ lưu SỐ ĐẾM theo khuôn route, không URL thật, không nội dung lỗi.
 */
@Injectable()
export class ServerErrorSharedService implements SharedErrorWindow, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ServerErrorSharedService.name);
  private mode: ServerErrorStoreMode = 'memory';
  private timer: NodeJS.Timeout | undefined;
  private failures = 0;
  private openUntil = 0;
  /** Thuộc tính, không phải tham số constructor: Nest dựng bằng DI và cửa sổ không phải provider. Test thay được. */
  protected window: Pick<ServerErrorWindow, 'attachShared'> = serverErrorWindow;

  constructor(
    @Optional() private readonly config?: SystemConfigService,
    @Optional() @Inject(getQueueToken(QUEUE_NOTIFICATIONS)) private readonly queue?: Queue,
  ) {}

  onModuleInit(): void {
    if (!this.queue) return;
    this.window.attachShared(this);
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), SERVER_ERROR_MODE_REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.window.attachShared(null);
  }

  currentMode(): ServerErrorStoreMode {
    return this.mode;
  }

  /** Đọc lại chế độ từ Config; đọc lỗi thì giữ chế độ đang có. */
  async refresh(): Promise<void> {
    if (!this.config) return;
    try {
      this.mode = parseServerErrorStore(await this.config.get<unknown>(SERVER_ERROR_STORE_KEY, 'memory'));
    } catch {
      /* giữ nguyên */
    }
  }

  /** Không chờ, không ném. Chế độ `memory` thì không làm gì. */
  record(route: string, status: number, now: Date): void {
    if (this.mode !== 'redis') return;
    const minute = Math.floor(now.getTime() / MINUTE_MS);
    void this.run(
      'record',
      SERVER_ERROR_REDIS_WRITE_TIMEOUT_MS,
      (c) => c.eval(RECORD_LUA, 1, `${KEY_PREFIX}${minute}`, serverErrorKey(status, route), serverErrorOtherKey(status), SERVER_ERROR_MAX_KEYS_PER_MINUTE, SERVER_ERROR_BUCKET_TTL_S),
    ).catch(() => undefined);
  }

  /** null khi chế độ `memory` hoặc Redis không dùng được: bên gọi dùng bản trong bộ nhớ. */
  async buckets(now: Date): Promise<ServerErrorBuckets | null> {
    if (this.mode !== 'redis') return null;
    try {
      const minute = Math.floor(now.getTime() / MINUTE_MS);
      const minutes = Array.from({ length: SERVER_ERROR_WINDOW_MINUTES }, (_, i) => minute - i);
      const rows = await this.run('read', SERVER_ERROR_REDIS_READ_TIMEOUT_MS, (c) => Promise.all(minutes.map((m) => c.hgetall(`${KEY_PREFIX}${m}`))));
      const out: ServerErrorBuckets = new Map();
      rows.forEach((hash, i) => {
        const bucket = new Map<string, number>();
        for (const [field, raw] of Object.entries(hash ?? {})) {
          const n = Number(raw);
          if (Number.isFinite(n) && n > 0) bucket.set(field, n);
        }
        if (bucket.size > 0) out.set(minutes[i]!, bucket);
      });
      return out;
    } catch (err) {
      this.logger.warn(`Đọc bộ đếm 5xx dùng chung lỗi, dùng số của instance này: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  /** Breaker riêng; không gửi lệnh khi kết nối chưa `ready` (ioredis xếp offline queue rồi chạy dồn, đếm lệch). */
  private async run<T>(label: string, timeoutMs: number, fn: (c: RedisClientLike) => Promise<T>): Promise<T> {
    if (this.failures >= SERVER_ERROR_BREAKER_THRESHOLD && Date.now() < this.openUntil) throw new Error(`Redis tạm ngắt cho bộ đếm 5xx (${label})`);
    try {
      const client = (await this.queue!.client) as unknown as RedisClientLike;
      if (client.status !== undefined && client.status !== 'ready') throw new Error(`Redis chưa sẵn sàng (${client.status})`);
      const out = await withQueueTimeout(Promise.resolve(fn(client)), `5xx:${label}`, timeoutMs, { breaker: false });
      this.failures = 0;
      return out;
    } catch (err) {
      this.failures += 1;
      if (this.failures >= SERVER_ERROR_BREAKER_THRESHOLD) this.openUntil = Date.now() + SERVER_ERROR_BREAKER_OPEN_MS;
      throw err;
    }
  }
}
