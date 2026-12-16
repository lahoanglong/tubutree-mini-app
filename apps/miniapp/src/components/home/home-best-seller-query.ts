import { useQuery } from '@tanstack/react-query';
import { bestSellersWithBasis } from '@tubutree/app-core/api/browse';
import { countReelEligible, REEL_MIN_ITEMS } from '@tubutree/app-core/commerce/story-reel-eligible';
import { HOME_BEST_SELLER_LIMIT } from '@tubutree/app-core/home-layout';
import { fetchProducts } from '../../services/shop-api';

/**
 * Query Bán chạy nhất của Trang chủ, dùng chung cho `useHomeShelves` và `BestSellerRailQuery` (cùng khoá nên dùng chung dữ liệu đã tải). Đi qua `fetchProducts`
 * (có đường tắt khối `/home`), lùi về `best_seller` khi API cũ từ chối thước đo 30 ngày và trả `basis` để kệ ghi đúng thước đo.
 */
export const homeBestSellerQuery = {
  queryKey: ['products', 'home-best-seller'] as const,
  queryFn: () => bestSellersWithBasis((sort) => fetchProducts({ limit: HOME_BEST_SELLER_LIMIT, sort })),
};

const REEL_PROBE_STALE_MS = 60_000;

/**
 * Kệ Bán chạy nhất đã về mà không đủ món cho vòng Câu chuyện (hoặc lỗi): khối `stories` không có gì để vẽ trừ khi đủ video, nên không giữ khung chờ
 * `HOME_SETTLING_HEIGHTS.stories` (giữ rồi co về 0 làm mọi khối dưới nhảy lên đúng chừng đó). Cùng khoá với `useHomeShelves`, không thêm request.
 */
export function useReelUnavailable(): boolean {
  const best = useQuery({ ...homeBestSellerQuery, staleTime: REEL_PROBE_STALE_MS });
  return !best.isPending && countReelEligible(best.data?.data) < REEL_MIN_ITEMS;
}
