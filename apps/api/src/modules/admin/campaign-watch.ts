import type { PrismaService } from '../../prisma/prisma.service';
import { startOfVnDay } from '../../common/vn-time';
import { NOT_PILOT_CLEANED_SQL } from './admin-revenue';
import { COMMAND_CENTER_LOW_STOCK_MAX, LOW_STOCK_SQL } from './command-center';
import { loadCampaignOps, type CampaignOpsHour } from './campaign-ops';
import { serverErrorWindow, type ServerErrorSnapshot, type ServerErrorWindow } from '../ops/server-error-window';

/** Cờ bật trang "Theo dõi 12.12" của quản trị (chỉ đọc, mặc định tắt). */
export const CAMPAIGN_WATCH_ENABLED_KEY = 'admin.campaign_watch_enabled';
export const CAMPAIGN_WATCH_TOP_PRODUCTS = 10;
export const CAMPAIGN_WATCH_LOW_STOCK_LIST = 10;
export const CAMPAIGN_WATCH_ERROR_ROUTES = 5;
/** Cửa sổ đo "lỗi gần đây" và "thanh toán lỗi gần đây". */
export const CAMPAIGN_WATCH_ERROR_MINUTES = 5;
export const CAMPAIGN_WATCH_PAYMENT_MINUTES = 60;
/** Dưới số lượt này thì tỉ lệ chưa đủ mẫu để kết luận: giao diện chỉ nêu số đếm. */
export const CAMPAIGN_WATCH_MIN_SAMPLE = 10;

export interface PaymentFailureWindow {
  attempts: number;
  failed: number;
  /** 0–100, làm tròn 1 chữ số; null khi chưa có lượt nào. */
  failedPct: number | null;
}

export interface CampaignWatch {
  enabled: true;
  generatedAt: string;
  hourly: CampaignOpsHour[];
  hourlyTotal: { orders: number; amount: number };
  peakHour: number | null;
  /**
   * Đơn dùng cổng thanh toán (ZaloPay, VNPay). `failed` = đơn không thu được tiền: paymentStatus FAILED, hoặc đã bị huỷ khi vẫn UNPAID
   * (cron tự huỷ đơn quá hạn thanh toán, hoặc khách huỷ). Máy chủ không ghi FAILED khi cổng hỏng: đơn kẹt UNPAID rồi bị huỷ, nên chỉ đếm FAILED sẽ luôn ra 0.
   * Đơn còn đang chờ trả (chưa quá hạn) chưa tính là lỗi. Đơn COD, chuyển khoản, Ví, Xu không tính.
   */
  paymentFailure: { lastHour: PaymentFailureWindow; today: PaymentFailureWindow; minSample: number };
  topProducts: { name: string; quantity: number; orders: number }[];
  lowStock: { threshold: number; count: number; outOfStock: number; items: { sku: string; productName: string; variationName: string; stock: number }[] };
  /**
   * Lỗi trình duyệt/Mini báo về (sự kiện `client_error`), KHÔNG phải số lỗi 5xx của máy chủ (cái đó ở `serverErrors`).
   * `routes` chỉ gồm đường dẫn, không có nội dung lỗi.
   */
  clientErrors: { windowMinutes: number; total: number; routes: { route: string; count: number }[] };
  /**
   * Phản hồi 5xx của CHÍNH máy chủ API trong 5 phút gần nhất, theo khuôn route + mã (W238). Đếm trong bộ nhớ tiến trình API (không bảng DB): deploy/khởi động lại
   * thì đếm lại từ 0 (xem `partial`/`since`). Không có URL thật, id, query hay nội dung lỗi.
   */
  serverErrors: ServerErrorSnapshot;
}

export type CampaignWatchResult = { enabled: false } | CampaignWatch;

type Db = Pick<PrismaService, '$queryRaw' | 'bundle' | 'coupon'>;

const pct = (failed: number, attempts: number): number | null => (attempts > 0 ? Math.round((failed / attempts) * 1000) / 10 : null);
const windowOf = (attempts: number, failed: number): PaymentFailureWindow => ({ attempts, failed, failedPct: pct(failed, attempts) });

/**
 * Trang "Theo dõi 12.12" (chỉ đọc, chỉ ADMIN): đơn theo giờ hôm nay, tỉ lệ thanh toán cổng lỗi, món bán nhiều, hàng sắp hết, lỗi báo từ khách 5 phút gần nhất.
 * Chỉ SELECT, không ghi. Phần đơn theo giờ dùng lại `loadCampaignOps`. Cờ tắt thì không chạy truy vấn nào.
 */
export async function loadCampaignWatch(
  db: Db,
  config: { get<T>(key: string, fallback?: T): Promise<T> },
  now: Date = new Date(),
  serverErrors: Pick<ServerErrorWindow, 'snapshot'> & Partial<Pick<ServerErrorWindow, 'snapshotAsync'>> = serverErrorWindow,
): Promise<CampaignWatchResult> {
  if ((await config.get<boolean>(CAMPAIGN_WATCH_ENABLED_KEY, false)) !== true) return { enabled: false };
  const dayStart = startOfVnDay(now);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const hourAgo = new Date(now.getTime() - CAMPAIGN_WATCH_PAYMENT_MINUTES * 60_000);
  const errSince = new Date(now.getTime() - CAMPAIGN_WATCH_ERROR_MINUTES * 60_000);
  const [ops, payRows, topRows, lowCount, lowItems, errTotal, errRoutes] = await Promise.all([
    loadCampaignOps(db, now),
    db.$queryRaw<{ a_hour: number; f_hour: number; a_day: number; f_day: number }[]>`
      SELECT (COUNT(*) FILTER (WHERE o."createdAt" >= ${hourAgo}))::int AS a_hour,
             (COUNT(*) FILTER (WHERE o."createdAt" >= ${hourAgo} AND (o."paymentStatus" = 'FAILED' OR (o.status = 'CANCELLED' AND o."paymentStatus" = 'UNPAID'))))::int AS f_hour,
             COUNT(*)::int AS a_day,
             (COUNT(*) FILTER (WHERE o."paymentStatus" = 'FAILED' OR (o.status = 'CANCELLED' AND o."paymentStatus" = 'UNPAID')))::int AS f_day
        FROM orders o
       WHERE o."createdAt" >= ${dayStart} AND o."createdAt" < ${dayEnd}
         AND o."paymentMethod" IN ('ZALOPAY', 'VNPAY')
         AND (${NOT_PILOT_CLEANED_SQL}) AND o."deletedAt" IS NULL`,
    db.$queryRaw<{ name: string; qty: bigint; n: number }[]>`
      SELECT oi."productName" AS name, SUM(oi.quantity)::bigint AS qty, COUNT(DISTINCT o.id)::int AS n
        FROM order_items oi
        JOIN orders o ON o.id = oi."orderId"
       WHERE o."createdAt" >= ${dayStart} AND o."createdAt" < ${dayEnd}
         AND oi."isGift" = false
         AND o.status NOT IN ('CANCELLED', 'RETURNED')
         AND o."paymentStatus" NOT IN ('REFUNDED', 'FAILED')
         AND (${NOT_PILOT_CLEANED_SQL})
       GROUP BY oi."productName"
       ORDER BY qty DESC, name ASC
       LIMIT ${CAMPAIGN_WATCH_TOP_PRODUCTS}`,
    db.$queryRaw<{ n: number; out: number }[]>`
      SELECT COUNT(*)::int AS n, (COUNT(*) FILTER (WHERE v.stock <= 0))::int AS out
        FROM variations v
        JOIN products p ON p.id = v."productId"
       WHERE ${LOW_STOCK_SQL}`,
    db.$queryRaw<{ sku: string; product_name: string; variation_name: string; stock: number }[]>`
      SELECT v.sku, p.name AS product_name, v.name AS variation_name, v.stock
        FROM variations v
        JOIN products p ON p.id = v."productId"
       WHERE ${LOW_STOCK_SQL}
       ORDER BY v.stock ASC, p.name ASC, v.name ASC, v.id ASC
       LIMIT ${CAMPAIGN_WATCH_LOW_STOCK_LIST}`,
    db.$queryRaw<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM analytics_events WHERE "eventName" = 'client_error' AND "receivedAt" >= ${errSince}`,
    db.$queryRaw<{ route: string | null; n: number }[]>`
      SELECT LEFT(COALESCE(props->>'route', ''), 120) AS route, COUNT(*)::int AS n
        FROM analytics_events
       WHERE "eventName" = 'client_error' AND "receivedAt" >= ${errSince}
       GROUP BY 1
       ORDER BY n DESC, route ASC
       LIMIT ${CAMPAIGN_WATCH_ERROR_ROUTES}`,
  ]);
  const pay = payRows[0];
  return {
    enabled: true,
    generatedAt: now.toISOString(),
    hourly: ops.hourly,
    hourlyTotal: ops.hourlyTotal,
    peakHour: ops.peakHour,
    paymentFailure: {
      lastHour: windowOf(pay?.a_hour ?? 0, pay?.f_hour ?? 0),
      today: windowOf(pay?.a_day ?? 0, pay?.f_day ?? 0),
      minSample: CAMPAIGN_WATCH_MIN_SAMPLE,
    },
    topProducts: topRows.map((r) => ({ name: r.name, quantity: Number(r.qty), orders: r.n })),
    lowStock: {
      threshold: COMMAND_CENTER_LOW_STOCK_MAX,
      count: lowCount[0]?.n ?? 0,
      outOfStock: lowCount[0]?.out ?? 0,
      items: lowItems.map((r) => ({ sku: r.sku, productName: r.product_name, variationName: r.variation_name, stock: r.stock })),
    },
    clientErrors: {
      windowMinutes: CAMPAIGN_WATCH_ERROR_MINUTES,
      total: errTotal[0]?.n ?? 0,
      routes: errRoutes.filter((r) => r.n > 0).map((r) => ({ route: r.route || '(không rõ đường dẫn)', count: r.n })),
    },
    serverErrors: serverErrors.snapshotAsync ? await serverErrors.snapshotAsync(now, CAMPAIGN_WATCH_ERROR_ROUTES) : serverErrors.snapshot(now, CAMPAIGN_WATCH_ERROR_ROUTES),
  };
}
