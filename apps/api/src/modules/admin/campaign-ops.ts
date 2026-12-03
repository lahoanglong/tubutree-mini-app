import type { PrismaService } from '../../prisma/prisma.service';
import { startOfVnDay } from '../../common/vn-time';
import { NOT_PILOT_CLEANED_SQL } from './admin-revenue';
import { COMMAND_CENTER_LOW_STOCK_MAX } from './command-center';

/** Mã giảm giá dùng từ mức này của số lượt tối đa trở lên thì cảnh báo "sắp hết lượt". */
export const CAMPAIGN_OPS_COUPON_WARN_PCT = 80;
/** Từ mức này trở lên là "gần hết" (đỏ). */
export const CAMPAIGN_OPS_COUPON_CRITICAL_PCT = 95;
/** Số combo, số mã liệt kê tối đa trên thẻ: phần còn lại chỉ đếm. */
export const CAMPAIGN_OPS_LIST_MAX = 10;
/** Đơn đã xác nhận mà kho chưa đóng gói quá từng này phút thì vào danh sách "chờ xử lý quá hạn". */
export const CAMPAIGN_OPS_STUCK_MINUTES = 120;
/** Chỉ xét đơn trong từng này ngày gần nhất: đơn tồn từ lâu là chuyện dọn sổ, không phải việc của ngày chạy chiến dịch. */
const STUCK_WINDOW_DAYS = 7;
const VN_OFFSET_HOURS = 7;

export interface CampaignOpsHour {
  /** 0..23 theo giờ Việt Nam. */
  hour: number;
  orders: number;
  amount: number;
}

export interface CampaignOpsComboItem {
  sku: string;
  productName: string;
  variationName: string | null;
  stock: number;
}

export interface CampaignOpsCombo {
  id: string;
  title: string;
  isActive: boolean;
  endAt: string;
  /** Số bộ bán được nhiều nhất theo món ít tồn nhất (tồn ÷ số đơn vị mỗi bộ); null khi combo không có món kho Tubu để đếm. */
  sellable: number | null;
  /** Món kho Tubu có tồn ≤ ngưỡng, tồn thấp nhất trước. */
  lowItems: CampaignOpsComboItem[];
}

export interface CampaignOpsCoupon {
  code: string;
  used: number;
  limit: number;
  remaining: number;
  pctUsed: number;
  endAt: string;
  level: 'warn' | 'critical' | 'out';
}

export interface CampaignOpsStuckOrder {
  code: string;
  total: number;
  paymentMethod: string;
  /** Số phút kể từ lúc đặt, hoặc lúc thanh toán nếu muộn hơn (đơn chuyển khoản được xác nhận sau khi tiền về). */
  ageMinutes: number;
}

export interface CampaignOps {
  generatedAt: string;
  /** Đơn hôm nay (giờ VN) theo giờ đặt, bỏ đơn thử Giờ G, đơn huỷ/hoàn/lỗi thanh toán. Đủ 24 dòng. */
  hourly: CampaignOpsHour[];
  hourlyTotal: { orders: number; amount: number };
  peakHour: number | null;
  combos: { total: number; items: CampaignOpsCombo[] };
  coupons: { monitored: number; warnings: CampaignOpsCoupon[] };
  /** Đơn CONFIRMED của kho Tubu chưa được đóng gói sau `thresholdMinutes`; `total` đếm đủ, `items` chỉ các đơn cũ nhất. */
  stuckOrders: { thresholdMinutes: number; total: number; items: CampaignOpsStuckOrder[] };
  lowStockThreshold: number;
}

type Db = Pick<PrismaService, '$queryRaw' | 'bundle' | 'coupon'>;

/** Mức cảnh báo của một mã theo số lượt đã dùng; null khi chưa tới ngưỡng cảnh báo. */
export function couponLevel(used: number, limit: number): CampaignOpsCoupon['level'] | null {
  if (limit <= 0) return null;
  if (used >= limit) return 'out';
  const pct = (used / limit) * 100;
  if (pct >= CAMPAIGN_OPS_COUPON_CRITICAL_PCT) return 'critical';
  if (pct >= CAMPAIGN_OPS_COUPON_WARN_PCT) return 'warn';
  return null;
}

/**
 * Thẻ "Vận hành 12.12" (chỉ đọc, chỉ ADMIN): đơn theo giờ hôm nay, tồn kho các món của combo còn hạn, mã giảm giá sắp hết lượt, đơn chờ đóng gói quá 2 giờ.
 * Không ghi gì. Giờ lấy từ `createdAt + 7 giờ` (cột lưu UTC) nên không phụ thuộc múi giờ của phiên DB.
 */
export async function loadCampaignOps(db: Db, now: Date = new Date()): Promise<CampaignOps> {
  const dayStart = startOfVnDay(now);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const stuckBefore = new Date(now.getTime() - CAMPAIGN_OPS_STUCK_MINUTES * 60_000);
  const stuckSince = new Date(now.getTime() - STUCK_WINDOW_DAYS * 86_400_000);
  const [hourRows, bundles, coupons, stuckRows] = await Promise.all([
    db.$queryRaw<{ hour: number; n: number; amount: bigint | null }[]>`
      SELECT EXTRACT(HOUR FROM o."createdAt" + make_interval(hours => ${VN_OFFSET_HOURS}::int))::int AS hour,
             COUNT(*)::int AS n, COALESCE(SUM(o.total), 0)::bigint AS amount
        FROM orders o
       WHERE o."createdAt" >= ${dayStart} AND o."createdAt" < ${dayEnd}
         AND (${NOT_PILOT_CLEANED_SQL})
         AND o.status NOT IN ('CANCELLED', 'RETURNED')
         AND o."paymentStatus" NOT IN ('REFUNDED', 'FAILED')
       GROUP BY 1`,
    db.bundle.findMany({
      where: { kind: 'BUNDLE_PCT', endAt: { gt: now } },
      orderBy: [{ isActive: 'desc' }, { endAt: 'asc' }, { sortOrder: 'asc' }],
      take: 50,
      select: {
        id: true,
        title: true,
        isActive: true,
        endAt: true,
        items: {
          select: {
            maxQty: true,
            variation: { select: { sku: true, name: true, stock: true, isActive: true } },
            product: {
              select: {
                name: true,
                fulfilment: true,
                variations: { where: { isActive: true }, select: { sku: true, name: true, stock: true } },
              },
            },
          },
        },
      },
    }),
    db.coupon.findMany({
      where: { isActive: true, batch: null, usageLimit: { not: null }, endAt: { gt: now } },
      select: { code: true, usedCount: true, usageLimit: true, endAt: true },
      take: 500,
    }),
    db.$queryRaw<{ code: string; total: number; method: string; at: Date; n: number }[]>`
      SELECT o.code, o.total, o."paymentMethod"::text AS method,
             GREATEST(o."createdAt", o."paidAt") AS at,
             COUNT(*) OVER ()::int AS n
        FROM orders o
       WHERE o.status = 'CONFIRMED' AND o.fulfiller = 'TUBU'
         AND GREATEST(o."createdAt", o."paidAt") < ${stuckBefore}
         AND GREATEST(o."createdAt", o."paidAt") >= ${stuckSince}
         AND (${NOT_PILOT_CLEANED_SQL})
       ORDER BY GREATEST(o."createdAt", o."paidAt") ASC
       LIMIT ${CAMPAIGN_OPS_LIST_MAX}`,
  ]);

  const hourly: CampaignOpsHour[] = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, amount: 0 }));
  for (const r of hourRows) {
    const slot = hourly[r.hour];
    if (!slot) continue;
    slot.orders += r.n;
    slot.amount += Number(r.amount ?? 0);
  }
  const hourlyTotal = hourly.reduce((t, h) => ({ orders: t.orders + h.orders, amount: t.amount + h.amount }), { orders: 0, amount: 0 });
  const peak = hourly.reduce<CampaignOpsHour | null>((best, h) => (h.orders > 0 && (!best || h.orders > best.orders) ? h : best), null);

  const comboItems: CampaignOpsCombo[] = bundles.map((b) => {
    let sellable: number | null = null;
    const low: CampaignOpsComboItem[] = [];
    for (const it of b.items) {
      if (it.product.fulfilment !== 'TUBU') continue;
      const pool = it.variation
        ? it.variation.isActive
          ? [{ sku: it.variation.sku, name: it.variation.name, stock: it.variation.stock }]
          : []
        : it.product.variations;
      const stock = pool.reduce((s, v) => s + Math.max(0, v.stock), 0);
      const per = Math.max(1, it.maxQty);
      const sets = Math.floor(stock / per);
      sellable = sellable === null ? sets : Math.min(sellable, sets);
      if (stock <= COMMAND_CENTER_LOW_STOCK_MAX) {
        const first = [...pool].sort((a, c) => a.stock - c.stock)[0];
        low.push({ sku: first?.sku ?? '', productName: it.product.name, variationName: it.variation ? it.variation.name : null, stock });
      }
    }
    low.sort((a, c) => a.stock - c.stock || a.productName.localeCompare(c.productName, 'vi'));
    return { id: b.id, title: b.title, isActive: b.isActive, endAt: b.endAt.toISOString(), sellable, lowItems: low };
  });
  // Combo có món sắp hết lên trước, rồi theo thứ tự đã sắp (đang bật trước).
  const ordered = [...comboItems].sort((a, c) => Number(c.lowItems.length > 0) - Number(a.lowItems.length > 0));

  const warnings: CampaignOpsCoupon[] = [];
  for (const c of coupons) {
    const limit = c.usageLimit ?? 0;
    const level = couponLevel(c.usedCount, limit);
    if (!level) continue;
    warnings.push({
      code: c.code,
      used: c.usedCount,
      limit,
      remaining: Math.max(0, limit - c.usedCount),
      pctUsed: Math.min(100, Math.round((c.usedCount / limit) * 100)),
      endAt: c.endAt.toISOString(),
      level,
    });
  }
  warnings.sort((a, c) => a.remaining - c.remaining || a.code.localeCompare(c.code));

  return {
    generatedAt: now.toISOString(),
    hourly,
    hourlyTotal,
    peakHour: peak ? peak.hour : null,
    combos: { total: ordered.length, items: ordered.slice(0, CAMPAIGN_OPS_LIST_MAX) },
    coupons: { monitored: coupons.length, warnings: warnings.slice(0, CAMPAIGN_OPS_LIST_MAX) },
    stuckOrders: {
      thresholdMinutes: CAMPAIGN_OPS_STUCK_MINUTES,
      total: stuckRows[0]?.n ?? 0,
      items: stuckRows.map((r) => ({ code: r.code, total: r.total, paymentMethod: r.method, ageMinutes: Math.max(0, Math.floor((now.getTime() - r.at.getTime()) / 60_000)) })),
    },
    lowStockThreshold: COMMAND_CENTER_LOW_STOCK_MAX,
  };
}

