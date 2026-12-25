/**
 * Danh sách khách tới lúc mua lại để nhân viên gọi tay (`/admin/goi-mua-lai`, `GET /admin/repurchase-calls`). Chỉ có kiểu: gói này nằm trọn trong
 * chunk khởi động của web. Danh sách chỉ mang số đã che; số đầy đủ chỉ có ở `POST /admin/repurchase-calls/:orderId/phone`, mỗi lần xem ghi nhật ký.
 */
export interface RepurchaseCallItem {
  name: string;
  variationName: string | null;
  quantity: number;
}

export interface RepurchaseCallRow {
  orderId: string;
  orderCode: string;
  customerName: string;
  /** Chỉ còn 3 số cuối. */
  phoneMasked: string;
  /** Khách mua không đăng nhập. */
  guest: boolean;
  deliveredAt: string;
  /** Ngày dự kiến dùng hết món tới hạn sớm nhất. */
  runsOutAt: string;
  items: RepurchaseCallItem[];
  /** Lần gần nhất có người xem số để gọi cho đơn này. */
  lastView: { at: string; by: string } | null;
}

export interface RepurchaseCallList {
  rows: RepurchaseCallRow[];
  /** Tổng khách tới hạn, kể cả phần không nằm trong `rows`. */
  total: number;
}

export interface RepurchaseCallPhone {
  phone: string;
}
