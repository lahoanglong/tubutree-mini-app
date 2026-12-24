/**
 * Link người bán gửi tay (`utm_campaign=ban-<kênh>-<tên>`, tạo ở /admin/link-ban-hang). Người nhận thường đã biết Tubu nên máy họ có chạm đầu từ
 * trước; máy nhớ riêng link mở GẦN NHẤT trong 7 ngày và gửi kèm đơn. Khuôn dùng chung với apps/api/src/common/attribution.ts: sửa một nơi phải
 * sửa cả hai. Hạn 7 ngày trùng `SELLER_LINK_DAYS` ở seller-link-funnel.ts của API.
 */
export const SELLER_LINK_PATTERN = /^ban-(?:zalo|nhom|the|fb)-[a-z0-9][a-z0-9-]{0,29}$/;
export const SELLER_LINK_KEY = 'tubu_sl';
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** Đúng khuôn và không chứa dãy từ 9 chữ số (số điện thoại, kể cả ngăn bằng gạch). */
export function isSellerLink(v: unknown): v is string {
  return typeof v === 'string' && SELLER_LINK_PATTERN.test(v) && !/\d{9}/.test(v.replace(/-/g, ''));
}

/** Trang vừa mở có link gửi tay thì nhớ và trả link đó; không có thì giữ nguyên link đang nhớ. */
export function captureSellerLink(search: string, now: number = Date.now()): string | undefined {
  const link = new URLSearchParams(search).get('utm_campaign');
  if (!isSellerLink(link)) return undefined;
  try {
    localStorage.setItem(SELLER_LINK_KEY, JSON.stringify({ link, at: now }));
  } catch {
    /* trình duyệt chặn lưu trữ: vẫn đếm lượt mở, chỉ mất phần gắn với đơn */
  }
  return link;
}

export function readSellerLink(now: number = Date.now()): string | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(SELLER_LINK_KEY) ?? 'null') as { link?: unknown; at?: unknown } | null;
    if (!v || !isSellerLink(v.link) || typeof v.at !== 'number') return undefined;
    return now >= v.at && now - v.at < KEEP_MS ? v.link : undefined;
  } catch {
    return undefined;
  }
}
