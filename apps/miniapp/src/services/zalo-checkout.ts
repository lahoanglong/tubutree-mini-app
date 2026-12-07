import { CheckoutSDK, events, EventName } from 'zmp-sdk/apis';
import { createZaloCheckoutSession, syncZaloCheckout, type ZaloCheckoutResult } from './payment-api';

/** Zalo chưa kịp báo kết quả cuối (giao dịch đang xử lý): hỏi lại vài lần ngắn trước khi nhường cho nút "Kiểm tra lại". */
const SYNC_TRIES = 3;
const SYNC_GAP_MS = 3000;
/** checkTransaction.resultCode: -2 = khách thoát SDK mà chưa chọn cách thanh toán (Zalo không có giao dịch nào để ghi). */
const USER_EXITED = -2;

export const ZALO_NOT_CHOSEN = 'Bạn chưa chọn cách thanh toán. Đơn vẫn được giữ, bạn thanh toán lại khi sẵn sàng nhé.';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Hỏi máy chủ kết quả thật của một lần thanh toán Checkout SDK. Máy chủ hỏi Zalo (get-status) và ghi nhận cả thành công lẫn thất bại,
 * nên màn này không bao giờ tự kết luận "đã trả" từ dữ liệu của máy khách. Đang xử lý thì hỏi lại vài lần.
 */
export async function syncUntilSettled(orderCode: string, gatewayOrderId: string): Promise<ZaloCheckoutResult> {
  let last: ZaloCheckoutResult = { status: 'PENDING' };
  for (let i = 0; i < SYNC_TRIES; i++) {
    last = await syncZaloCheckout(orderCode, gatewayOrderId);
    if (last.status !== 'PENDING') return last;
    if (i < SYNC_TRIES - 1) await sleep(SYNC_GAP_MS);
  }
  return last;
}

/**
 * Thanh toán đơn bằng Checkout SDK của Zalo: máy chủ ký tham số createOrder, SDK mở màn chọn cách thanh toán, khi SDK đóng (sự kiện PaymentDone)
 * thì kiểm tra giao dịch và đồng bộ kết quả với máy chủ. `onGatewayOrder` báo mã đơn bên Zalo ngay khi có, để nút "Kiểm tra lại" dùng được
 * khi SDK đóng mà không phát sự kiện.
 */
export async function payWithZaloCheckout(orderCode: string, onGatewayOrder: (gatewayOrderId: string) => void): Promise<ZaloCheckoutResult> {
  const session = await createZaloCheckoutSession(orderCode);
  let finished!: () => void;
  const closed = new Promise<void>((resolve) => {
    finished = resolve;
  });
  events.on(EventName.PaymentDone, finished);
  try {
    const created = await CheckoutSDK.createOrder({
      amount: session.amount,
      desc: session.desc,
      item: session.item,
      extradata: session.extradata,
      mac: session.mac,
    });
    onGatewayOrder(created.orderId);
    await closed;
    const tx = await CheckoutSDK.checkTransaction({ data: { orderId: created.orderId } }).catch(() => null);
    if (tx?.resultCode === USER_EXITED) return { status: 'FAILED', message: ZALO_NOT_CHOSEN };
    return await syncUntilSettled(orderCode, created.orderId);
  } finally {
    events.off(EventName.PaymentDone, finished);
  }
}
