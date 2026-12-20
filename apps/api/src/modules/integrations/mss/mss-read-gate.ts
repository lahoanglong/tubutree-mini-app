import { Injectable } from '@nestjs/common';

/** Trần mỗi tổ chức MSS. Thanh bên Hộp thư gọi một lần mỗi hội thoại và giữ đệm 30 giây, nên 120 lượt/phút là dư cho cả đội trực. */
export const MSS_READ_LIMIT_PER_MINUTE = 120;
/** Trần theo giờ chặn việc dò SĐT hàng loạt khi khoá bị lộ: tối đa 72.000 số mỗi ngày trên không gian 10^9 số. */
export const MSS_READ_LIMIT_PER_HOUR = 3_000;
/** Hạn cho cả lượt đọc (đặt ở Postgres bằng `statement_timeout`): thanh bên không đáng để giữ một kết nối DB lâu hơn. */
export const MSS_READ_TIMEOUT_MS = 1_500;
export const MSS_READ_BREAKER_THRESHOLD = 5;
export const MSS_READ_BREAKER_OPEN_MS = 30_000;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Danh sách tổ chức được gọi rất ngắn; trần này chỉ để bộ đếm không lớn vô hạn nếu cấu hình sai. */
const MAX_TRACKED_ORGS = 256;

export type MssReadRefusal = { kind: 'rate_limited' | 'unavailable'; retryAfterSec: number };
export type MssReadBreakerState = 'closed' | 'open' | 'half_open';

export interface MssReadGateSnapshot {
  state: MssReadBreakerState;
  consecutiveFailures: number;
  /** Số lượt bị từ chối vì quá tần suất kể từ lúc tiến trình khởi động. */
  rateLimited: number;
}

export class MssReadRefusedError extends Error {
  constructor(readonly refusal: MssReadRefusal) {
    super(`mss_read_${refusal.kind}`);
    this.name = 'MssReadRefusedError';
  }
}

interface Window {
  startedAt: number;
  count: number;
}

/**
 * Cổng bảo vệ cho cầu chỉ-đọc MSS → Tubu: trần tần suất theo tổ chức và ngắt mạch khi DB chậm hoặc lỗi liên tiếp.
 * Trạng thái nằm trong bộ nhớ tiến trình: API chạy một bản, và một bản thứ hai chỉ nhân đôi trần chứ không mở cổng.
 * Ngắt mạch để Hộp thư MSS nhận 503 ngay thay vì mỗi hội thoại mở ra lại xếp thêm một truy vấn lên DB đang quá tải.
 */
@Injectable()
export class MssReadGate {
  private readonly minute = new Map<string, Window>();
  private readonly hour = new Map<string, Window>();
  private failures = 0;
  private openUntil = 0;
  private probing = false;
  private rateLimited = 0;

  /** `now` truyền vào để test điều khiển đồng hồ. */
  async run<T>(org: string, work: () => Promise<T>, now: () => number = Date.now): Promise<T> {
    const refusal = this.admit(org, now());
    if (refusal) throw new MssReadRefusedError(refusal);
    const probe = this.failures >= MSS_READ_BREAKER_THRESHOLD;
    if (probe) this.probing = true;
    try {
      const result = await work();
      this.failures = 0;
      this.openUntil = 0;
      return result;
    } catch (err) {
      this.failures += 1;
      if (this.failures >= MSS_READ_BREAKER_THRESHOLD)
        this.openUntil = now() + MSS_READ_BREAKER_OPEN_MS;
      throw err;
    } finally {
      if (probe) this.probing = false;
    }
  }

  snapshot(now: number = Date.now()): MssReadGateSnapshot {
    return {
      state: this.stateAt(now),
      consecutiveFailures: this.failures,
      rateLimited: this.rateLimited,
    };
  }

  private stateAt(now: number): MssReadBreakerState {
    if (this.failures < MSS_READ_BREAKER_THRESHOLD) return 'closed';
    return now < this.openUntil ? 'open' : 'half_open';
  }

  private admit(org: string, now: number): MssReadRefusal | null {
    const state = this.stateAt(now);
    if (state === 'open')
      return {
        kind: 'unavailable',
        retryAfterSec: Math.max(1, Math.ceil((this.openUntil - now) / 1000)),
      };
    // Hết hạn ngắt: đúng một lượt dò được đi; các lượt tới cùng lúc bị từ chối để không dồn lên DB vừa hồi.
    if (state === 'half_open' && this.probing) return { kind: 'unavailable', retryAfterSec: 1 };
    const perMinute = this.windowOf(this.minute, org, now, MINUTE_MS);
    const perHour = this.windowOf(this.hour, org, now, HOUR_MS);
    const wait = Math.max(
      waitSec(perMinute, now, MINUTE_MS, MSS_READ_LIMIT_PER_MINUTE),
      waitSec(perHour, now, HOUR_MS, MSS_READ_LIMIT_PER_HOUR),
    );
    if (wait > 0) {
      this.rateLimited += 1;
      return { kind: 'rate_limited', retryAfterSec: wait };
    }
    perMinute.count += 1;
    perHour.count += 1;
    return null;
  }

  private windowOf(windows: Map<string, Window>, org: string, now: number, sizeMs: number): Window {
    let w = windows.get(org);
    if (!w || now - w.startedAt >= sizeMs) {
      if (!w && windows.size >= MAX_TRACKED_ORGS) windows.clear();
      w = { startedAt: now, count: 0 };
      windows.set(org, w);
    }
    return w;
  }
}

/** 0 khi cửa sổ còn suất, ngược lại là số giây tới khi cửa sổ mở lại. */
function waitSec(w: Window, now: number, sizeMs: number, limit: number): number {
  return w.count < limit ? 0 : Math.max(1, Math.ceil((w.startedAt + sizeMs - now) / 1000));
}
