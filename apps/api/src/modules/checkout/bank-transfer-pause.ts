/**
 * Tạm dừng nhận chuyển khoản ở mọi đường tạo đơn và màn mã QR, ví dụ khi tài khoản nhận tiền chưa được xác nhận. Mặc định tắt.
 * Phí lấy rác tại nhà không theo khoá này: nó có cờ riêng `waste.home_pickup_bank_transfer_enabled`.
 */
export const BANK_TRANSFER_PAUSED_KEY = 'checkout.bank_transfer_paused';

export const BANK_TRANSFER_PAUSED_MESSAGE = 'Tubu đang tạm dừng nhận chuyển khoản. Bạn chọn cách trả tiền khác nhé.';
export const BANK_TRANSFER_PAUSED_QR_MESSAGE =
  'Tubu đang tạm dừng nhận chuyển khoản. Bạn đừng chuyển tiền cho đơn này, nhắn Tubu để được hỗ trợ nhé.';
export const BANK_TRANSFER_PAUSED_DEALER_MESSAGE =
  'Tubu đang tạm dừng nhận chuyển khoản. Bạn chọn ghi công nợ hoặc nhắn Tubu để được hỗ trợ nhé.';

export async function bankTransferPaused(config: { get<T>(key: string, fallback?: T): Promise<T> } | undefined): Promise<boolean> {
  return config !== undefined && (await config.get<unknown>(BANK_TRANSFER_PAUSED_KEY, false)) === true;
}
