const WALLET_TX_LABELS: Record<string, string> = {
  OPENING: 'Số dư đầu kỳ',
  ORDER_PAY: 'Thanh toán đơn',
  ORDER_REFUND: 'Hoàn tiền đơn hàng',
  WASTE_FEE_PAY: 'Trả phí lấy tận nơi',
  WASTE_FEE_REFUND: 'Hoàn phí lấy tận nơi',
  COMMISSION_PAYOUT: 'Hoa hồng CTV về Ví',
  COMMISSION_REVERSAL: 'Thu hồi hoa hồng',
  CASHBACK: 'Hoàn tiền sàn ngoài',
  WITHDRAW: 'Rút về ngân hàng',
  WITHDRAW_REFUND: 'Hoàn lệnh rút bị từ chối',
  PIT_REFUND: 'Hoàn thuế thu nhập cá nhân giữ dư',
  XU_CONVERT: 'Đổi sang xu cũ (nay là Điểm Xanh)',
  MERGE_IN: 'Chuyển từ phiên mua khách',
  MERGE_OUT: 'Chuyển sang tài khoản chính',
  ADJUST: 'Điều chỉnh',
};

/**
 * Dòng ADJUST do quản trị viên tặng thiện chí (API goodwill-credit) ghi reason bắt đầu bằng chữ này. Trùng GOODWILL_GIFT_LABEL
 * của shared-types (spec đối chiếu); viết thẳng ở đây để gói Mini không kéo thêm module.
 */
export const GOODWILL_WALLET_LABEL = 'Quà tặng từ Tubu Tree';

/** Nhãn dòng sao kê Ví theo loại biến động; loại BE mới thêm mà bản app cũ chưa biết vẫn hiện được.
 * ORDER_REFUND gộp mọi nguồn hoàn; chỉ "Hoàn tiền trả hàng đơn …" (trả một phần) chắc chắn là trả hàng. "Hoàn tiền đơn …" API ghi cả cho huỷ đơn, trả hàng toàn phần và đổi nơi nhận về Ví nên không đoán nguồn. */
export function walletTxLabel(type: string, reason?: string | null): string {
  if (type === 'ORDER_REFUND' && reason) {
    if (reason.startsWith('Hoàn tiền trả hàng')) return 'Hoàn tiền trả hàng';
  }
  if (type === 'ADJUST' && reason?.startsWith(GOODWILL_WALLET_LABEL)) return GOODWILL_WALLET_LABEL;
  return WALLET_TX_LABELS[type] ?? 'Biến động ví';
}

/**
 * Ví âm khi hoa hồng đã vào Ví của một đơn sau đó bị trả: tiền đã nhận không còn nguồn nên API trừ thẳng Ví (số dư có thể âm).
 * Hoa hồng mới về Ví cộng vào số âm cho tới khi về 0; trong lúc âm, Ví không trả đơn được. null khi Ví không âm.
 */
export function walletNegativeNote(balance: number): string | null {
  if (!(balance < 0)) return null;
  return 'Ví đang âm vì hoa hồng của đơn trả hàng đã được thu hồi. Hoa hồng mới về Ví sẽ bù vào số âm này. Trong lúc đó chưa dùng Ví để trả đơn được.';
}

/**
 * Lý do nút trả đơn bằng Ví bị khoá khi Ví đang âm; `owed` là số âm đã định dạng tiền (vd "50.000đ").
 * Từng chữ bằng câu máy chủ từ chối lúc đặt (`walletNegativeMessage` của API), để khách thấy một câu dù chặn ở màn hay ở máy chủ.
 */
export function walletNegativeCheckoutReason(owed: string): string {
  return `Số dư Ví Tubu đang âm ${owed} do thu hồi hoa hồng đơn trả hàng. Hãy chọn cách thanh toán khác, hoa hồng mới sẽ bù vào số âm.`;
}

/** dd/MM HH:mm theo giờ Việt Nam (UTC+7 quanh năm), khác năm với `now` thì dd/MM/yyyy HH:mm. Không dùng toLocale* vì ICU mới đổi định dạng ngày "vi-VN". */
export function formatWalletTxTime(iso: string, now: number = Date.now()): string {
  const vn = (ms: number) => new Date(ms + 7 * 3_600_000);
  const d = vn(new Date(iso).getTime());
  const p = (n: number) => String(n).padStart(2, '0');
  const year = d.getUTCFullYear() === vn(now).getUTCFullYear() ? '' : `/${d.getUTCFullYear()}`;
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}${year} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
