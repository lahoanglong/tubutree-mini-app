import { FLOWER_BADGE_TEXT } from '@tubutree/app-core/flower-zone';

/**
 * Nhãn đối tác giao hoa: "Giao bởi La Vie Est Belle - Flower & Gift". Dùng ở trang khu hoa, thẻ sản phẩm, tóm tắt thanh toán, chi tiết đơn.
 * Máy chủ render, không có JS ở trình duyệt. Kiểu dáng `.fz-badge` nằm ở components/flower/flower-zone.css.
 */
export function FlowerPartnerBadge({ className = '' }: { className?: string }) {
  return (
    <span className={`fz-badge ${className}`.trim()} data-testid="flower-partner-badge">
      <svg aria-hidden viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
        <path d="M8 14V7M8 7C8 4.5 6 3 3.5 3c0 2.5 1.8 4 4.5 4zM8 9c0-2.2 1.8-3.5 4.3-3.5C12.3 7.700 10.500 9 8 9z" />
      </svg>
      {FLOWER_BADGE_TEXT}
    </span>
  );
}
