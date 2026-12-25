import type { PurchaseFunnelStep } from './analytics';

/**
 * Báo cáo tuần của admin (`GET /admin/growth/weekly`, trang `/admin/bao-cao-tuan`): tuần đã đóng gần nhất (thứ Hai tới Chủ nhật, giờ Việt Nam)
 * so với tuần liền trước. Chỉ có kiểu (gói này nằm trọn trong chunk khởi động của web), chỉ số đếm, không định danh khách.
 */
export type WeeklyGrowthMetricKey = 'sessions' | 'product_viewed' | 'add_or_buy' | 'checkout_started' | 'orders' | 'repeat_orders';

export interface WeeklyGrowthRange {
  /** 'YYYY-MM-DD' giờ VN, thứ Hai. */
  from: string;
  /** 'YYYY-MM-DD' giờ VN, Chủ nhật (tính cả ngày này). */
  to: string;
}

export interface WeeklyGrowthMetric {
  key: WeeklyGrowthMetricKey;
  current: number;
  previous: number;
  /** Tăng/giảm so với tuần trước; null khi chưa đủ phiên, tuần trước bằng 0, hoặc (hai số đơn) tuần báo cáo còn đơn chưa thu tiền. */
  changePct: number | null;
}

export interface WeeklyGrowthSource {
  /** Mã nguồn, cùng khoá với phễu theo kênh vào. */
  key: string;
  sessions: number;
  previousSessions: number;
  /** Số phiên có đơn theo phễu theo kênh vào (khác "Đơn" của khối trên, vốn chỉ tính đơn đã thu tiền). */
  orderSessions: number;
  /** null khi nguồn chưa đủ phiên. */
  orderRatePct: number | null;
}

export interface WeeklyGrowthDrop {
  from: 'sessions' | PurchaseFunnelStep;
  to: PurchaseFunnelStep;
  entered: number;
  lost: number;
  lostPct: number;
}

export interface WeeklyGrowthDTO {
  generatedAt: string;
  week: WeeklyGrowthRange;
  previousWeek: WeeklyGrowthRange;
  /** Số phiên tối thiểu để được hiện phần trăm. */
  minSessions: number;
  metrics: WeeklyGrowthMetric[];
  /** Đơn đặt trong tuần đang chạy nhưng chưa thu tiền (vd COD đang giao), chưa nằm trong "Đơn". */
  pendingOrders: number;
  sources: WeeklyGrowthSource[];
  /** Phiên không ghi được nguồn, không xếp hạng cùng các nguồn có tên. */
  unknownSourceSessions: number;
  /** Bước mất tỉ lệ phiên cao nhất; null khi chưa bước nào đủ phiên hoặc không bước nào mất phiên. */
  worstDrop: WeeklyGrowthDrop | null;
  articles: { id: string; title: string; productTaps: number; orders: number }[];
  /** `people`: số người đã tìm cụm đó. */
  zeroResults: { term: string; count: number; people: number }[];
  /** Đơn bị huỷ trong tuần (theo ngày huỷ, không theo ngày đặt), nhiều nhất trước. `key` là mã lý do; 'UNKNOWN' khi lần huỷ không ghi mã. */
  cancelReasons: { key: string; orders: number }[];
}
