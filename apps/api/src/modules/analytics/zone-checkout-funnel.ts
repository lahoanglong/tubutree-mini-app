import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CHODELI_BRAND,
  CHODELI_SKU_PREFIX,
  FLOWER_STOREFRONT_SLUG,
  SHOP_ZONES,
  ZONE_FUNNEL_STEPS,
  isChodeliProduct,
  type ShopZone,
  type ZoneCheckoutFunnelDTO,
  type ZoneFunnelRowDTO,
  type ZoneFunnelStep,
} from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { CHODELI_STOREFRONT_ID_KEY } from '../integrations/chodeli/chodeli-flags';
import { ZONE_HCM_ONLY_ENABLED_KEY } from '../catalog/zone-storefronts';
import {
  ORDER_MATCH_GRACE_MINUTES,
  SESSION_LOOKAHEAD_HOURS,
  SESSION_LOOKBACK_HOURS,
  type Window,
} from './purchase-funnel.service';
import { VITAL_EVENT_NAMES } from './vitals/vitals-rules';

const HOUR_MS = 3_600_000;
const WINDOW_MS: Record<Window, number> = {
  h72: 72 * HOUR_MS,
  d7: 7 * 24 * HOUR_MS,
  d30: 30 * 24 * HOUR_MS,
};

/** Cùng mức với bảng Phễu mua: ADMIN mở lại trang Tổng quan liên tục không dồn truy vấn quét `analytics_events` vào DB. */
const CACHE_TTL_MS = 60_000;
/** Bảng khu của sản phẩm đổi rất chậm (đồng bộ catalog vài lần một ngày): giữ 10 phút cho cả ba cửa sổ dùng chung. */
const ZONE_MAP_TTL_MS = 10 * 60_000;

/**
 * Sự kiện `add_to_cart` máy chủ ghi (mọi lối thêm: trang sản phẩm, thẻ sản phẩm, mua lại, combo) không có mã phiên nên ghép theo tài khoản trong khoảng
 * phiên. Sự kiện client tới máy chủ theo lô vài giây sau khi xảy ra, nên mốc đầu/cuối phiên (theo lúc nhận) có thể trễ hơn lần thêm giỏ: nới mỗi đầu ngần này phút.
 */
export const SERVER_ADD_SKEW_MINUTES = 5;

/** Một sản phẩm cùng các trường máy chủ dùng để gắn khu cho dòng giỏ (`cart.service`, `zoneLinesOfOrder`). */
export interface CatalogZoneProduct {
  slug: string;
  brand: string | null;
  storefrontId: string | null;
  storefront: { slug: string } | null;
  variations: readonly { id: string; sku: string | null }[];
}

/**
 * Khu của một phân loại hàng, cùng luật máy chủ gắn `flowerLine`/`foodLine` cho dòng giỏ: gian hàng hoa là Hoa; thương hiệu Chodeli, SKU `CDL-` hoặc gian
 * hàng Chợ Deli (cấu hình `food.chodeli_storefront_id`) là Thực phẩm; còn lại là Gia dụng.
 */
export function zoneOfVariation(
  p: Omit<CatalogZoneProduct, 'variations' | 'slug'>,
  sku: string | null,
  chodeliStorefrontId: string,
): ShopZone {
  if (p.storefront?.slug === FLOWER_STOREFRONT_SLUG) return 'flower';
  if (
    isChodeliProduct({ brand: p.brand, sku }) ||
    (chodeliStorefrontId !== '' && p.storefrontId === chodeliStorefrontId)
  )
    return 'food';
  return 'household';
}

/** Khu của một sản phẩm (sự kiện trang sản phẩm chỉ mang slug): Hoa nếu là hàng gian hoa, Thực phẩm nếu có phân loại nào là Thực phẩm, còn lại Gia dụng. */
export function zoneOfProduct(p: CatalogZoneProduct, chodeliStorefrontId: string): ShopZone {
  if (p.storefront?.slug === FLOWER_STOREFRONT_SLUG) return 'flower';
  const skus = p.variations.length > 0 ? p.variations.map((v) => v.sku) : [null];
  return skus.some((sku) => zoneOfVariation(p, sku, chodeliStorefrontId) === 'food')
    ? 'food'
    : 'household';
}

/** Bảng tra khu chỉ cho hàng Thực phẩm và Hoa (gửi vào SQL dạng mảng song song); slug hay phân loại không có trong bảng là Gia dụng. */
export interface ZoneMaps {
  slugs: string[];
  slugZones: ShopZone[];
  variationIds: string[];
  variationZones: ShopZone[];
}

export function buildZoneMaps(
  products: readonly CatalogZoneProduct[],
  chodeliStorefrontId: string,
): ZoneMaps {
  const maps: ZoneMaps = { slugs: [], slugZones: [], variationIds: [], variationZones: [] };
  for (const p of products) {
    const pz = zoneOfProduct(p, chodeliStorefrontId);
    if (pz !== 'household') {
      maps.slugs.push(p.slug);
      maps.slugZones.push(pz);
    }
    for (const v of p.variations) {
      const vz = zoneOfVariation(p, v.sku, chodeliStorefrontId);
      if (vz !== 'household') {
        maps.variationIds.push(v.id);
        maps.variationZones.push(vz);
      }
    }
  }
  return maps;
}

type Count = number | bigint;
export interface ZoneQueryRow {
  zone: string;
  pdp_view: Count;
  add_to_cart: Count;
  address_ok: Count;
  order_placed: Count;
}
const num = (v: Count | null | undefined): number => (v == null ? 0 : Number(v));

/** Đủ ba khu theo thứ tự cố định; khu chưa có phiên nào ra toàn 0, giá trị khu lạ bị bỏ. */
export function foldZoneFunnel(raw: readonly ZoneQueryRow[]): ZoneFunnelRowDTO[] {
  const by = new Map(raw.map((r) => [r.zone, r]));
  return SHOP_ZONES.map((zone) => {
    const r = by.get(zone);
    return {
      zone,
      steps: Object.fromEntries(ZONE_FUNNEL_STEPS.map((s) => [s, num(r?.[s])])) as Record<
        ZoneFunnelStep,
        number
      >,
    };
  });
}

/**
 * Phễu thanh toán theo khu cho các phiên có sự kiện đầu trong [since, until): cùng định nghĩa PHIÊN với `countPurchaseFunnel` (cửa sổ chứa sự kiện đầu,
 * đọc thêm `SESSION_LOOKBACK_HOURS` trước và `SESSION_LOOKAHEAD_HOURS` sau, bỏ số đo tốc độ). Một phiên chạm khu nào thì tính cho khu đó; bước của phiên với
 * một khu là bước XA NHẤT nó làm cho khu đó, và phiên được đếm ở mọi bước tới bước ấy (phễu đóng, số không tăng qua các bước):
 *   1. xem trang sản phẩm của khu (`product_viewed`);
 *   2. thêm giỏ hoặc mua ngay ở trang sản phẩm (`pdp_action`), hoặc máy chủ ghi `add_to_cart` cho hàng của khu, cùng tài khoản, trong khoảng phiên;
 *   3. có địa chỉ giao hợp lệ: báo giá thanh toán đầu tiên thành công (`checkout_started`) với hàng của khu (`zones`). Máy chủ chỉ báo giá thành công khi
 *      giỏ có Thực phẩm, Hoa mà địa chỉ thuộc TP.HCM, nên với hai khu này đây là bước "Chọn địa chỉ HCM";
 *   4. đặt xong đơn có hàng của khu: phiên đã bấm Đặt hàng và có `order_placed` cùng tài khoản, cùng nền tảng, trong khoảng phiên cộng ân hạn
 *      (như `countPurchaseFunnel`); khu lấy từ dòng hàng thật của đơn, không tính dòng quà tặng.
 * Một lượt quét `analytics_events` theo `receivedAt` gom sẵn mỗi phiên một dòng; sự kiện máy chủ ghép theo tài khoản qua chỉ mục (userId, occurredAt).
 * Hai phép ghép đó còn có mốc cố định theo cửa sổ, để dù planner đoán sai số phiên cũng không quét cả lịch sử bảng.
 * Chỉ trả số đếm theo khu, không trả mã phiên, tài khoản hay slug.
 */
export async function countZoneCheckoutFunnel(
  prisma: Pick<PrismaService, '$queryRaw'>,
  since: Date,
  until: Date,
  maps: ZoneMaps,
): Promise<ZoneFunnelRowDTO[]> {
  const ts = (d: Date) => d.toISOString();
  const raw = await prisma.$queryRaw<ZoneQueryRow[]>`
    WITH zs AS (
      SELECT * FROM unnest(${maps.slugs}::text[], ${maps.slugZones}::text[]) AS t(slug, zone)
    ), zv AS (
      SELECT * FROM unnest(${maps.variationIds}::text[], ${maps.variationZones}::text[]) AS t(vid, zone)
    ), s AS (
      SELECT e."sessionId" AS sid,
             e.platform AS platform,
             max(e."userId") AS user_id,
             min(e."receivedAt") AS started_at,
             max(e."receivedAt") AS ended_at,
             bool_or(e."eventName" = 'checkout_step' AND e.props->>'step' = 'place_order_click') AS poc,
             array_agg(DISTINCT e.props->>'productSlug') FILTER (WHERE e."eventName" = 'product_viewed' AND e.props->>'productSlug' IS NOT NULL) AS viewed,
             array_agg(DISTINCT e.props->>'productSlug') FILTER (
               WHERE e."eventName" = 'pdp_action' AND e.props->>'action' IN ('add_to_cart', 'buy_now') AND e.props->>'productSlug' IS NOT NULL
             ) AS added,
             array_agg(DISTINCT e.props->>'zones') FILTER (WHERE e."eventName" = 'checkout_started' AND e.props->>'zones' IS NOT NULL) AS checkout_zones
        FROM "analytics_events" e
       WHERE e."receivedAt" >= ${ts(since)}::timestamp - make_interval(hours => ${SESSION_LOOKBACK_HOURS}::int)
         AND e."receivedAt" < ${ts(until)}::timestamp + make_interval(hours => ${SESSION_LOOKAHEAD_HOURS}::int)
         AND e."sessionId" IS NOT NULL
         AND e.platform IN ('web', 'miniapp')
         AND e."eventName" NOT IN (${Prisma.join(VITAL_EVENT_NAMES)})
       GROUP BY e."sessionId", e.platform
      HAVING min(e."receivedAt") >= ${ts(since)}::timestamp
         AND min(e."receivedAt") < ${ts(until)}::timestamp
    ), hit AS (
      SELECT s.sid, s.platform, coalesce(zs.zone, 'household') AS zone, 1 AS step
        FROM s CROSS JOIN LATERAL unnest(s.viewed) AS v(slug)
        LEFT JOIN zs ON zs.slug = v.slug
      UNION ALL
      SELECT s.sid, s.platform, coalesce(zs.zone, 'household'), 2
        FROM s CROSS JOIN LATERAL unnest(s.added) AS a(slug)
        LEFT JOIN zs ON zs.slug = a.slug
      UNION ALL
      SELECT s.sid, s.platform, coalesce(zv.zone, 'household'), 2
        FROM s
        JOIN "analytics_events" a
          ON a."userId" = s.user_id
         AND a."eventName" = 'add_to_cart'
         AND a."occurredAt" >= ${ts(since)}::timestamp - make_interval(hours => ${SESSION_LOOKBACK_HOURS}::int, mins => ${SERVER_ADD_SKEW_MINUTES}::int)
         AND a."occurredAt" < ${ts(until)}::timestamp + make_interval(hours => ${SESSION_LOOKAHEAD_HOURS}::int, mins => ${SERVER_ADD_SKEW_MINUTES}::int)
         AND a."occurredAt" >= s.started_at - make_interval(mins => ${SERVER_ADD_SKEW_MINUTES}::int)
         AND a."occurredAt" <= s.ended_at + make_interval(mins => ${SERVER_ADD_SKEW_MINUTES}::int)
        LEFT JOIN zv ON zv.vid = a.props->>'variationId'
      UNION ALL
      SELECT s.sid, s.platform, z.zone, 3
        FROM s CROSS JOIN LATERAL unnest(s.checkout_zones) AS c(v)
        CROSS JOIN LATERAL unnest(string_to_array(c.v, '+')) AS z(zone)
       WHERE z.zone IN (${Prisma.join(SHOP_ZONES)})
      UNION ALL
      SELECT s.sid, s.platform, coalesce(zv.zone, 'household'), 4
        FROM s
        JOIN "analytics_events" o
          ON o."userId" = s.user_id
         AND o."eventName" = 'order_placed'
         AND o.platform = s.platform
         AND o."occurredAt" >= ${ts(since)}::timestamp
         AND o."occurredAt" < ${ts(until)}::timestamp + make_interval(hours => ${SESSION_LOOKAHEAD_HOURS}::int, mins => ${ORDER_MATCH_GRACE_MINUTES}::int)
         AND o."occurredAt" >= s.started_at
         AND o."occurredAt" <= s.ended_at + make_interval(mins => ${ORDER_MATCH_GRACE_MINUTES}::int)
        JOIN "orders" od ON od."id" = o.props->>'orderId' AND od."deletedAt" IS NULL
        JOIN "order_items" oi ON oi."orderId" = o.props->>'orderId' AND NOT oi."isGift"
        LEFT JOIN zv ON zv.vid = oi."variationId"
       WHERE s.poc
    ), reached AS (
      SELECT zone, max(step) AS step FROM hit GROUP BY sid, platform, zone
    )
    SELECT zone,
           count(*) AS pdp_view,
           count(*) FILTER (WHERE step >= 2) AS add_to_cart,
           count(*) FILTER (WHERE step >= 3) AS address_ok,
           count(*) FILTER (WHERE step >= 4) AS order_placed
      FROM reached
     GROUP BY zone`;
  return foldZoneFunnel(raw);
}

/** Phễu thanh toán theo ba khu cho thẻ Tổng quan của Admin. Đệm 60 giây cho từng cửa sổ; lỗi thì lần sau tính lại. */
@Injectable()
export class ZoneCheckoutFunnelService {
  private readonly cache = new Map<Window, { at: number; value: Promise<ZoneCheckoutFunnelDTO> }>();
  private zoneMaps: { at: number; value: Promise<ZoneMaps> } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: SystemConfigService,
  ) {}

  get(window: Window, now: Date = new Date()): Promise<ZoneCheckoutFunnelDTO> {
    const hit = this.cache.get(window);
    const age = hit ? now.getTime() - hit.at : -1;
    if (hit && age >= 0 && age < CACHE_TTL_MS) return hit.value;
    const value = this.maps(now)
      .then((maps) =>
        countZoneCheckoutFunnel(
          this.prisma,
          new Date(now.getTime() - WINDOW_MS[window]),
          now,
          maps,
        ),
      )
      .then(async (rows) => ({ generatedAt: now.toISOString(), window, hcmOnly: await this.hcmOnly(), rows }));
    const entry = { at: now.getTime(), value };
    this.cache.set(window, entry);
    value.catch(() => {
      if (this.cache.get(window) === entry) this.cache.delete(window);
    });
    return value;
  }

  /** Cùng mặc định với `loadZoneHcmPolicy`: thiếu cấu hình hay giá trị lạ thì hàng rào coi như bật. */
  private async hcmOnly(): Promise<boolean> {
    return this.config ? (await this.config.get<unknown>(ZONE_HCM_ONLY_ENABLED_KEY, true)) !== false : true;
  }

  private maps(now: Date): Promise<ZoneMaps> {
    const z = this.zoneMaps;
    const age = z ? now.getTime() - z.at : -1;
    if (z && age >= 0 && age < ZONE_MAP_TTL_MS) return z.value;
    const value = this.loadZoneMaps();
    const entry = { at: now.getTime(), value };
    this.zoneMaps = entry;
    value.catch(() => {
      if (this.zoneMaps === entry) this.zoneMaps = null;
    });
    return value;
  }

  /** Chỉ đọc sản phẩm có thể là Thực phẩm hay Hoa (kể cả đã ẩn, vì sự kiện cũ vẫn trỏ tới chúng); luật chính xác chạy ở `buildZoneMaps`. */
  private async loadZoneMaps(): Promise<ZoneMaps> {
    const raw = this.config ? await this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '') : '';
    const chodeliId = typeof raw === 'string' ? raw : '';
    const products = await this.prisma.product.findMany({
      where: {
        OR: [
          { storefront: { slug: FLOWER_STOREFRONT_SLUG } },
          { brand: { contains: CHODELI_BRAND, mode: 'insensitive' } },
          { variations: { some: { sku: { startsWith: CHODELI_SKU_PREFIX } } } },
          ...(chodeliId ? [{ storefrontId: chodeliId }] : []),
        ],
      },
      select: {
        slug: true,
        brand: true,
        storefrontId: true,
        storefront: { select: { slug: true } },
        variations: { select: { id: true, sku: true } },
      },
    });
    return buildZoneMaps(products, chodeliId);
  }
}
