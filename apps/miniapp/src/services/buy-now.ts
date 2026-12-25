import { accountBuyNow } from '@tubutree/app-core/commerce/account-buy-now';
import { addToCart, getCart, updateCartItem, type AddToCartSource, type CartSummary } from './shop-api';

/** "Mua ngay" ở trang món và Giờ vàng: bấm lại sau khi Back từ thanh toán thì thay phần đã thêm, không cộng nữa (cùng luật với web). */
export const buyNowToCart = (variationId: string, quantity: number, source?: AddToCartSource) =>
  accountBuyNow<CartSummary>(
    {
      getCart: () => getCart(),
      addToCart: (id, qty) => (source ? addToCart(id, qty, source) : addToCart(id, qty)),
      updateCartItem: (id, qty) => updateCartItem(id, qty),
    },
    variationId,
    quantity,
  );
