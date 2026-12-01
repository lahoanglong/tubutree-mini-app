import { ChevronRight, MapPin } from 'lucide-react';
import type { CartShipToView } from '@tubutree/app-core/commerce/cart-ship-to';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { useSmartNavigate } from '../../lib/smart-nav';
import { haptic } from '../../utils/haptic';

/**
 * Dòng "Giao tới …" ở đầu giỏ (tubu-w75-03): địa chỉ dùng để tính phí giao (phường, tỉnh), cả dòng là một nút 44px tới chỗ đổi địa chỉ (`href`).
 * Đang hỏi thì giữ đúng chiều cao bằng khung chờ để danh sách không bị đẩy. Chữ ở `cartShipToView` (app-core), lớp CSS ở declutter.css (web: mini.css).
 */
export function CartShipTo({ view, href }: { view: CartShipToView; href: string }) {
  const go = useSmartNavigate();
  if (view.state === 'loading') {
    return (
      <div className="tubu-ship-to" aria-hidden="true" data-testid="cart-ship-to" data-state="loading">
        <MapPin size={16} className="tubu-ship-to-icon" />
        <span className="tubu-ship-to-wait" />
      </div>
    );
  }
  return (
    <button
      type="button"
      className="tubu-ship-to"
      aria-label={view.aria}
      data-testid="cart-ship-to"
      data-state={view.state}
      onClick={() => {
        haptic('light');
        go(href);
      }}
    >
      <MapPin size={16} aria-hidden="true" className="tubu-ship-to-icon" />
      <span className="tubu-ship-to-text">{view.text}</span>
      {/* Khoảng trắng trước "Đổi" để chữ nhìn thấy là "… Hà Nội Đổi", khớp aria-label (axe label-content-name-mismatch); flex bỏ qua nó khi dàn. */}
      {view.state === 'known' && ' '}
      <span className="tubu-ship-to-change">
        {view.state === 'known' && fillCopy('checkout.addressChange')}
        <ChevronRight size={16} aria-hidden="true" />
      </span>
    </button>
  );
}
