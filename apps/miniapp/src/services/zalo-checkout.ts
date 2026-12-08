import { CheckoutSDK, events, EventName } from 'zmp-sdk/apis';
import { bindZaloCheckout, createZaloCheckoutSession, syncZaloCheckout, type ZaloCheckoutResult } from './payment-api';

/** Zalo chưa kịp báo kết quả cuối (giao dịch đang xử lý): hỏi lại vài lần ngắn trước khi nhường cho nút "Kiểm tra lại". */
const SYNC_TRIES = 3;
const SYNC_GAP_MS = 3000;
/** checkTransaction.resultCode: -2 = khách thoát SDK mà chưa chọn cách thanh toán. Chỉ dùng khi máy chủ cũng chưa thấy giao dịch. */
const USER_EXITED = -2;
/** Sau khi SDK đóng mà không có sự kiện nào (một số bản Zalo không phát PaymentDone khi quay lại): chờ tối đa chừng này rồi tự hỏi kết quả. */
const CLOSE_FALLBACK_MS = 120000;
/** createOrder không bao giờ trả (SDK treo): thôi chờ để màn thanh toán báo lỗi và cho thử lại, thay vì kẹt ở "Đang mở…". */
const CREATE_TIMEOUT_MS = 60000;
/** Gắn mã đơn Zalo lên máy chủ: thử tối đa chừng này lần, cách nhau BIND_GAP_MS (mất mạng thoáng qua không làm mất dấu giao dịch). */
const BIND_TRIES = 3;
const BIND_GAP_MS = 1500;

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

/** Chạy nền, không bao giờ ném lỗi và không chặn SDK: đồng bộ sau khi SDK đóng cũng tự gắn mã đơn nên đây chỉ là lớp bảo hiểm khi app bị tắt giữa chừng. */
async function bindWithRetry(orderCode: string, gatewayOrderId: string): Promise<void> {
  for (let i = 0; i < BIND_TRIES; i++) {
    try {
      await bindZaloCheckout(orderCode, gatewayOrderId);
      return;
    } catch {
      if (i < BIND_TRIES - 1) await sleep(BIND_GAP_MS);
    }
  }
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
    let createTimer: ReturnType<typeof setTimeout> | undefined;
    const created = await Promise.race([
      CheckoutSDK.createOrder({
        amount: session.amount,
        desc: session.desc,
        item: session.item,
        extradata: session.extradata,
        mac: session.mac,
      }),
      new Promise<never>((_, reject) => {
        createTimer = setTimeout(() => reject(new Error('Zalo chưa mở được màn thanh toán, bạn thử lại nhé.')), CREATE_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(createTimer));
    onGatewayOrder(created.orderId);
    // Gắn mã đơn Zalo lên lần thử ngay (có thử lại): nếu Mini App bị đóng giữa chừng, máy chủ vẫn đối soát được.
    void bindWithRetry(orderCode, created.orderId);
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
