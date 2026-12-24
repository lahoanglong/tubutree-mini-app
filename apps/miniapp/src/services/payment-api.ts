import { api } from './api';

/**
 * Cách trả tiền Mini App được bày, do máy chủ quyết (hôm nay chỉ COD). `enabled: false` = máy chủ chưa có khoá Checkout SDK: Mini App báo chưa đặt được,
 * không cho đặt ngoài SDK.
 */
export interface ZaloCheckoutConfig {
  enabled: boolean;
  methods?: string[];
}
export const ZALO_CHECKOUT_CONFIG_KEY = ['zalo-checkout-config'] as const;
export const getZaloCheckoutConfig = () => api.get<ZaloCheckoutConfig>('/payments/zalo-checkout/config').then((r) => r.data);

/** Tham số cho CheckoutSDK.createOrder do máy chủ chọn và ký (số tiền và cách trả không lấy từ máy khách). */
export interface ZaloCheckoutSession {
  amount: number;
  desc: string;
  item: Array<Record<string, unknown>>;
  extradata: string;
  method?: string;
  mac: string;
}
export const createZaloCheckoutSession = (orderCode: string) =>
  api.post<ZaloCheckoutSession>('/payments/zalo-checkout/session', { orderCode }).then((r) => r.data);

/** CONFIRMED = Zalo đã ghi nhận khách chọn COD: đơn vào xử lý, tiền vẫn thu khi giao. */
export type ZaloCheckoutResult = { status: 'PAID' | 'CONFIRMED' | 'FAILED' | 'PENDING'; message?: string; held?: boolean };

export const bindZaloCheckout = (orderCode: string, gatewayOrderId: string) =>
  api.post<{ bound: boolean }>('/payments/zalo-checkout/bind', { orderCode, gatewayOrderId }).then((r) => r.data);

/** Báo máy chủ đã đóng Checkout SDK; máy chủ hỏi Zalo kết quả thật (không tin con số của máy khách) rồi ghi nhận thành công/thất bại. */
export const syncZaloCheckout = (orderCode: string, gatewayOrderId: string) =>
  api.post<ZaloCheckoutResult>('/payments/zalo-checkout/sync', { orderCode, gatewayOrderId }).then((r) => r.data);
