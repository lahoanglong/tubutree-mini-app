import { CATEGORY_GRID_MAX_CELLS, homeCategoriesBlockHeight, HOME_SETTLING_HEIGHTS as H } from '@tubutree/app-core/home-layout';
import { Skeleton } from '@/components/mini';

/**
 * Khung chờ chung cho mọi khối dưới dải ngữ cảnh, đúng thứ tự khối thật: dải bán chạy đầu tiên, danh mục (luôn một hàng 5 ô), Bento Hub hệ sinh thái + lối tắt nhanh
 * (hiện ở mọi khổ màn hình như `ShortcutGrid`), rồi dải Story. Banner tự ẩn khi không có gì, còn Giá sốc và lối vào vòng quay đứng trên khung chờ và có sẵn trong HTML đầu, nên khung chờ không giữ chỗ cho chúng.
 */
/** Web có 2 hàng ô (lưới 8 icon dịch vụ): thêm một hàng 80 và khe 4 so với `H.shortcuts` của Mini App (một hàng). */
export const WEB_SHORTCUTS_HEIGHT = H.shortcuts + 80 + 4;

export function HomeSettlingSkeleton({ categoryCells = CATEGORY_GRID_MAX_CELLS }: { categoryCells?: number }) {
  return (
    <div data-testid="home-settling" aria-hidden="true" className="flex flex-col gap-4">
      <Skeleton height={H.products} radius="var(--radius-card)" />
      <Skeleton height={homeCategoriesBlockHeight(Math.min(categoryCells, CATEGORY_GRID_MAX_CELLS))} radius="var(--radius-card)" />
      <Skeleton height={WEB_SHORTCUTS_HEIGHT} radius="var(--radius-card)" />
      <Skeleton height={H.stories} radius="var(--radius-card)" />
    </div>
  );
}
