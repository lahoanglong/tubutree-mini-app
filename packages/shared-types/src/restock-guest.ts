/** Bản câu đồng ý ở biểu mẫu để lại số khi hết hàng. Đổi câu (`restock.guest.consent`) thì đổi bản này; máy chủ lưu bản khách đã thấy. */
export const RESTOCK_GUEST_CONSENT_VERSION = 'restock-guest-2026-12-23';

/** Số đã lưu tự xoá sau chừng này ngày kể từ lần gửi đầu. */
export const RESTOCK_GUEST_KEEP_DAYS = 90;

/** Phản hồi khi để lại số: luôn như nhau, không cho biết số đã có trong danh sách hay chưa. */
export interface RestockGuestResult {
  ok: true;
}

/** Một người chờ trong danh sách của kho: số đã che. `id` là mã dòng, dùng để xem số và đánh dấu đã báo. */
export interface RestockGuestWaiter {
  id: string;
  phoneMasked: string;
  createdAt: string;
}

/** Số đầy đủ của một dòng, chỉ trả khi nhân viên bấm "Xem số" (mỗi lần bấm ghi một dòng nhật ký). */
export interface RestockGuestPhone {
  phone: string;
}

/** `me`: người bấm là người đã đánh dấu. `other`: đồng nghiệp đánh dấu trước nên người bấm không hoàn tác được. */
export interface RestockGuestContactResult {
  contactedBy: 'me' | 'other';
}

/** Một biến thể đang có hàng mà còn khách để lại số chưa được báo. */
export interface RestockGuestReadyRow {
  variationId: string;
  productName: string;
  variationName: string;
  sku: string;
  count: number;
}

export interface RestockGuestReady {
  rows: RestockGuestReadyRow[];
}

export interface RestockGuestWaitersPage {
  variationId: string;
  total: number;
  items: RestockGuestWaiter[];
  nextCursor: string | null;
}
