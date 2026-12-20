import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PromoRoiAssumptions, PromoRoiDTO, PromoRoiEventOption } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import {
  buildWheel,
  num,
  promoRoiSpan,
  shopPeriod,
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
const STATEMENT_TIMEOUT_MS = 10_000;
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

interface Snapshot {
  event: EventRow;
  span: PromoRoiSpan;
  raw: PromoRoiRaw;
  shipFeeVnd: number;
  vndPerPoint: number;
  generatedAt: string;
}

/*
 * Mọi câu đọc đơn dùng chung một bộ lọc: hàng bán lẻ đã chốt (không chờ thanh toán, không huỷ, không trả). Doanh thu hàng = tổng đơn trừ phí giao.
 * Phí giao Tubu chịu = phần phí chuẩn mà kiện Tubu không thu (kiện gian hàng tự giao là tiền của đối tác, không tính).
 * Cột thời gian là `timestamp` không múi giờ lưu giờ UTC, nên mốc truyền vào là chuỗi ISO ép `::timestamp` (cùng cách tab Noel).
 */

/** Đơn theo (khách đã quay hay không) × (kỳ đo hay kỳ trước). Một câu, quét bảng đơn theo `createdAt` một lần cho cả hai kỳ. */
export function queryGroups(db: Db, eventId: string, span: PromoRoiSpan, thr: number, ship: number) {
  return db.$queryRaw<OrderGroupRow[]>`
    WITH p AS (
      SELECT DISTINCT s."userId" AS uid FROM "seasonal_event_spins" s WHERE s."eventId" = ${eventId}
    ),
    o AS (
      SELECT o."userId" AS uid,
             (o."createdAt" >= ${span.from}::timestamp) AS is_now,
             (o."total" - o."shippingFee") AS rev,
             o."subtotal" AS subtotal,
             o."shippingFee" AS fee,
             (o."fulfiller" = 'TUBU') AS tubu,
             o."couponDiscount" AS coupon, o."comboDiscount" AS combo, o."tierDiscount" AS tier, o."pointsDiscount" AS points
        FROM "orders" o
       WHERE o."createdAt" >= ${span.prevFrom}::timestamp AND o."createdAt" < ${span.to}::timestamp
         AND o."type" = 'RETAIL' AND o."status" NOT IN ('PENDING_PAYMENT', 'CANCELLED', 'RETURNED')
    )
    SELECT (p.uid IS NOT NULL) AS part, o.is_now,
           count(*) AS orders,
           count(DISTINCT o.uid) AS buyers,
           coalesce(sum(o.rev), 0) AS revenue,
           count(*) FILTER (WHERE o.subtotal >= ${thr}::int) AS orders_over,
           count(DISTINCT o.uid) FILTER (WHERE o.subtotal >= ${thr}::int) AS buyers_over,
           count(*) FILTER (WHERE o.tubu AND o.fee < ${ship}::int) AS free_orders,
           coalesce(sum(GREATEST(${ship}::int - o.fee, 0)) FILTER (WHERE o.tubu), 0) AS freeship,
           coalesce(sum(o.coupon), 0) AS coupon,
           coalesce(sum(o.combo), 0) AS combo,
           coalesce(sum(o.tier), 0) AS tier,
           coalesce(sum(o.points), 0) AS points
      FROM o LEFT JOIN p ON p.uid = o.uid
     GROUP BY 1, 2`;
}

/** Doanh thu và phí giao Tubu chịu theo ngày VN, chỉ đơn của khách đã quay trong kỳ đo. */
export function queryPartDays(db: Db, eventId: string, span: PromoRoiSpan, ship: number) {
  return db.$queryRaw<PartDayRow[]>`
    WITH p AS (
      SELECT DISTINCT s."userId" AS uid FROM "seasonal_event_spins" s WHERE s."eventId" = ${eventId}
    )
    SELECT to_char(o."createdAt" + interval '7 hours', 'YYYY-MM-DD') AS day_key,
           coalesce(sum(o."total" - o."shippingFee"), 0) AS revenue,
           coalesce(sum(GREATEST(${ship}::int - o."shippingFee", 0)) FILTER (WHERE o."fulfiller" = 'TUBU'), 0) AS freeship,
           count(*) FILTER (WHERE o."fulfiller" = 'TUBU' AND o."shippingFee" < ${ship}::int) AS free_orders
      FROM "orders" o JOIN p ON p.uid = o."userId"
     WHERE o."createdAt" >= ${span.from}::timestamp AND o."createdAt" < ${span.to}::timestamp
       AND o."type" = 'RETAIL' AND o."status" NOT IN ('PENDING_PAYMENT', 'CANCELLED', 'RETURNED')
     GROUP BY 1`;
}

/** Quà hiện vật đã đi kèm đơn còn hiệu lực, theo ngày đặt đơn. Giá trị quà = giá bán lẻ hiện tại của biến thể. */
export function queryGiftDays(db: Db, eventId: string, span: PromoRoiSpan, thr: number) {
  return db.$queryRaw<GiftDayRow[]>`
    SELECT to_char(o."createdAt" + interval '7 hours', 'YYYY-MM-DD') AS day_key,
           count(*) AS gifts,
           coalesce(sum(v."retailPrice"), 0) AS gift_value,
           count(DISTINCT o."id") AS orders,
           count(DISTINCT o."id") FILTER (WHERE o."subtotal" >= ${thr}::int) AS orders_over
      FROM "seasonal_event_gift_claims" c
      JOIN "orders" o ON o."id" = c."orderId"
      JOIN "variations" v ON v."id" = c."variationId"
     WHERE c."eventId" = ${eventId} AND c."status" = 'REDEEMED'
       AND o."createdAt" >= ${span.from}::timestamp AND o."createdAt" < ${span.to}::timestamp
       AND o."type" = 'RETAIL' AND o."status" NOT IN ('PENDING_PAYMENT', 'CANCELLED', 'RETURNED')
     GROUP BY 1`;
}

/** Mã vòng quay (mỗi lần trúng một mã riêng) đã dùng trên đơn còn hiệu lực trong kỳ: phần giảm của mã. So mã không phân biệt hoa thường. */
export function queryVoucherDays(db: Db, eventId: string, span: PromoRoiSpan) {
  return db.$queryRaw<VoucherDayRow[]>`
    SELECT to_char(o."createdAt" + interval '7 hours', 'YYYY-MM-DD') AS day_key,
           count(*) AS orders,
           coalesce(sum(o."couponDiscount"), 0) AS discount
      FROM "orders" o
     WHERE o."createdAt" >= ${span.from}::timestamp AND o."createdAt" < ${span.to}::timestamp
       AND o."type" = 'RETAIL' AND o."status" NOT IN ('PENDING_PAYMENT', 'CANCELLED', 'RETURNED')
       AND o."couponCode" IS NOT NULL
       AND upper(o."couponCode") IN (
         SELECT upper(s."couponCode") FROM "seasonal_event_spins" s WHERE s."eventId" = ${eventId} AND s."couponCode" IS NOT NULL
       )
     GROUP BY 1`;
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
 * Số câu truy vấn cố định (6), mỗi câu gộp theo nhóm hoặc theo ngày, chạy tuần tự trong một transaction ngắn có `statement_timeout`.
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
      const [shipFeeVnd, vndPerPoint] = await this.readAssumptions();
      return { generatedAt: now.toISOString(), events, window: null, assumptions: { shipFeeVnd, vndPerPoint, marginPct }, wheel: null, shop: null };
    }

    const snap = await this.snapshot(event, now);
    const assumptions: PromoRoiAssumptions = { shipFeeVnd: snap.shipFeeVnd, vndPerPoint: snap.vndPerPoint, marginPct };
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

  private async readAssumptions(): Promise<[number, number]> {
    const [ship, vpp] = await Promise.all([
      this.config.get<number>('shipping.flat_fee_below_threshold', DEFAULT_SHIP_FEE),
      this.config.get<number>('loyalty.vnd_per_point_redeem', DEFAULT_VND_PER_POINT),
    ]);
    const shipFee = Number.isFinite(Number(ship)) && Number(ship) >= 0 ? Math.round(Number(ship)) : DEFAULT_SHIP_FEE;
    const perPoint = Number.isFinite(Number(vpp)) && Number(vpp) > 0 ? Number(vpp) : DEFAULT_VND_PER_POINT;
    return [shipFee, perPoint];
  }

  private async compute(event: EventRow, now: Date): Promise<Snapshot> {
    const span = promoRoiSpan(event, now);
    // Đọc cấu hình NGOÀI transaction: cache nguội trong transaction xin kết nối thứ hai và có thể cạn pool.
    const [shipFeeVnd, vndPerPoint] = await this.readAssumptions();
    const generatedAt = now.toISOString();
    const thr = event.freeshipThresholdVnd;

    if (span.days === 0) {
      const players = await queryPlayers(this.prisma, event.id);
      return { event, span, shipFeeVnd, vndPerPoint, generatedAt, raw: { players, groups: [], partDays: [], giftDays: [], voucherDays: [], pointsDays: [] } };
    }

    const raw = await this.prisma.$transaction(
      async (tx) => {
        // `SET LOCAL` không nhận tham số ràng buộc; set_config(..., true) có cùng phạm vi giao dịch.
        await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, true)`;
        const players = await queryPlayers(tx, event.id);
        const groups = await queryGroups(tx, event.id, span, thr, shipFeeVnd);
        const partDays = await queryPartDays(tx, event.id, span, shipFeeVnd);
        const giftDays = await queryGiftDays(tx, event.id, span, thr);
        const voucherDays = await queryVoucherDays(tx, event.id, span);
        const pointsDays = await queryPointsDays(tx, event.id, span);
        return { players, groups, partDays, giftDays, voucherDays, pointsDays };
      },
      { timeout: TX_TIMEOUT_MS, maxWait: 5_000 },
    );
    return { event, span, raw, shipFeeVnd, vndPerPoint, generatedAt };
  }
}
