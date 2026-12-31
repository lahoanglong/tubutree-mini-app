import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PromoRoiAssumptions, PromoRoiDTO, PromoRoiEventOption } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { GMV_ORDER_SQL, NOT_PILOT_CLEANED_SQL } from '../admin/admin-revenue';
import { FREE_SHIP_THRESHOLD_DEFAULT } from '../pricing/pricing.service';
import { SystemConfigService } from '../system-config/system-config.service';
import {
  buildWheel,
  num,
  promoRoiSpan,
  shopPeriod,
  type FreeshipDayRow,
  type GiftDayRow,
  type OrderGroupRow,
  type PartDayRow,
  type PointsDayRow,
  type PromoRoiRaw,
  type PromoRoiSpan,
  type VoucherDayRow,
} from './promo-roi-math';

/** Bấm Làm mới hay đổi biên lãi liên tục không dồn truy vấn quét bảng đơn vào DB (cùng mức tab Noel). Biên lãi áp sau cache. */
const CACHE_TTL_MS = 60_000;
/** Cache theo sự kiện; mã sự kiện đã kiểm có thật nên số khoá nhỏ, vẫn chặn trần cho chắc. */
const CACHE_MAX = 20;
/** Mili giây, dạng chuỗi vì set_config nhận tham số text. */
const STATEMENT_TIMEOUT_MS_TEXT = '10000';
const TX_TIMEOUT_MS = 60_000;
const EVENT_OPTIONS = 12;
const DEFAULT_SHIP_FEE = 19_000;
const DEFAULT_VND_PER_POINT = 1;

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

interface EventRow {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  isActive: boolean;
  freeshipThresholdVnd: number;
  giftClaimExpireDays: number;
}

interface Rates {
  shipFeeVnd: number;
  vndPerPoint: number;
  shopFreeThresholdVnd: number;
}

interface Snapshot extends Rates {
  event: EventRow;
  span: PromoRoiSpan;
  raw: PromoRoiRaw;
  generatedAt: string;
}

/*
 * Đơn được tính: hàng bán lẻ đang chạy hoặc đã giao, trừ đơn thử Giờ G đã dọn (GMV_ORDER_SQL, cùng định nghĩa trang tổng quan admin).
 * Giá trị hàng = tiền hàng sau giảm combo và hạng, TRƯỚC mã và Điểm Xanh: mã và điểm của vòng quay đã là chi phí riêng, trừ thêm ở doanh
 * thu là trừ hai lần. Cột thời gian là `timestamp` không múi giờ lưu giờ UTC, nên mốc truyền vào là chuỗi ISO ép `::timestamp`.
 */
const GOODS = Prisma.sql`(o."subtotal" - o."comboDiscount" - o."tierDiscount")`;
const ORDER_OK = Prisma.sql`o."type" = 'RETAIL' AND ${GMV_ORDER_SQL}`;

/**
 * Đơn theo (khách đã quay hay không) × (kỳ đo hay kỳ trước) × (đặt trước lượt quay đầu của chính khách đó hay không). Đơn có trước lượt
 * quay đầu (vd đơn cho lượt quay qua nhiệm vụ đơn từ ngưỡng) không ghi công cho vòng quay và không thuộc nhóm khách không quay; cả shop
 * vẫn đếm. Một câu, quét bảng đơn theo `createdAt` một lần cho cả hai kỳ.
 */
export function queryGroups(db: Db, eventId: string, span: PromoRoiSpan, thr: number, ship: number) {
  return db.$queryRaw<OrderGroupRow[]>`
    WITH p AS (
      SELECT s."userId" AS uid, min(s."createdAt") AS first_at FROM "seasonal_event_spins" s WHERE s."eventId" = ${eventId} GROUP BY 1
    ),
    o AS (
      SELECT o."userId" AS uid,
             (o."createdAt" >= ${span.from}::timestamp) AS is_now,
             ${GOODS} AS goods,
             o."subtotal" AS subtotal,
             o."shippingFee" AS fee,
             (o."fulfiller" = 'TUBU') AS tubu,
             o."createdAt" AS at,
             o."couponDiscount" AS coupon, o."comboDiscount" AS combo, o."tierDiscount" AS tier, o."pointsDiscount" AS points
        FROM "orders" o
       WHERE o."createdAt" >= ${span.prevFrom}::timestamp AND o."createdAt" < ${span.to}::timestamp AND ${ORDER_OK}
    )
    SELECT (p.uid IS NOT NULL) AS part, o.is_now,
           (o.is_now AND p.first_at IS NOT NULL AND o.at < p.first_at) AS pre_spin,
           count(*) AS orders,
           count(DISTINCT o.uid) AS buyers,
           coalesce(sum(o.goods), 0) AS revenue,
           coalesce(sum(o.goods) FILTER (WHERE o.tubu), 0) AS tubu_revenue,
           count(*) FILTER (WHERE o.subtotal >= ${thr}::int) AS orders_over,
           count(DISTINCT o.uid) FILTER (WHERE o.subtotal >= ${thr}::int) AS buyers_over,
           count(*) FILTER (WHERE o.tubu) AS tubu_orders,
           count(DISTINCT o.uid) FILTER (WHERE o.tubu) AS tubu_buyers,
           count(*) FILTER (WHERE o.tubu AND o.subtotal >= ${thr}::int) AS tubu_orders_over,
           count(DISTINCT o.uid) FILTER (WHERE o.tubu AND o.subtotal >= ${thr}::int) AS tubu_buyers_over,
           count(*) FILTER (WHERE o.tubu AND o.fee < ${ship}::int) AS free_orders,
           coalesce(sum(GREATEST(${ship}::int - o.fee, 0)) FILTER (WHERE o.tubu), 0) AS freeship,
           coalesce(sum(o.coupon), 0) AS coupon,
           coalesce(sum(o.combo), 0) AS combo,
           coalesce(sum(o.tier), 0) AS tier,
           coalesce(sum(o.points), 0) AS points
      FROM o LEFT JOIN p ON p.uid = o.uid
     GROUP BY 1, 2, 3`;
}

/** Giá trị hàng Tubu theo ngày VN: đơn của khách đã quay, đặt sau lượt quay đầu, trong kỳ đo. */
export function queryPartDays(db: Db, eventId: string, span: PromoRoiSpan) {
  return db.$queryRaw<PartDayRow[]>`
    WITH p AS (
      SELECT s."userId" AS uid, min(s."createdAt") AS first_at FROM "seasonal_event_spins" s WHERE s."eventId" = ${eventId} GROUP BY 1
    )
    SELECT to_char(o."createdAt" + interval '7 hours', 'YYYY-MM-DD') AS day_key,
           coalesce(sum(${GOODS}), 0) AS revenue
      FROM "orders" o JOIN p ON p.uid = o."userId"
     WHERE o."createdAt" >= ${span.from}::timestamp AND o."createdAt" < ${span.to}::timestamp
       AND o."createdAt" >= p.first_at AND o."fulfiller" = 'TUBU' AND ${ORDER_OK}
     GROUP BY 1`;
}

/**
 * Phí giao miễn NHỜ vòng quay, theo ngày VN, mỗi kiện Tubu tính một lần, thuộc một trong hai loại:
 * - kiện mang quà vòng quay, đạt ngưỡng sự kiện nhưng dưới ngưỡng miễn phí giao thường của shop (từ ngưỡng đó shop vốn miễn). Phí 0 vì lý
 *   do khác cùng lúc (đơn đầu, ngưỡng theo hạng, thu rác kèm đơn) không tách được: phần này có thể nghiêng cao;
 * - kiện của lần đặt dùng mã FREESHIP vòng quay (mã ghi trên đơn đầu, các kiện khác cùng `checkoutGroup`). Mã chỉ áp được khi thật sự miễn
 *   thêm phí, nên không cần so ngưỡng shop (ngưỡng đó có thể đã đổi sau sự kiện).
 */
export function queryFreeshipDays(db: Db, eventId: string, span: PromoRoiSpan, thr: number, ship: number, shopFree: number) {
  return db.$queryRaw<FreeshipDayRow[]>`
    WITH fs AS (
      SELECT DISTINCT coalesce(o."checkoutGroup", o."code") AS grp
        FROM "orders" o
        JOIN "seasonal_event_spins" s ON s."eventId" = ${eventId} AND upper(s."couponCode") = upper(o."couponCode")
        JOIN "coupons" c ON c."code" = s."couponCode" AND c."type" = 'FREESHIP'
       WHERE o."createdAt" >= ${span.from}::timestamp AND o."createdAt" < ${span.to}::timestamp AND o."couponCode" IS NOT NULL
    )
    SELECT to_char(o."createdAt" + interval '7 hours', 'YYYY-MM-DD') AS day_key,
           count(*) AS orders,
           coalesce(sum(GREATEST(${ship}::int - o."shippingFee", 0)), 0) AS freeship
      FROM "orders" o
     WHERE o."createdAt" >= ${span.from}::timestamp AND o."createdAt" < ${span.to}::timestamp AND ${ORDER_OK}
       AND o."fulfiller" = 'TUBU' AND o."shippingFee" < ${ship}::int
       AND (
         (o."subtotal" >= ${thr}::int AND o."subtotal" < ${shopFree}::int AND EXISTS (
           SELECT 1 FROM "seasonal_event_gift_claims" g WHERE g."orderId" = o."id" AND g."eventId" = ${eventId} AND g."status" = 'REDEEMED'
         ))
         OR coalesce(o."checkoutGroup", o."code") IN (SELECT grp FROM fs)
       )
     GROUP BY 1`;
}

/**
 * Quà hiện vật đã gửi, theo ngày đặt đơn, giá trị = giá bán lẻ hiện tại của biến thể. Quà REDEEMED trên đơn đã đi hoặc đã trả (trả hàng sau
 * giao vẫn giữ quà); quà CANCELLED còn gắn đơn là quà mất vì đơn huỷ sau khi gửi hay bom hàng (huỷ trước khi rời kho thì quà về túi, bỏ gắn đơn).
 */
export function queryGiftDays(db: Db, eventId: string, span: PromoRoiSpan, thr: number) {
  return db.$queryRaw<GiftDayRow[]>`
    SELECT to_char(o."createdAt" + interval '7 hours', 'YYYY-MM-DD') AS day_key,
           count(*) AS gifts,
           coalesce(sum(v."retailPrice"), 0) AS gift_value,
           count(DISTINCT o."id") FILTER (WHERE c."status" = 'REDEEMED' AND ${GMV_ORDER_SQL}) AS orders,
           count(DISTINCT o."id") FILTER (WHERE c."status" = 'REDEEMED' AND ${GMV_ORDER_SQL} AND o."subtotal" >= ${thr}::int) AS orders_over
      FROM "seasonal_event_gift_claims" c
      JOIN "orders" o ON o."id" = c."orderId"
      JOIN "variations" v ON v."id" = c."variationId"
     WHERE c."eventId" = ${eventId}
       AND o."createdAt" >= ${span.from}::timestamp AND o."createdAt" < ${span.to}::timestamp
       AND o."type" = 'RETAIL' AND ${NOT_PILOT_CLEANED_SQL} AND o."deletedAt" IS NULL
       AND (
         (c."status" = 'REDEEMED' AND o."status" IN ('CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED', 'RETURNED'))
         OR c."status" = 'CANCELLED'
       )
     GROUP BY 1`;
}

/**
 * Mã giảm tiền vòng quay (mỗi lần trúng một mã riêng) đã dùng trong kỳ: phần giảm của mã trên CẢ lần đặt. Mã chỉ ghi trên đơn đầu nhưng
 * phần giảm chia cho từng kiện của lần đặt tách, nên gộp theo `checkoutGroup`; kiện nào còn chạy hoặc đã giao thì tính, kể cả khi đơn đầu đã
 * huỷ. Mã FREESHIP không giảm tiền hàng: phần đó nằm ở dòng miễn phí giao, không đếm hai chỗ.
 */
export function queryVoucherDays(db: Db, eventId: string, span: PromoRoiSpan) {
  return db.$queryRaw<VoucherDayRow[]>`
    WITH used AS (
      SELECT DISTINCT coalesce(o."checkoutGroup", o."code") AS grp
        FROM "orders" o
        JOIN "seasonal_event_spins" s ON s."eventId" = ${eventId} AND upper(s."couponCode") = upper(o."couponCode")
        JOIN "coupons" c ON c."code" = s."couponCode" AND c."type" <> 'FREESHIP'
       WHERE o."createdAt" >= ${span.from}::timestamp AND o."createdAt" < ${span.to}::timestamp AND o."couponCode" IS NOT NULL
    )
    SELECT to_char(min(o."createdAt") + interval '7 hours', 'YYYY-MM-DD') AS day_key,
           coalesce(sum(o."couponDiscount"), 0) AS discount
      FROM "orders" o
     WHERE o."createdAt" >= ${span.from}::timestamp AND o."createdAt" < ${span.to}::timestamp AND ${ORDER_OK}
       AND coalesce(o."checkoutGroup", o."code") IN (SELECT grp FROM used)
     GROUP BY coalesce(o."checkoutGroup", o."code")`;
}

/** Điểm Xanh vòng quay và rương đã phát trong kỳ, theo ngày quay. */
export function queryPointsDays(db: Db, eventId: string, span: PromoRoiSpan) {
  return db.$queryRaw<PointsDayRow[]>`
    SELECT to_char(s."createdAt" + interval '7 hours', 'YYYY-MM-DD') AS day_key,
           coalesce(sum(s."pointsAmount"), 0) AS points
      FROM "seasonal_event_spins" s
     WHERE s."eventId" = ${eventId} AND s."prizeType" = 'POINTS'
       AND s."createdAt" >= ${span.from}::timestamp AND s."createdAt" < ${span.to}::timestamp
     GROUP BY 1`;
}

export async function queryPlayers(db: Db, eventId: string): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number | bigint }[]>`
    SELECT count(DISTINCT s."userId") AS n FROM "seasonal_event_spins" s WHERE s."eventId" = ${eventId}`;
  return num(row?.n);
}

/** Sự kiện mặc định: đang chạy (đã bắt đầu, chưa kết thúc) mới nhất, rồi sự kiện đã bắt đầu gần nhất, rồi sự kiện mới nhất. */
export function pickDefaultEvent<T extends { startsAt: Date; endsAt: Date }>(events: readonly T[], now: Date): T | null {
  const t = now.getTime();
  return (
    events.find((e) => e.startsAt.getTime() <= t && e.endsAt.getTime() > t) ??
    events.find((e) => e.startsAt.getTime() <= t) ??
    events[0] ??
    null
  );
}

/**
 * Hiệu quả khuyến mãi và vòng quay cho ADMIN. Chỉ đọc, suy ra từ bảng có sẵn (đơn, lượt quay, quà, mã), không migration.
 * Số câu truy vấn cố định (7), mỗi câu gộp theo nhóm hoặc theo ngày, chạy tuần tự trong một transaction ngắn có `statement_timeout`.
 * Kết quả giữ 60 giây theo sự kiện; biên lãi chỉ là phép nhân sau cache nên đổi biên lãi không chạm DB.
 */
@Injectable()
export class PromoRoiService {
  private readonly cache = new Map<string, { at: number; value: Promise<Snapshot> }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async getSnapshot(eventId: string | undefined, marginPct: number | null, now: Date = new Date()): Promise<PromoRoiDTO> {
    const select = { id: true, title: true, startsAt: true, endsAt: true, isActive: true, freeshipThresholdVnd: true, giftClaimExpireDays: true } as const;
    const options = await this.prisma.seasonalEvent.findMany({ select, orderBy: { startsAt: 'desc' }, take: EVENT_OPTIONS });
    const asked = eventId ? (options.find((e) => e.id === eventId) ?? (await this.prisma.seasonalEvent.findUnique({ where: { id: eventId }, select }))) : null;
    const event = asked ?? pickDefaultEvent(options, now);
    const events: PromoRoiEventOption[] = options.map((e) => ({
      id: e.id,
      title: e.title,
      startsAt: e.startsAt.toISOString(),
      endsAt: e.endsAt.toISOString(),
      isActive: e.isActive,
    }));

    if (!event) {
      const rates = await this.readRates();
      return { generatedAt: now.toISOString(), events, window: null, assumptions: { ...rates, marginPct }, wheel: null, shop: null };
    }

    const snap = await this.snapshot(event, now);
    const assumptions: PromoRoiAssumptions = {
      shipFeeVnd: snap.shipFeeVnd,
      vndPerPoint: snap.vndPerPoint,
      shopFreeThresholdVnd: snap.shopFreeThresholdVnd,
      marginPct,
    };
    const { from, to, prevFrom, prevTo, days } = snap.span;
    return {
      generatedAt: snap.generatedAt,
      events,
      window: { from, to, prevFrom, prevTo, days },
      assumptions,
      wheel: buildWheel(snap.event, snap.span, snap.raw, assumptions),
      shop: {
        thresholdVnd: snap.event.freeshipThresholdVnd,
        current: shopPeriod(snap.raw.groups, true),
        previous: shopPeriod(snap.raw.groups, false),
      },
    };
  }

  private snapshot(event: EventRow, now: Date): Promise<Snapshot> {
    const hit = this.cache.get(event.id);
    const age = hit ? now.getTime() - hit.at : -1;
    if (hit && age >= 0 && age < CACHE_TTL_MS) return hit.value;
    const value = this.compute(event, now);
    const entry = { at: now.getTime(), value };
    if (!hit && this.cache.size >= CACHE_MAX) {
      const oldest = this.cache.keys().next();
      if (!oldest.done) this.cache.delete(oldest.value);
    }
    this.cache.set(event.id, entry);
    value.catch(() => {
      if (this.cache.get(event.id) === entry) this.cache.delete(event.id);
    });
    return value;
  }

  private async readRates(): Promise<Rates> {
    const [ship, vpp, free] = await Promise.all([
      this.config.get<number>('shipping.flat_fee_below_threshold', DEFAULT_SHIP_FEE),
      this.config.get<number>('loyalty.vnd_per_point_redeem', DEFAULT_VND_PER_POINT),
      this.config.get<number>('shipping.free_threshold', FREE_SHIP_THRESHOLD_DEFAULT),
    ]);
    const money = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : fallback);
    return {
      shipFeeVnd: money(ship, DEFAULT_SHIP_FEE),
      vndPerPoint: Number.isFinite(Number(vpp)) && Number(vpp) > 0 ? Number(vpp) : DEFAULT_VND_PER_POINT,
      shopFreeThresholdVnd: money(free, FREE_SHIP_THRESHOLD_DEFAULT),
    };
  }

  private async compute(event: EventRow, now: Date): Promise<Snapshot> {
    const span = promoRoiSpan(event, now);
    // Đọc cấu hình NGOÀI transaction: cache nguội trong transaction xin kết nối thứ hai và có thể cạn pool.
    const rates = await this.readRates();
    const generatedAt = now.toISOString();
    const thr = event.freeshipThresholdVnd;

    if (span.days === 0) {
      const players = await queryPlayers(this.prisma, event.id);
      const raw = { players, groups: [], partDays: [], freeshipDays: [], giftDays: [], voucherDays: [], pointsDays: [] };
      return { event, span, ...rates, generatedAt, raw };
    }

    const raw = await this.prisma.$transaction(
      async (tx) => {
        // `SET LOCAL` không nhận tham số ràng buộc; set_config(..., true) có cùng phạm vi giao dịch.
        await tx.$queryRaw`SELECT set_config('statement_timeout', ${STATEMENT_TIMEOUT_MS_TEXT}, true)`;
        const players = await queryPlayers(tx, event.id);
        const groups = await queryGroups(tx, event.id, span, thr, rates.shipFeeVnd);
        const partDays = await queryPartDays(tx, event.id, span);
        const freeshipDays = await queryFreeshipDays(tx, event.id, span, thr, rates.shipFeeVnd, rates.shopFreeThresholdVnd);
        const giftDays = await queryGiftDays(tx, event.id, span, thr);
        const voucherDays = await queryVoucherDays(tx, event.id, span);
        const pointsDays = await queryPointsDays(tx, event.id, span);
        return { players, groups, partDays, freeshipDays, giftDays, voucherDays, pointsDays };
      },
      { timeout: TX_TIMEOUT_MS, maxWait: 5_000 },
    );
    return { event, span, raw, ...rates, generatedAt };
  }
}
