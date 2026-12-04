'use client';

/**
 * Biển báo đầu tab Đơn của admin (W323): đơn đang chuyển dần sang MSS. Không ẩn tab, không chuyển hướng: màn Đơn vẫn dùng bình thường, nút mở MSS ở tab mới.
 * `url` do máy chủ quyết (`adminOrdersMssUrl` ở cấu hình công khai: có khi cờ `admin.orders_moved_banner_enabled` bật VÀ `admin.mss_orders_url` là https hợp lệ).
 * Kiểm lại https ở đây để đường dẫn http hay sai dạng (API cũ, cache cũ) không bao giờ ra nút.
 */
function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    const u = new URL(text);
    return u.protocol === 'https:' && u.hostname && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

export function OrdersMssBanner({ url }: { url: string | null | undefined }) {
  const href = safeHttpsUrl(url);
  if (!href) return null;
  return (
    <div data-testid="orders-mss-banner" role="note" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-stone-800">
      <p className="min-w-0 flex-1">Quản lý đơn đang chuyển dần sang MSS (lọc nhanh Web, Mini App, Zalo, Shopee). Màn này vẫn dùng bình thường.</p>
      <a
        href={href}
        target="_blank"
        rel="noopener"
        className="inline-flex min-h-11 flex-none items-center whitespace-nowrap rounded-control border border-stone-450 bg-stone-0 px-4 font-medium text-forest-700 underline"
      >
        Mở MSS
        <span className="sr-only"> (mở tab mới)</span>
      </a>
    </div>
  );
}
