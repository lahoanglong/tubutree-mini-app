import type { CartShareAddedDTO, CartShareCreatedDTO, CartShareDTO, CartShareLineInput } from '@tubutree/shared-types';
import type { HttpClient } from '../http';

/** Tạo link "Gửi giỏ này". Web truyền mã máy của giỏ khách; Mini App bỏ trống vì lớp http của nó đã gắn mã máy vào mọi lời gọi. */
export const createCartShare = (http: HttpClient, items: CartShareLineInput[], deviceId?: string) =>
  http.post<CartShareCreatedDTO>('/cart-shares', { items }, deviceId ? { anonymous: true, headers: { 'x-guest-device': deviceId } } : undefined);

export const getCartShare = (http: HttpClient, code: string, headers?: Record<string, string>) =>
  http.get<CartShareDTO>(`/cart-shares/${encodeURIComponent(code)}`, { anonymous: true, ...(headers ? { headers } : {}) });

/** Đưa các món còn mua được vào giỏ tài khoản. Máy chủ bù cho đủ số lượng nên gọi lại không nhân đôi. */
export const addSharedCart = (http: HttpClient, code: string) => http.post<CartShareAddedDTO>(`/cart/shared/${encodeURIComponent(code)}`, {});
