import { Notice } from './ui';

/** Đặt ngay trước nút in hay xuất thẻ, trong cùng khối `data-card-print` với nút. */
export function MarketplaceCardNotice() {
  return (
    <div data-marketplace-card-ban className="w-full">
      <Notice tone="warning">
        <strong>Không bỏ thẻ này vào gói hàng Shopee, TikTok Shop, Lazada.</strong> Shopee và TikTok Shop cấm thẻ dẫn khách ra ngoài sàn, gian hàng có thể bị phạt điểm hoặc khoá. Lazada chưa có văn bản cho phép nên cũng không bỏ. Chỉ dùng cho đơn web, bán tại quầy, hội chợ.
      </Notice>
    </div>
  );
}
