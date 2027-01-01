import { ShoppingCart } from 'lucide-react';
import { useCartCount } from '../hooks/use-cart-count';
import { useSmartNavigate } from '../lib/smart-nav';
import { vi } from '../i18n/vi';
import { haptic } from '../utils/haptic';
import { Icon } from './ui/icon';
import { CartBadge } from './ui/cart-badge';
import { useOrderingPaused } from './consult/ordering-paused';

/** Nút giỏ dùng chung ở header các trang mua sắm (spec §3.5). */
export function CartButton() {
  const goSmart = useSmartNavigate();
  const count = useCartCount();
  if (useOrderingPaused()) return null;
  return (
    <button
      type="button"
      aria-label={count > 0 ? vi.cart.buttonLabelWithCount(count) : vi.cart.buttonLabel}
      data-cart-target=""
      className="tubu-press"
      onClick={() => {
        haptic('light');
        goSmart('/cart');
      }}
      style={{
        position: 'relative',
        flex: '0 0 auto',
        width: 44,
        height: 44,
        padding: 0,
        border: 'none',
        borderRadius: 'var(--radius-pill)',
        background: 'var(--color-action-secondary-bg)',
        display: 'grid',
        placeItems: 'center',
        cursor: 'pointer',
      }}
    >
      <Icon icon={ShoppingCart} size="md" tone="brand" />
      <CartBadge count={count} />
    </button>
  );
}
