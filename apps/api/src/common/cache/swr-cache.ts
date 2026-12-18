import { Logger } from '@nestjs/common';
import { safeErrorText } from '../prisma-log-safe';

/**
 * Cache đọc dùng chung trong RAM, kiểu stale-while-revalidate, cho các trang công khai đông khách (Trang chủ, trang sản phẩm,
 * gian hàng khu, danh sách sản phẩm).
 *
 * - Còn tươi (`age < freshMs`): trả ngay.
 * - Đã cũ nhưng còn trong hạn dùng tạm (`age < staleMs`): trả bản cũ ngay, dựng lại ở nền một lần. Khách không bao giờ phải chờ
 *   lượt dựng lại, nên thời gian phản hồi không có "gai" mỗi lần hết hạn như cache chặn.
 * - Quá hạn dùng tạm hoặc chưa có: chờ dựng. Nhiều request cùng khoá dùng chung MỘT lượt dựng (không dồn xuống DB).
 * - Lượt dựng ở nền lỗi, hoặc ra bản "thiếu khối" (`isDegraded`) khi đang có bản đủ: giữ bản cũ, thử lại sau `retryMs`. Lỗi
 *   thoáng qua của DB không làm trang mất khối. Lượt dựng chờ (chưa có bản nào) lỗi thì ném cho người gọi, không nhớ lỗi.
 * - Số khoá có trần (`maxEntries`), bỏ khoá ít dùng nhất trước, nên khoá theo bộ lọc tuỳ ý (tìm kiếm, phân trang) không nuốt RAM.
 * - `invalidate()` tăng thế hệ: lượt dựng đang bay từ trước đó không ghi bản cũ trở lại.
 *
 * Cache theo TỪNG tiến trình. Chạy nhiều bản API thì mỗi bản có cache riêng, độ tươi vẫn bị chặn bởi `staleMs`.
 * Giá trị trả ra là cùng một đối tượng cho mọi người gọi: người gọi không được sửa nó.
 */
export interface SwrCacheOptions<V> {
  /** Tên ngắn cho log. */
  name: string;
  freshMs: number;
  /** Tuổi tối đa còn được trả (tính từ lúc dựng), phải ≥ freshMs. */
  staleMs: number;
  maxEntries: number;
  /** Chờ bao lâu mới dựng lại ở nền sau một lượt nền lỗi/thiếu khối. Mặc định 2 giây. */
  retryMs?: number;
  /** Bản "thiếu khối": không thay bản đủ đang có, và khi phải nhớ thì chỉ nhớ `degradedFreshMs`, không cho dùng tạm. */
  isDegraded?: (value: V) => boolean;
  /** Mặc định 3 giây. */
  degradedFreshMs?: number;
  now?: () => number;
}

interface Entry<V> {
  value: V;
  builtAt: number;
  freshMs: number;
  staleMs: number;
  /** Không dựng lại ở nền trước mốc này (sau một lượt nền lỗi). */
  retryAt: number;
  degraded: boolean;
}

export interface SwrCacheStats {
  fresh: number;
  stale: number;
  miss: number;
  refreshFailed: number;
  size: number;
}

export class SwrCache<V> {
  private readonly logger: Logger;
  private readonly entries = new Map<string, Entry<V>>();
  private readonly inflight = new Map<string, Promise<V>>();
  private epoch = 0;
  private readonly counters = { fresh: 0, stale: 0, miss: 0, refreshFailed: 0 };
  private readonly now: () => number;
  private readonly retryMs: number;
  private readonly degradedFreshMs: number;

  constructor(private readonly opts: SwrCacheOptions<V>) {
    if (!(opts.freshMs > 0) || !(opts.staleMs >= opts.freshMs) || !(opts.maxEntries >= 1)) {
      throw new Error(`SwrCache ${opts.name}: cần freshMs > 0, staleMs ≥ freshMs, maxEntries ≥ 1`);
    }
    this.logger = new Logger(`SwrCache:${opts.name}`);
    this.now = opts.now ?? Date.now;
    this.retryMs = opts.retryMs ?? 2_000;
    this.degradedFreshMs = opts.degradedFreshMs ?? 3_000;
  }

  async get(key: string, load: () => Promise<V>, now: number = this.now()): Promise<V> {
    const entry = this.entries.get(key);
    if (entry) {
      const age = now - entry.builtAt;
      if (age < entry.freshMs) {
        this.counters.fresh++;
        this.touch(key, entry);
        return entry.value;
      }
      if (age < entry.staleMs) {
        this.counters.stale++;
        this.touch(key, entry);
        if (now >= entry.retryAt) this.refreshInBackground(key, load, now);
        return entry.value;
      }
    }
    this.counters.miss++;
    return this.loadShared(key, load, now);
  }

  /** Bỏ một khoá, hoặc mọi khoá khi không truyền. Lượt dựng đang bay không ghi lại bản cũ. */
  invalidate(key?: string): void {
    this.epoch++;
    if (key === undefined) {
      this.entries.clear();
      this.inflight.clear();
      return;
    }
    this.entries.delete(key);
    this.inflight.delete(key);
  }

  stats(): SwrCacheStats {
    return { ...this.counters, size: this.entries.size };
  }

  private touch(key: string, entry: Entry<V>): void {
    // Map giữ thứ tự chèn: chèn lại đưa khoá về cuối, khoá đầu Map là khoá lâu không dùng nhất.
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private loadShared(key: string, load: () => Promise<V>, now: number): Promise<V> {
    const running = this.inflight.get(key);
    if (running) return running;
    const epoch = this.epoch;
    const run = (async () => {
      const value = await load();
      if (epoch === this.epoch) this.store(key, value, now);
      return value;
    })();
    this.track(key, run);
    return run;
  }

  /**
   * Giữ lượt dựng trong `inflight` tới khi xong rồi gỡ. Gỡ SAU khi đã đặt (không trong finally của lượt dựng): loader ném lỗi
   * đồng bộ thì lượt dựng xong trước cả lúc đặt, gỡ trong finally sẽ để lại lời hứa hỏng chặn mọi lượt sau.
   */
  private track(key: string, run: Promise<V>): void {
    this.inflight.set(key, run);
    const clear = () => {
      if (this.inflight.get(key) === run) this.inflight.delete(key);
    };
    run.then(clear, clear);
  }

  private refreshInBackground(key: string, load: () => Promise<V>, now: number): void {
    if (this.inflight.has(key)) return;
    const epoch = this.epoch;
    const run = (async () => {
      const value = await load();
      if (epoch !== this.epoch) return value;
      const prev = this.entries.get(key);
      if (prev && !prev.degraded && this.opts.isDegraded?.(value)) {
        this.backoff(key, now);
        return prev.value;
      }
      this.store(key, value, now);
      return value;
    })();
    this.track(key, run);
    run.catch((err: unknown) => {
      this.counters.refreshFailed++;
      if (epoch === this.epoch) this.backoff(key, now);
      this.logger.warn(`Dựng lại ở nền lỗi, giữ bản cũ: ${safeErrorText(err)}`);
    });
  }

  private backoff(key: string, now: number): void {
    const entry = this.entries.get(key);
    if (entry) entry.retryAt = now + this.retryMs;
  }

  private store(key: string, value: V, now: number): void {
    const degraded = this.opts.isDegraded?.(value) === true;
    const freshMs = degraded ? Math.min(this.opts.freshMs, this.degradedFreshMs) : this.opts.freshMs;
    this.entries.delete(key);
    this.entries.set(key, {
      value,
      builtAt: now,
      freshMs,
      staleMs: degraded ? freshMs : this.opts.staleMs,
      retryAt: now,
      degraded,
    });
    while (this.entries.size > this.opts.maxEntries) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
  }
}

/** Khoá ổn định cho một đối tượng truy vấn phẳng: cùng bộ lọc khác thứ tự trường vẫn cùng khoá; trường `undefined` bị bỏ. */
export function stableQueryKey(query: object): string {
  const rec = query as Record<string, unknown>;
  const keys = Object.keys(rec).filter((k) => rec[k] !== undefined).sort();
  return JSON.stringify(keys.map((k) => [k, rec[k]]));
}
