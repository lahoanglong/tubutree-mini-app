import { CheckoutSDK, events, EventName } from 'zmp-sdk/apis';
import { bindZaloCheckout, createZaloCheckoutSession, syncZaloCheckout, type ZaloCheckoutResult } from './payment-api';

/** Zalo chưa kịp báo kết quả cuối: hỏi lại vài lần ngắn trước khi nhường cho nút "Kiểm tra lại". */
const SYNC_TRIES = 3;
const SYNC_GAP_MS = 3000;
/** checkTransaction.resultCode: -2 = khách thoát SDK mà chưa chọn cách trả tiền. Chỉ dùng khi máy chủ cũng chưa thấy giao dịch. */
const USER_EXITED = -2;
/** Một số bản Zalo không phát PaymentDone khi quay lại: chờ tối đa chừng này rồi tự hỏi kết quả. */
const CLOSE_FALLBACK_MS = 120_000;
/** SDK treo (createOrder hoặc checkTransaction không bao giờ trả): thôi chờ để màn báo lỗi và cho mở lại. */
const CREATE_TIMEOUT_MS = 60_000;
const CHECK_TIMEOUT_MS = 8000;
const BIND_TRIES = 3;
const BIND_GAP_MS = 1500;

export const ZALO_OPEN_FAILED = 'Zalo chưa mở được màn xác nhận, bạn thử lại nhé.';

/** EXITED = khách đóng SDK mà chưa chọn cách trả tiền: đơn vẫn chờ, mở lại được. */
export type ZaloCheckoutOutcome = ZaloCheckoutResult | { status: 'EXITED'; message?: string; held?: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Hỏi máy chủ kết quả thật của một lần mở Checkout SDK. Máy chủ hỏi Zalo rồi ghi nhận, nên Mini App không tự kết luận "đã đặt" từ dữ liệu của máy khách.
 * Lỗi mạng giữa các lần hỏi được bỏ qua; chỉ ném khi không lần nào hỏi được.
 */
export async function syncUntilSettled(orderCode: string, gatewayOrderId: string): Promise<ZaloCheckoutResult> {
  let last: ZaloCheckoutResult | null = null;
  let error: unknown;
  for (let i = 0; i < SYNC_TRIES; i++) {
    try {
      last = await syncZaloCheckout(orderCode, gatewayOrderId);
      if (last.status !== 'PENDING') return last;
    } catch (e) {
      error = e;
    }
    if (i < SYNC_TRIES - 1) await sleep(SYNC_GAP_MS);
  }
  if (!last) throw error;
  return last;
}

/** Chạy nền, không ném lỗi và không chặn SDK: webhook của Zalo và bước đồng bộ cũng khớp được đơn, đây là lớp bảo hiểm khi app bị tắt giữa chừng. */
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
 * Xác nhận đơn bằng Checkout SDK của Zalo: máy chủ ký tham số createOrder, SDK mở màn chọn cách trả tiền, khi SDK đóng thì kiểm tra giao dịch và hỏi máy
 * chủ kết quả. `onGatewayOrder` báo mã đơn bên Zalo ngay khi có, để nút "Kiểm tra lại" dùng được khi SDK đóng mà không phát sự kiện.
 */
export async function payWithZaloCheckout(orderCode: string, onGatewayOrder: (gatewayOrderId: string) => void): Promise<ZaloCheckoutOutcome> {
  const session = await createZaloCheckoutSession(orderCode);
  let finished!: () => void;
  const closed = new Promise<void>((resolve) => {
    finished = resolve;
  });
  // Quay lại từ màn Zalo có thể chỉ phát OpenApp, nên nghe cả hai; thêm hẹn giờ để không treo.
  events.on(EventName.PaymentDone, finished);
  events.on(EventName.OpenApp, finished);
  let fallback: ReturnType<typeof setTimeout> | undefined;
  try {
    const created = await withTimeout(
      CheckoutSDK.createOrder({
        amount: session.amount,
        desc: session.desc,
        item: session.item,
        extradata: session.extradata,
        ...(session.method ? { method: session.method } : {}),
        mac: session.mac,
      }),
      CREATE_TIMEOUT_MS,
      ZALO_OPEN_FAILED,
    );
    onGatewayOrder(created.orderId);
    void bindWithRetry(orderCode, created.orderId);
    fallback = setTimeout(finished, CLOSE_FALLBACK_MS);
    await closed;
    // Luôn hỏi máy chủ, kể cả khi SDK báo -2: người đã xác nhận rồi quay lại có thể bị báo -2 sai.
    const tx = await withTimeout(CheckoutSDK.checkTransaction({ data: { orderId: created.orderId } }), CHECK_TIMEOUT_MS, 'checkTransaction').catch(() => null);
    const settled = await syncUntilSettled(orderCode, created.orderId);
    if (settled.status === 'PENDING' && !settled.held && tx?.resultCode === USER_EXITED) return { status: 'EXITED' };
    return settled;
  } finally {
    clearTimeout(fallback);
    events.off(EventName.PaymentDone, finished);
    events.off(EventName.OpenApp, finished);
  }
}
