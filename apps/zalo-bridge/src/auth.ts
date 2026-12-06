import { createHash, timingSafeEqual } from 'node:crypto';

// So sánh băm để hai chuỗi khác độ dài vẫn đi qua timingSafeEqual (nó ném lỗi nếu độ dài khác).
function digest(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

export function isAuthorized(header: string | undefined, secret: string): boolean {
  if (!header || !header.startsWith('Bearer ')) return false;
  const given = header.slice(7);
  // Secret chưa đặt hoặc token rỗng không bao giờ khớp: cùng luật safeEqualStrings của API (env.ts chặn thêm lúc khởi động).
  if (given.length === 0 || secret.length === 0) return false;
  return timingSafeEqual(digest(given), digest(secret));
}
