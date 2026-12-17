/**
 * Ảnh thẻ phải là URL tuyệt đối http(s). Chấp nhận `//cdn...` (thêm https) và bỏ khoảng trắng thừa;
 * mọi thứ khác (đường dẫn tương đối, data:, rỗng) trả null để nơi gọi dùng ảnh mặc định.
 */
export function shareThumbnailUrl(raw: string | null | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  const abs = s.startsWith('//') ? `https:${s}` : s;
  try {
    const url = new URL(abs);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
