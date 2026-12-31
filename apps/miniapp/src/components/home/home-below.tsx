// Một chunk chung cho các khối Trang chủ nằm dưới màn đầu, để entry không gánh mã của chúng.
export { CommunityPreview } from './community-preview';
export { GreenCornerStrip } from './green-corner-strip';
// Kệ can 10L và Refill, và lưới Gợi ý bỏ món của kệ đó: chung chunk này để entry không gánh.
export { RefillRail, SuggestFeedBelowRefill as SuggestFeed } from './home-refill-rail';
// Dải Story kéo theo cả bộ dựng câu chuyện sản phẩm (preset, sprite, câu chuyện thương hiệu) mà trang chi tiết cũng dùng: để ở đây thì entry không gánh nó.
// `HomeStories` chọn giữa "Video mẹo" và dải Story (khi chưa đủ video).
export { HomeStories } from './home-stories';
// Kệ Mua lại (dải "Mua lại món quen", dòng một món, nút "Báo khi có") chỉ vẽ cho khách cũ đã đăng nhập: khách mới và khách chưa đăng nhập không tải mã của nó.
export { PurchasedRail } from '../reorder/purchased-rail';
// "Đã xem gần đây" ngay dưới Mua lại, cùng khối `purchased` (khách cũ đã đăng nhập): dùng lại dải của Danh mục, dữ liệu chỉ ở máy khách, không thêm sự kiện theo dõi.
export { RecentlyViewedRail } from '../catalog/recently-viewed-rail';
// Khối 12.12 (tubu-w140): chỉ dựng khi cờ công khai `sale1212Enabled` bật, nên cờ tắt thì không ai tải mã của nó.
export { Sale1212Block } from './sale-1212-block';
// Chỗ gắn khối mùa lễ (Noel Xanh): chỉ đọc cấu hình, mã của mùa ở chunk riêng tải khi `theme.seasonal` bật.
export { HomeSeasonSlot } from './home-season-slot';
// Nút nhắn Zalo cuối Trang chủ.
export { SupportContact } from '../support-contact';

import { useScrollRestoration } from '../../hooks/use-scroll-restoration';

/**
 * Giữ vị trí cuộn Trang chủ (Back từ PDP). Nằm trong chunk này để hook cuộn (cùng mã khôi phục) không vào gói đầu; chunk được tải ngay khi
 * mã Trang chủ chạy nên lúc Back nó đã có sẵn. Tự vẽ phần tử neo (`.zaui-page` là cha trực tiếp của nó).
 */
export function HomeScrollRestoration({ ready }: { ready: boolean }) {
  const { anchorRef } = useScrollRestoration('home', ready);
  return <div ref={anchorRef} />;
}
