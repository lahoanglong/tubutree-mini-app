import { accountBuyNow } from '@tubutree/app-core/commerce/account-buy-now';
import { addToCart, getCart, updateCartItem } from './shop-client';

export { ACCOUNT_BUY_NOW_KEY, forgetAccountBuyNow, linesBeforeAccountBuyNow, restoreAccountBuyNow } from '@tubutree/app-core/commerce/account-buy-now';

/** Đưa món "Mua ngay" vào giỏ tài khoản và trả giỏ mới; bấm lại sau khi Back từ thanh toán thì thay phần đã thêm, không cộng nữa. */
export const buyNowToCart = (variationId: string, quantity: number): ReturnType<typeof addToCart> =>
  accountBuyNow({ getCart: () => getCart(), addToCart: (id, qty) => addToCart(id, qty), updateCartItem: (id, qty) => updateCartItem(id, qty) }, variationId, quantity);
