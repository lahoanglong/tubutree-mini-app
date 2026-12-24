import { create } from 'zustand';
import { getSessionAttribution, sessionLaunchParams } from '../utils/entry-source';
import { useStorefrontContext } from './storefront-context';

/** Giỏ khách mang từ web (`?cart=`), chờ nhập vào giỏ tài khoản. Chuỗi thô: phần giải mã nằm trong chunk tải lười. */
export const useWebHandoff = create<{ cart: string | null }>(() => ({ cart: null }));

/** Áp tham số của link mở app: gian hàng CTV (`s`), mã giới thiệu (`ref`), mã link (`l`) và giỏ từ web. */
export function applyLaunchParams(): void {
  const params = sessionLaunchParams();
  const slug = params.get('s');
  const ref = params.get('ref');
  // ?s= = link gian hàng CTV → kind 'ctv'. (Trang nhãn /brand tự set kind 'brand' khi mở.) ?l= (mã link CTV, đã lọc khuôn) đi kèm đơn.
  if (slug || ref) {
    useStorefrontContext
      .getState()
      .setContext({ slug, referralCode: ref, clickedAt: Date.now(), linkCode: getSessionAttribution()?.linkCode ?? null, ...(slug ? { kind: 'ctv' as const } : {}) });
  }
  const cart = params.get('cart');
  if (cart) useWebHandoff.setState({ cart });
}
