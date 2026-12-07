import { api } from './api';
import { syncServerClock } from '../utils/server-clock';

export interface BankQr {
  orderCode: string;
  /** Số cần chuyển nốt: tổng đơn trừ phần Tubu đã nhận. */
  amount: number;
  /** Số Tubu đã nhận khi khách chuyển thiếu; thiếu hoặc 0 = chưa nhận đồng nào (API bản cũ không trả). */
  paidSoFar?: number;
  paymentStatus: 'UNPAID' | 'PAID' | 'REFUNDED' | 'FAILED';
  /** Hạn chuyển khoản (ISO); quá hạn đơn tự huỷ. Null khi đơn không còn chờ tiền hoặc API bản cũ. */
  paymentDeadline?: string | null;
  /** Giờ máy chủ lúc trả lời; thiếu = API cũ, app dùng đồng hồ điện thoại. */
  serverNow?: string;
  bank: { bin: string; name: string; accountNo: string; accountName: string };
  memo: string;
  qrString: string;
  qrImageUrl: string;
  /** Đơn đổi được sang trả tiền khi nhận (nút phụ dưới mã QR). API cũ không trả. */
  codSwitchable?: boolean;
  /** Hiện thẻ kết bạn Zalo Tubu Tree dưới "Để sau" (máy chủ đã xét cổng MSS, đồng ý ở đơn, tin bạn bè). API cũ không trả: ẩn. */
  zaloFriendCard?: boolean;
}

export const getBankQr = (code: string) =>
  api.get<BankQr>(`/payments/bank-qr/${code}`).then((r) => {
    syncServerClock(r.data.serverNow);
    return r.data;
  });

/** Máy chủ đã có Private Key Checkout SDK của Zalo chưa; chưa có thì màn thanh toán không hiện "Thanh toán qua Zalo". */
export const getZaloCheckoutConfig = () => api.get<{ enabled: boolean }>('/payments/zalo-checkout/config').then((r) => r.data);

/** Tham số cho CheckoutSDK.createOrder do máy chủ chọn và ký (số tiền không lấy từ máy khách). */
export interface ZaloCheckoutSession {
  amount: number;
  desc: string;
  item: Array<Record<string, unknown>>;
  extradata: string;
  mac: string;
}
export const createZaloCheckoutSession = (orderCode: string) =>
  api.post<ZaloCheckoutSession>('/payments/zalo-checkout/session', { orderCode }).then((r) => r.data);

export type ZaloCheckoutResult = { status: 'PAID' | 'FAILED' | 'PENDING'; message?: string; held?: boolean };
/** Báo máy chủ đã đóng Checkout SDK; máy chủ hỏi Zalo kết quả thật (không tin con số của máy khách) rồi ghi nhận thành công/thất bại. */
export const bindZaloCheckout = (orderCode: string, gatewayOrderId: string) =>
  api.post<{ bound: boolean }>('/payments/zalo-checkout/bind', { orderCode, gatewayOrderId }).then((r) => r.data);

export const syncZaloCheckout = (orderCode: string, gatewayOrderId: string) =>
  api.post<ZaloCheckoutResult>('/payments/zalo-checkout/sync', { orderCode, gatewayOrderId }).then((r) => r.data);
