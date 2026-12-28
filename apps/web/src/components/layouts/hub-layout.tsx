import type { ReactNode } from 'react';

export interface HubLayoutProps {
  /** Khối giới thiệu mặc định của web (`HomeEditorialHero`), chỉ từ md; đứng ĐẦU trang ở md–lg và chiếm chỗ của banner từ lg. Dùng khi không có banner chiến dịch (hai khối không cùng xuất hiện). */
  hero?: ReactNode;
  /** Banner chiến dịch (chờ P11). Không có thì không vẽ khung và `aside` chiếm cả hàng. */
  banner?: ReactNode;
  /** Dưới lg banner đứng TRÊN `aside` (lối vào vòng quay phải thấy ngay màn đầu); từ lg vị trí trong lưới không đổi. */
  bannerFirst?: boolean;
  /** Khối liền dưới banner (Danh mục): dưới lg đứng giữa banner và `aside` khi `bannerFirst`, từ lg nằm cột trái ở hàng thứ hai, `aside` trải cả hai hàng để banner thấp hơn `aside` không để lại khoảng trống. */
  belowBanner?: ReactNode;
  /** Thẻ thành viên hoặc quà khách mới, cùng Việc cần làm. */
  aside: ReactNode;
  /** Mọi khối còn lại của trang, trải hết 12 cột bên dưới. */
  children: ReactNode;
}

/**
 * Khung lưới của các trang "hub" (Trang chủ) trên máy tính: từ lg là lưới 12 cột, `banner` (hoặc `hero`) 8 cột bên trái và `aside` 4 cột bên phải cùng hàng (không có cả hai
 * thì `aside` cả 12 cột), `children` 12 cột bên dưới. Dưới lg mọi khung bọc là `display: contents`: không thêm khung nào, các khối xếp liền như ở Mini App 375px.
 * Thứ tự DOM là thứ tự điện thoại (`aside` → `banner` → `children`; `bannerFirst` thì `banner` → `belowBanner` → `aside` → `children`) nên không cần đổi thứ tự bằng CSS; từ lg banner được đặt vào cột đầu bằng vị trí lưới.
 */
export function HubLayout({ hero, banner, bannerFirst = false, belowBanner, aside, children }: HubLayoutProps) {
  const present = (n: ReactNode) => n !== undefined && n !== null && n !== false;
  const hasBanner = present(banner);
  const hasHero = present(hero) && !hasBanner;
  const bannerPart = hasBanner && (
    <div data-hub-part="banner" className="contents lg:col-span-8 lg:col-start-1 lg:row-start-1 lg:block">
      {banner}
    </div>
  );
  return (
    <div data-testid="hub-layout" className={`contents lg:grid lg:grid-cols-12 lg:gap-6${present(belowBanner) ? ' lg:grid-rows-[auto_1fr]' : ''}`}>
      {/* `hero` đứng đầu DOM nhưng ẩn dưới md nên điện thoại vẫn đúng thứ tự Mini (không có khối này); ở md–lg nó nằm trên `aside`, từ lg đứng cột đầu cùng hàng. */}
      {hasHero && (
        <div data-hub-part="hero" className="hidden md:block lg:col-span-8 lg:col-start-1 lg:row-start-1">
          {hero}
        </div>
      )}
      {bannerFirst && bannerPart}
      {present(belowBanner) && (
        <div data-hub-part="below-banner" className="contents lg:col-span-8 lg:col-start-1 lg:row-start-2 lg:block">
          {belowBanner}
        </div>
      )}
      <div data-hub-part="aside" className={hasBanner || hasHero ? `contents lg:col-span-4 lg:col-start-9 lg:row-start-1 lg:block${present(belowBanner) ? ' lg:row-span-2' : ''}` : 'contents lg:col-span-12 lg:block'}>
        {aside}
      </div>
      {!bannerFirst && bannerPart}
      <div data-hub-part="rest" className="contents lg:col-span-12 lg:block">
        {children}
      </div>
    </div>
  );
}
