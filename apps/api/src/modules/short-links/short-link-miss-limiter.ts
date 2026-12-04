/**
 * Đếm lượt TRA TRƯỢT (mã sai dạng, không có, hết hạn, thu hồi) theo khoá client trong cửa sổ trượt cố định. Vượt trần thì chặn mọi lượt tra
 * của khoá đó (kể cả mã đúng) tới hết cửa sổ: kẻ dò mã chỉ thử được `limit` mã mỗi `windowMs`, còn khách mở link đúng không bị đếm.
 * Bộ nhớ trong tiến trình (một instance API); có trần số khoá để không phình vô hạn khi bị tấn công đổi khoá liên tục.
 */
export class MissLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit = 20,
    private readonly windowMs = 60_000,
    private readonly maxKeys = 10_000,
  ) {}

  /** true nếu khoá đang bị chặn. */
  isBlocked(key: string, now = Date.now()): boolean {
    const e = this.hits.get(key);
    if (!e) return false;
    if (e.resetAt <= now) {
      this.hits.delete(key);
      return false;
    }
    return e.count >= this.limit;
  }

  recordMiss(key: string, now = Date.now()): void {
    const e = this.hits.get(key);
    if (e && e.resetAt > now) {
      e.count += 1;
      return;
    }
    if (this.hits.size >= this.maxKeys) this.prune(now);
    // Vẫn đầy sau khi dọn hạn: bỏ khoá cũ nhất (Map giữ thứ tự chèn) thay vì từ chối ghi, để kẻ tấn công không "đẩy" khoá của mình ra khỏi bộ đếm một cách có lợi.
    if (this.hits.size >= this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest !== undefined) this.hits.delete(oldest);
    }
    this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
  }

  private prune(now: number): void {
    for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
  }

  get size(): number {
    return this.hits.size;
  }
}
