const BASE = process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api';

/**
 * Đọc cấu hình công khai ở máy chủ lúc dựng trang, cùng URL, cùng hạn 1 giờ và cùng header với `getPublicSupport` của chân trang (layout gốc): Next
 * gộp các lời gọi làm một, nên không thêm request nào và hạn làm mới của trang không đổi. Lỗi gì cũng trả null, nơi gọi tự coi là tắt.
 */
export async function readServerPublicConfig(): Promise<unknown> {
  try {
    const token = typeof window === 'undefined' ? process.env.THROTTLE_BYPASS_TOKEN : undefined;
    const next = { revalidate: 3600 };
    const res = await fetch(`${BASE}/config/public`, token ? { next, headers: { 'x-throttle-bypass': token } } : { next });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
