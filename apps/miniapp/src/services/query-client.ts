import { QueryClient, type InvalidateOptions, type InvalidateQueryFilters } from '@tanstack/react-query';
import { ME_SUMMARY_KEY, summaryKeyAffectedBy } from '@tubutree/app-core/api/me-summary';
import { CATALOG_STALE_MS } from '@tubutree/app-core/catalog-stale';
import { isHttpError } from './http';

/** Lỗi tạm (mất mạng, timeout, 5xx, 429, 408): tải lại sau có thể khỏi. 4xx còn lại là nghiệp vụ, tải lại vẫn y vậy. */
export function isTransientError(error: unknown): boolean {
  if (!isHttpError(error)) return false;
  const status = error.response?.status;
  return !status || status >= 500 || status === 408 || status === 429;
}

/** Cache danh mục dùng chung mọi khách: không gắn với danh tính nên không cần làm mới khi đổi tài khoản. */
export const CATALOG_KEYS = [['products'], ['for-you'], ['categories'], ['brands']] as const;

/**
 * Làm mới ['orders'] (đặt đơn, huỷ đơn, thanh toán), ['notifications'] (đọc tin) hay ['subscriptions'] cũng làm cũ các số của
 * /me/summary (huy hiệu thanh đáy, số đơn và tin chưa đọc ở Cá nhân). Gom ở đây để mọi nơi đang gọi invalidateQueries,
 * kể cả trang chưa viết, không phải nhớ khoá summary; query không có người xem chỉ bị đánh dấu cũ, không gọi mạng.
 */
export class TubuQueryClient extends QueryClient {
  private summaryRefresh: Promise<void> | null = null;

  override invalidateQueries(filters?: InvalidateQueryFilters, options?: InvalidateOptions): Promise<void> {
    const own = super.invalidateQueries(filters, options);
    if (!summaryKeyAffectedBy(filters?.queryKey)) return own;
    // Kéo-để-làm-mới làm mới ba gốc khoá liền nhau: gộp theo microtask để chỉ MỘT lời gọi summary, vẫn giữ cancelRefetch mặc định
    // (lần tải cũ đang bay bị huỷ nên không ghi đè số cũ lên số mới). Promise trả về chờ cả summary.
    this.summaryRefresh ??= Promise.resolve().then(() => {
      this.summaryRefresh = null;
      return super.invalidateQueries({ queryKey: ME_SUMMARY_KEY });
    });
    return Promise.all([own, this.summaryRefresh]).then(() => undefined);
  }
}

let activeClient: QueryClient | null = null;

/**
 * QueryClient mà app đang chạy (bản tạo gần nhất). Client được dựng ở components/app.tsx nên store/auth.ts lấy nó qua đây
 * để làm mới cache khi danh tính đổi; trước khi app dựng (hoặc trong test không dựng) thì trả null.
 */
export function getQueryClient(): QueryClient | null {
  return activeClient;
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * QueryClient của app. Khác mặc định của react-query:
 *  - query `networkMode: 'always'`: mặc định 'online' TẠM DỪNG query khi máy báo offline — query chưa có dữ liệu không
 *    bao giờ lỗi, không bao giờ tải, nên trang chỉ có `data` rỗng và vẽ màn "chưa có đơn/giỏ trống" sai sự thật (R5-BUYER-1).
 *    'always' gửi request thật, lỗi mạng thành `isError` để trang hiện câu "Mất mạng…" kèm nút Thử lại.
 *  - query lỗi tạm tự tải lại khi có mạng lại (refetchOnReconnect) và khi khách quay lại app (visibilitychange); query
 *    đã có dữ liệu thì không tải thừa mỗi lần quay lại. Phiên đăng nhập có cơ chế riêng (hooks/use-auth-phase.ts).
 *  - query không retry lỗi 4xx; offline thì không retry; staleTime ngắn cho tiền/đơn/ví.
 *  - mutation `networkMode: 'always'`: mặc định 'online' TẠM DỪNG mutation khi máy báo offline rồi tự chạy khi có mạng lại —
 *    bấm "Đặt hàng" lúc mất sóng thì không có phản hồi nào, và đơn tự được tạo sau đó kể cả khi khách đã rời màn hình. 'always'
 *    gửi request thật, lỗi mạng rơi vào onError (hiện câu "Có vẻ mất mạng…"), không có hàng đợi nào chạy lại về sau.
 */
export function createQueryClient(): QueryClient {
  const client = new TubuQueryClient({
    defaultOptions: {
      queries: {
        networkMode: 'always',
        // Không retry lỗi 4xx (nghiệp vụ/401) — 401 đã được interceptor tự refresh+retry;
        // retry thêm chỉ làm tăng churn. Chỉ retry 1 lần cho lỗi mạng/5xx, và không retry khi máy đang offline.
        retry: (failureCount, error) => {
          if (isOffline()) return false;
          // Hết hạn chờ 15 giây rồi: thử ngầm lần nữa là khách nhìn khung chờ nửa phút mới thấy nút Thử lại.
          if (isHttpError(error) && error.code === 'ECONNABORTED') return false;
          const status = isHttpError(error) ? error.response?.status : undefined;
          if (status && status >= 400 && status < 500) return false;
          return failureCount < 1;
        },
        refetchOnReconnect: true,
        refetchOnWindowFocus: (query) => query.state.status === 'error' && isTransientError(query.state.error),
        // Default staleTime ngắn (10s) — money/auth/orders/wallet/notifications cần tươi
        // ngay sau action (vd thanh toán WALLET trừ tiền; nếu staleTime 60s mà thiếu
        // invalidate ở 1 nơi nào đó → user thấy số dư cũ).
        // Catalog/brands/categories chậm-đổi (~15p sync Pancake) nên override staleTime: 60_000
        // tại từng useQuery để giữ lợi ích cache (xem browse.tsx/home.tsx).
        staleTime: 10_000,
      },
      mutations: {
        networkMode: 'always',
      },
    },
  });
  // Danh sách sản phẩm đổi chậm (đồng bộ Pancake ~15 phút): quay lại trong 60 giây thì dùng lại, không gọi lại cả sort=best_seller.
  for (const key of CATALOG_KEYS) client.setQueryDefaults(key, { staleTime: CATALOG_STALE_MS });
  // Giỏ lưu theo tài khoản và dùng chung với web: thêm món ở web rồi quay lại Mini App phải thấy giỏ mới (mặc định chỉ refetch khi đang lỗi). Chỉ gọi lại khi đã cũ (10 giây).
  client.setQueryDefaults(['cart'], { refetchOnWindowFocus: true });
  activeClient = client;
  return client;
}
