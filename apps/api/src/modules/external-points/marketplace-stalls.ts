import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * Gian hàng sàn im bất thường và đơn sàn đứng yên, đọc từ `external_orders` (không gọi Pancake). Một định nghĩa cho khối đếm, bộ lọc ở màn
 * Đơn ngoài app và bản tin sáng. Chỉ đọc: không đổi đơn, không nhắn khách.
 */
const DAY_MS = 86_400_000;

export const STALLED_OPEN_DAYS = 3;
export const STALLED_RETURNING_DAYS = 10;

/** Gian dưới mức này trong 30 ngày trước đơn cuối thì nhịp đơn quá thưa để kết luận là im. */
const MIN_RECENT_ORDERS = 20;
const RECENT_DAYS = 30;
const SILENCE_FLOOR_DAYS = 3;
const SILENCE_GAP_FACTOR = 3;
/** Có trần để gian từng trống dài lúc còn ít đơn không phải đợi hơn một tháng mới được báo. */
const SILENCE_CAP_DAYS = 14;
/** Gian ngừng bán lâu hơn mức này thì thôi nhắc. */
const LOOKBACK_DAYS = 90;
/** Quãng ngắn hơn thì 3 lần vẫn dưới mức sàn 3 ngày, không đổi được ngưỡng nên không cần đọc. */
const MIN_GAP_DAYS = SILENCE_FLOOR_DAYS / SILENCE_GAP_FACTOR;

export const STALLED_KINDS = ['OPEN', 'RETURNING'] as const;
export type StalledKind = (typeof STALLED_KINDS)[number];

export interface ShopGap {
  ms: number;
  /** Số đơn trong 30 ngày tính tới lúc quãng trống bắt đầu. */
  recentBefore: number;
}

export interface ShopRhythm {
  lastOrderAt: Date;
  /** Số đơn trong 30 ngày tính tới đơn cuối. */
  recentOrders: number;
  /** Các quãng trống giữa hai đơn, cũ trước. */
  gaps: ShopGap[];
}

export interface MarketplaceShopStall {
  sourceKey: string;
  label: string;
  /** null khi gian không có đơn nào trong 90 ngày qua. */
  lastOrderAt: string | null;
  /** Số ngày không có đơn mới; null khi gian không im bất thường. */
  silentDays: number | null;
  open: number;
  returning: number;
}

export interface MarketplaceStalls {
  openDays: number;
  returningDays: number;
  open: number;
  returning: number;
  /** Chỉ gian có việc cần xem; gian im đứng đầu, rồi tới gian nhiều đơn đứng yên nhất. */
  shops: MarketplaceShopStall[];
}

const daysAgo = (now: Date, days: number): Date => new Date(now.getTime() - days * DAY_MS);

const limitFor = (longestGapMs: number): number =>
  Math.min(SILENCE_CAP_DAYS * DAY_MS, Math.max(SILENCE_FLOOR_DAYS * DAY_MS, SILENCE_GAP_FACTOR * longestGapMs));

/**
 * Quãng trống mà chính luật này đã coi là im thì là sự cố, không tính vào nhịp của gian: tính vào thì gian vừa nối lại mà đứt tiếp sẽ bị báo rất
 * muộn. Lặp lại lần hai thì đó là nhịp thật, tính quãng ngắn hơn trong hai quãng để thôi báo.
 */
export function shopSilenceLimitMs(gaps: ShopGap[]): number {
  let normal = 0;
  let outage = 0;
  for (const g of gaps) {
    if (g.recentBefore >= MIN_RECENT_ORDERS && g.ms > limitFor(normal)) {
      normal = Math.max(normal, Math.min(outage, g.ms));
      outage = Math.max(outage, g.ms);
    } else {
      normal = Math.max(normal, g.ms);
    }
  }
  return limitFor(normal);
}

export const isShopSilent = (s: ShopRhythm, now: Date): boolean =>
  s.recentOrders >= MIN_RECENT_ORDERS && now.getTime() - s.lastOrderAt.getTime() > shopSilenceLimitMs(s.gaps);

/** Đơn mở tính từ lúc khách đặt (sàn phạt giao trễ theo mốc này), đơn hoàn tính từ lần Pancake cập nhật cuối. */
export function stalledOrderWhere(kind: StalledKind, now: Date): Prisma.ExternalOrderWhereInput {
  return kind === 'OPEN'
    ? { source: 'MARKETPLACE', status: 'OPEN', pancakeInsertedAt: { lt: daysAgo(now, STALLED_OPEN_DAYS) } }
    : { source: 'MARKETPLACE', status: 'RETURNING', pancakeUpdatedAt: { lt: daysAgo(now, STALLED_RETURNING_DAYS) } };
}

export const stalledOrderBy = (kind: StalledKind): Prisma.ExternalOrderOrderByWithRelationInput[] => [
  kind === 'OPEN' ? { pancakeInsertedAt: 'asc' } : { pancakeUpdatedAt: 'asc' },
  { id: 'asc' },
];

const CHANNEL_NAME: Record<string, string> = { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok' };

/** `sourceKey` là `order_sources|account|marketplace_id`; Pancake không gửi tên gian nên gọi bằng mã gian. */
export function shopLabel(channel: string | null, sourceKey: string): string {
  const name = channel ? (CHANNEL_NAME[channel] ?? channel) : 'Sàn khác';
  return `${name} ${sourceKey.split('|')[1] ?? ''}`.trim();
}

interface RhythmRow {
  source_key: string;
  channel: string | null;
  last_at: Date;
  recent: number;
  /** [số giây, số đơn 30 ngày trước đó], cũ trước; null khi gian không có quãng nào đáng kể. */
  gaps: [number, number][] | null;
}

const rhythmSql = (now: Date): Prisma.Sql => Prisma.sql`
  WITH o AS (
    SELECT "sourceKey" AS k, channel, "pancakeInsertedAt" AS at,
           count(*) OVER (PARTITION BY "sourceKey" ORDER BY "pancakeInsertedAt"
                          RANGE BETWEEN make_interval(days => ${RECENT_DAYS}::int) PRECEDING AND CURRENT ROW)::int AS recent
      FROM external_orders
     WHERE source = 'MARKETPLACE' AND "pancakeInsertedAt" >= ${daysAgo(now, LOOKBACK_DAYS + RECENT_DAYS).toISOString()}::timestamp
  ), g AS (
    SELECT k, channel, at, recent,
           extract(epoch FROM at - lag(at) OVER w)::float8 AS gap,
           lag(recent) OVER w AS recent_before
      FROM o
    WINDOW w AS (PARTITION BY k ORDER BY at)
  )
  SELECT k AS source_key, max(channel) AS channel, max(at) AS last_at,
         (array_agg(recent ORDER BY at DESC))[1] AS recent,
         jsonb_agg(jsonb_build_array(gap, recent_before) ORDER BY at) FILTER (WHERE gap >= ${(MIN_GAP_DAYS * DAY_MS) / 1000}::float8) AS gaps
    FROM g
   GROUP BY k
  HAVING max(at) >= ${daysAgo(now, LOOKBACK_DAYS).toISOString()}::timestamp`;

export async function marketplaceStalls(prisma: Pick<PrismaService, '$queryRaw' | 'externalOrder'>, now: Date): Promise<MarketplaceStalls> {
  const countByShop = (kind: StalledKind) =>
    prisma.externalOrder.groupBy({ by: ['sourceKey', 'channel'], where: stalledOrderWhere(kind, now), _count: { _all: true } });
  const rhythm = await prisma.$queryRaw<RhythmRow[]>(rhythmSql(now));
  const open = await countByShop('OPEN');
  const returning = await countByShop('RETURNING');

  const byKey = new Map<string, MarketplaceShopStall>();
  const shopOf = (sourceKey: string, channel: string | null): MarketplaceShopStall => {
    const found = byKey.get(sourceKey);
    if (found) return found;
    const created: MarketplaceShopStall = { sourceKey, label: shopLabel(channel, sourceKey), lastOrderAt: null, silentDays: null, open: 0, returning: 0 };
    byKey.set(sourceKey, created);
    return created;
  };
  for (const r of rhythm) {
    const lastOrderAt = new Date(r.last_at);
    const shop = shopOf(r.source_key, r.channel);
    shop.lastOrderAt = lastOrderAt.toISOString();
    const gaps = (r.gaps ?? []).map(([seconds, recentBefore]) => ({ ms: seconds * 1000, recentBefore }));
    if (isShopSilent({ lastOrderAt, recentOrders: r.recent, gaps }, now)) {
      shop.silentDays = Math.floor((now.getTime() - lastOrderAt.getTime()) / DAY_MS);
    }
  }
  for (const g of open) shopOf(g.sourceKey, g.channel).open += g._count._all;
  for (const g of returning) shopOf(g.sourceKey, g.channel).returning += g._count._all;

  const shops = [...byKey.values()]
    .filter((s) => s.silentDays !== null || s.open > 0 || s.returning > 0)
    .sort((a, b) => (b.silentDays ?? -1) - (a.silentDays ?? -1) || b.open + b.returning - (a.open + a.returning) || a.sourceKey.localeCompare(b.sourceKey));
  const sum = (k: 'open' | 'returning') => shops.reduce((n, s) => n + s[k], 0);
  return { openDays: STALLED_OPEN_DAYS, returningDays: STALLED_RETURNING_DAYS, open: sum('open'), returning: sum('returning'), shops };
}
