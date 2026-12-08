import { apiDownload, apiFetch } from './client-api';
import { vnTodayKey } from './admin-reports';

export interface RevenueTotals {
  orders: number;
  cancelled: number;
  paidOrders: number;
  gross: number;
  partialRefund: number;
  revenue: number;
  gmv: number;
}

export interface RevenueReport {
  range: { from: string; to: string; days: number };
  basis: string;
  totals: RevenueTotals & { newUsers: number };
  byDay: (RevenueTotals & { day: string; channel: string; label: string })[];
  byChannel: (RevenueTotals & { key: string; label: string })[];
  byPlatform: (RevenueTotals & { key: string; label: string })[];
}

export interface ReportRange {
  from: string;
  to: string;
}

const rangeQuery = (r: ReportRange) => `from=${encodeURIComponent(r.from)}&to=${encodeURIComponent(r.to)}`;

export const getRevenueReport = (r: ReportRange) => apiFetch<RevenueReport>(`/admin/reports/revenue?${rangeQuery(r)}`);

/** CSV theo dòng hàng của mọi đơn đặt trong khoảng ngày (giờ VN, cả hai đầu). */
export const downloadOrderItemsCsv = (r: ReportRange) =>
  apiDownload(`/admin/reports/order-items/export?${rangeQuery(r)}`, `dong-hang-${r.from}-${r.to}.csv`);

export interface SourceTotals {
  newUsers: number;
  firstOrderUsers: number;
  secondOrderUsers: number;
  revenue: number;
}

export interface SourceReport {
  range: { from: string; to: string; days: number };
  windowDays: number;
  rows: (SourceTotals & { week: string; source: string; label: string; firstWindowClosed: boolean; secondWindowClosed: boolean })[];
  bySource: (SourceTotals & { source: string; label: string })[];
  totals: SourceTotals;
}

export type SourceReportBy = 'source' | 'campaign';

export const getSourceReport = (r: ReportRange, by: SourceReportBy = 'source') =>
  apiFetch<SourceReport>(`/admin/reports/sources?${rangeQuery(r)}${by === 'campaign' ? '&by=campaign' : ''}`);

/** Một tuần giao (thứ Hai đầu tuần, giờ VN) của phễu đánh giá. Tỉ lệ null khi chưa có mẫu số. */
export interface ReviewFunnelStep {
  delivered: number;
  eligible: number;
  invited: number;
  reviewed: number;
  withMedia: number;
  invitedPct: number | null;
  reviewedPct: number | null;
  mediaPct: number | null;
}
export interface ReviewFunnelProduct {
  productId: string;
  name: string;
  lines: number;
  reviewed: number;
  missing: number;
  reviewedPct: number | null;
}
/** Cờ `admin.review_funnel_enabled` tắt (hay API cũ) thì `{ enabled: false }`: thẻ không hiện. */
export type ReviewFunnelReport =
  | { enabled: false }
  | { enabled: true; windowWeeks: number; weeks: (ReviewFunnelStep & { week: string })[]; total: ReviewFunnelStep; products: ReviewFunnelProduct[] };
export const getReviewFunnel = (weeks = 8) => apiFetch<ReviewFunnelReport>(`/admin/reports/review-funnel?weeks=${weeks}`);

export interface CampaignWatchWindow {
  attempts: number;
  failed: number;
  failedPct: number | null;
}
export type CampaignWatchReport =
  | { enabled: false }
  | {
      enabled: true;
      generatedAt: string;
      hourly: { hour: number; orders: number; amount: number }[];
      hourlyTotal: { orders: number; amount: number };
      peakHour: number | null;
      paymentFailure: { lastHour: CampaignWatchWindow; today: CampaignWatchWindow; minSample: number };
      topProducts: { name: string; quantity: number; orders: number }[];
      lowStock: { threshold: number; count: number; outOfStock: number; items: { sku: string; productName: string; variationName: string; stock: number }[] };
      clientErrors: { windowMinutes: number; total: number; routes: { route: string; count: number }[] };
      /** Phản hồi 5xx của máy chủ API (W238), đếm trong bộ nhớ tiến trình; API cũ không có trường này. */
      serverErrors?: {
        windowMinutes: number;
        since: string;
        partial: boolean;
        total: number;
        byStatus: { status: number; count: number }[];
        routes: { route: string; count: number; statuses: { status: number; count: number }[] }[];
      };
    };
/** Trang "Theo dõi 12.12" (chỉ ADMIN, chỉ đọc). Cờ `admin.campaign_watch_enabled` tắt (hay API cũ) thì `{ enabled: false }`. */
export const getCampaignWatch = () => apiFetch<CampaignWatchReport>('/admin/dashboard/campaign-watch');

export type PayoutExportStatus = 'REQUESTED' | 'APPROVED' | 'PAID' | 'REJECTED';
export type RefundExportStatus = 'OPEN' | 'UNVERIFIED' | 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'DISMISSED';

const withStatus = (r: ReportRange, status?: string) => `${rangeQuery(r)}${status ? `&status=${encodeURIComponent(status)}` : ''}`;

/** Khấu trừ TNCN của CTV theo người nhận, lệnh đã chi trong khoảng ngày chi. */
export const downloadPitCsv = (r: ReportRange) =>
  apiDownload(`/admin/reports/exports/tax?${rangeQuery(r)}`, `thue-tncn-ctv-${r.from}-${r.to}.csv`);

/** Lệnh rút tiền theo ngày yêu cầu. */
export const downloadPayoutsCsv = (r: ReportRange, status?: PayoutExportStatus) =>
  apiDownload(`/admin/reports/exports/payouts?${withStatus(r, status)}`, `lenh-rut-tien-${r.from}-${r.to}.csv`);

/** Chiết khấu thanh toán đã xoá nợ đại lý (Nợ TK 635 / Có TK 131) theo ngày ghi sổ. */
export const downloadPaymentDiscountsCsv = (r: ReportRange) =>
  apiDownload(`/admin/reports/exports/payment-discounts?${rangeQuery(r)}`, `chiet-khau-thanh-toan-${r.from}-${r.to}.csv`);

/**
 * Hoa hồng CTV theo link: mỗi link một dòng (lượt bấm, đơn, doanh số, hoa hồng theo trạng thái) và dòng "Không qua link" của từng người. Số lũy kế
 * tới lúc tải, không theo khoảng ngày. Tên file theo ngày tải (giờ VN) như máy chủ đặt.
 */
export const downloadCtvLinksCsv = () => apiDownload('/admin/reports/exports/ctv-links', `hoa-hong-ctv-theo-link-${vnTodayKey()}.csv`);

/** Khoản hoàn tiền khách theo ngày tạo khoản hoàn. */
export const downloadRefundsCsv = (r: ReportRange, status?: RefundExportStatus) =>
  apiDownload(`/admin/reports/exports/refunds?${withStatus(r, status)}`, `hoan-tien-khach-${r.from}-${r.to}.csv`);

/**
 * Đối soát doanh thu và hoàn tiền theo đơn (ngày đặt, giờ VN): tiền hàng, ba khoản giảm, phí giao, khách trả, đã hoàn, hoàn đang chờ, hoàn trả hàng
 * chưa xác minh (chờ Kế toán đối soát), doanh thu ghi nhận (đơn thử Giờ G đã dọn ghi 0). Chỉ ADMIN và nhân viên Kế toán tải được.
 */
export const downloadAccountingCsv = (r: ReportRange) =>
  apiDownload(`/admin/reports/accounting-export?${rangeQuery(r)}`, `doi-soat-ke-toan-${r.from}-${r.to}.csv`);

/** `GET /admin/reports/vertical-funnel` (apps/api: foldVerticalFunnel). Chỉ số đếm và tiền, không dữ liệu cá nhân. */
export type VerticalId = 'household' | 'food' | 'flower' | 'mixed';
export interface VerticalFunnelRow {
  vertical: VerticalId;
  placed: number;
  confirmed: number;
  delivered: number;
  cancelledOrReturned: number;
  gmv: number;
  confirmRatePct: number | null;
  deliverRatePct: number | null;
}
export interface VerticalFunnelReport {
  range: { from: string; to: string; days: number };
  verticals: VerticalFunnelRow[];
}
export const getVerticalFunnel = (r: ReportRange) => apiFetch<VerticalFunnelReport>(`/admin/reports/vertical-funnel?${rangeQuery(r)}`);
