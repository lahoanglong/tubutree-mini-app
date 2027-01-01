import { CART_CLOSED_NOTICE_MINI } from '@tubutree/app-core/commerce/ordering-pause';
import { vi } from '../../i18n/vi';
import { useSmartNavigate } from '../../lib/smart-nav';
import { EmptyState } from '../ui/empty-state';

/** Thân màn Giỏ hàng và Thanh toán khi khoá tạm ngưng bật: chỉ đổi giao diện, giỏ của khách giữ nguyên. */
export function CartClosed() {
  const goSmart = useSmartNavigate();
  return <EmptyState art="basket" heading={CART_CLOSED_NOTICE_MINI} ctaLabel={vi.cart.emptyCta} onCta={() => goSmart('/browse')} />;
}
