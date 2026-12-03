import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Chặn dò SĐT qua `PATCH /users/me/contact-phone`: câu 409 "SĐT đã có người dùng" (và SĐT có lời mời quyền nhân sự) cho biết số nào là khách Tubu,
 * số nào là nhân viên. Trần 5 lượt/phút của route vẫn cho dò hàng nghìn số mỗi ngày từ một tài khoản email tạo tự do, nên đếm riêng số lần
 * bị 409 theo tài khoản: quá `PROBE_MAX_CONFLICTS` lần trong `PROBE_WINDOW_MS` thì từ chối mọi lượt tiếp theo (429) mà không tra DB.
 * Khách thật gõ nhầm vài lần không chạm trần. Bộ nhớ trong tiến trình (API hiện chạy một tiến trình, cùng cách của bộ đếm throttle); khởi động lại
 * thì đếm lại từ đầu, chỉ làm lỏng đi chứ không khoá nhầm ai.
 */
export const PROBE_MAX_CONFLICTS = 3;
export const PROBE_WINDOW_MS = 24 * 60 * 60_000;
/** Trần số tài khoản được nhớ: quá thì bỏ các mục đã hết hạn rồi bỏ mục cũ nhất. */
const MAX_TRACKED = 10_000;

export const CONTACT_PHONE_PROBE_MESSAGE = 'Bạn đã thử quá nhiều số điện thoại hôm nay. Vui lòng thử lại vào ngày mai hoặc liên hệ CSKH Tubu Tree.';

export class ContactPhoneProbeGuard {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  /** Ném 429 nếu tài khoản đã hết lượt bị 409 trong cửa sổ. Gọi TRƯỚC khi tra DB. */
  assertAllowed(userId: string, now = Date.now()): void {
    const e = this.hits.get(userId);
    if (!e) return;
    if (e.resetAt <= now) {
      this.hits.delete(userId);
      return;
    }
    if (e.count >= PROBE_MAX_CONFLICTS) {
      throw new HttpException(
        { statusCode: 429, error: 'Too Many Requests', code: 'CONTACT_PHONE_PROBE_LIMIT', message: CONTACT_PHONE_PROBE_MESSAGE, retryAfterSec: Math.ceil((e.resetAt - now) / 1000) },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Ghi một lần bị 409 "SĐT đã có người dùng". */
  recordConflict(userId: string, now = Date.now()): void {
    const e = this.hits.get(userId);
    if (e && e.resetAt > now) {
      e.count += 1;
      return;
    }
    if (this.hits.size >= MAX_TRACKED) this.prune(now);
    this.hits.set(userId, { count: 1, resetAt: now + PROBE_WINDOW_MS });
  }

  private prune(now: number): void {
    for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    while (this.hits.size >= MAX_TRACKED) {
      const oldest = this.hits.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
  }
}
