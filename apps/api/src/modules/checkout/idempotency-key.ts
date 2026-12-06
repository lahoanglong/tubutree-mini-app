import { BadRequestException } from '@nestjs/common';

/** Khoá chống đặt trùng (header Idempotency-Key) hợp lệ: UUID hoặc `idk-…` do web/Mini sinh, đường khách vãng lai dùng cùng luật. */
export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_:-]{8,128}$/;

/**
 * Chuẩn hoá header Idempotency-Key của place-order: vắng hoặc rỗng/khoảng trắng → undefined (đặt không khoá, như không gửi header);
 * sai định dạng hay quá dài → 400. Cột orders.idempotencyKey duy nhất toàn cục: khoá '' lưu một lần là mọi đơn khác gửi header rỗng
 * đụng ràng buộc, khoá vài KB làm hỏng chỉ mục.
 */
export function parseIdempotencyKey(raw: string | undefined | null): string | undefined {
  if (raw == null) return undefined;
  const key = raw.trim();
  if (key === '') return undefined;
  if (!IDEMPOTENCY_KEY_RE.test(key)) {
    throw new BadRequestException('Mã chống đặt trùng không hợp lệ: cần 8–128 ký tự gồm chữ, số, "_", ":" hoặc "-".');
  }
  return key;
}
