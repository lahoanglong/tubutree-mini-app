import { CheckoutSDK, events, EventName } from 'zmp-sdk/apis';
import { bindZaloCheckout, createZaloCheckoutSession, syncZaloCheckout, type ZaloCheckoutResult } from './payment-api';

/** Zalo chưa kịp báo kết quả cuối (giao dịch đang xử lý): hỏi lại vài lần ngắn trước khi nhường cho nút "Kiểm tra lại". */
const SYNC_TRIES = 3;
const SYNC_GAP_MS = 3000;
/** checkTransaction.resultCode: -2 = khách thoát SDK mà chưa chọn cách thanh toán. Chỉ dùng khi máy chủ cũng chưa thấy giao dịch. */
const USER_EXITED = -2;
/** Sau khi SDK đóng mà không có sự kiện nào (một số bản Zalo không phát PaymentDone khi quay lại): chờ tối đa chừng này rồi tự hỏi kết quả. */
const CLOSE_FALLBACK_MS = 120000;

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
  // Khách quay lại Mini App từ màn Zalo/ngân hàng có thể chỉ phát OpenApp, nên nghe cả hai; thêm hẹn giờ để không treo.
  events.on(EventName.PaymentDone, finished);
  events.on(EventName.OpenApp, finished);
  const fallback = setTimeout(finished, CLOSE_FALLBACK_MS);
  try {
    const created = await CheckoutSDK.createOrder({
      amount: session.amount,
      desc: session.desc,
      item: session.item,
      extradata: session.extradata,
      mac: session.mac,
    });
    onGatewayOrder(created.orderId);
    // Gắn mã đơn Zalo lên lần thử ngay: nếu Mini App bị đóng giữa chừng, máy chủ vẫn đối soát được.
    await bindZaloCheckout(orderCode, created.orderId).catch(() => undefined);
    await closed;
    // Luôn hỏi máy chủ, kể cả khi SDK báo -2 (thoát): người trả xong rồi quay lại có thể bị báo -2 sai.
    const tx = await CheckoutSDK.checkTransaction({ data: { orderId: created.orderId } }).catch(() => null);
    const settled = await syncUntilSettled(orderCode, created.orderId);
    if (settled.status === 'PENDING' && !settled.held && tx?.resultCode === USER_EXITED) return { status: 'FAILED', message: ZALO_NOT_CHOSEN };
    return settled;
  } finally {
    clearTimeout(fallback);
    events.off(EventName.PaymentDone, finished);
    events.off(EventName.OpenApp, finished);
  }
}
