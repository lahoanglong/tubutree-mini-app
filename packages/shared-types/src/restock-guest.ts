/** Bản câu đồng ý ở biểu mẫu để lại số khi hết hàng. Đổi câu (`restock.guest.consent`) thì đổi bản này; máy chủ lưu bản khách đã thấy. */
export const RESTOCK_GUEST_CONSENT_VERSION = 'restock-guest-2026-12-23';

/** Số đã lưu tự xoá sau chừng này ngày kể từ lần gửi đầu. */
export const RESTOCK_GUEST_KEEP_DAYS = 90;

/** Phản hồi khi để lại số: luôn như nhau, không cho biết số đã có trong danh sách hay chưa. */
export interface RestockGuestResult {
  ok: true;
}

/** Một người chờ trong danh sách của kho: số đã che, không có mã khách. */
export interface RestockGuestWaiter {
  phoneMasked: string;
  createdAt: string;
}

export interface RestockGuestWaitersPage {
  variationId: string;
  total: number;
  items: RestockGuestWaiter[];
  nextCursor: string | null;
}
