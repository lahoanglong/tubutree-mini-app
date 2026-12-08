import { Injectable } from '@nestjs/common';
import { RETENTION_ORDER_SCAN_MAX, type CustomerRetentionDto, type RetentionWindowDays } from '@tubutree/shared-types';
import { COUNTED_ORDER_WHERE } from '../../common/first-order';
import { PrismaService } from '../../prisma/prisma.service';
import { COUPON_SOURCE_MEMBER_AUTO } from '../cart/coupon-source';
// Khoá cờ giá thành viên viết lại tại đây: spec cô lập giá thành viên cấm mọi tệp ngoài module đó nhập từ nó (chỉ app.module).
const MEMBER_PRICE_FLAG = 'pricing.member_price_enabled';
import { SystemConfigService } from '../system-config/system-config.service';
import { summarizeOrders } from './customer-retention';

const DAY_MS = 86_400_000;
/** Số khách mỗi lần hỏi "đã có đơn trước khung ngày chưa": giữ số tham số của một câu truy vấn nhỏ. */
const PRIOR_CHUNK = 5000;
const TOP_VOUCHERS = 5;

/**
 * Màn "Giữ chân khách" của admin: khách cũ có dùng được ưu đãi giá thành viên không, đổi vỏ/nhắc Refill, mã nào được dùng nhiều.
 * Chỉ đọc, chỉ trả số đếm và mã voucher (không SĐT, tên hay id khách). "Khách cũ" = đã có đơn không huỷ trước khung ngày (cùng định nghĩa `COUNTED_ORDER_WHERE`
 * với "khách mới" của mã đơn đầu), nên đơn của phiên vãng lai đã gộp vào tài khoản được tính theo tài khoản đích.
 */
@Injectable()
export class CustomerRetentionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async overview(days: RetentionWindowDays, now: Date = new Date()): Promise<CustomerRetentionDto> {
    const start = new Date(now.getTime() - days * DAY_MS);
    const inWindow = { gte: start, lte: now };
    const [orderRows, memberEnabled, cartsWithAutoCoupon, reminders, waste, redemptions] = await Promise.all([
      this.prisma.order.findMany({
        where: { ...COUNTED_ORDER_WHERE, createdAt: inWindow },
        select: { userId: true, couponDiscount: true },
        orderBy: { createdAt: 'desc' },
        take: RETENTION_ORDER_SCAN_MAX + 1,
      }),
      this.config.get<boolean>(MEMBER_PRICE_FLAG, false).catch(() => false),
      this.prisma.cart.count({ where: { couponSource: COUPON_SOURCE_MEMBER_AUTO, couponCode: { not: null } } }),
      this.prisma.refillReminder.groupBy({ by: ['outcome'], where: { createdAt: inWindow }, _count: { _all: true } }),
      this.prisma.wasteRequest.groupBy({ by: ['userId'], where: { status: 'COMPLETED', completedAt: inWindow }, _count: { _all: true }, _sum: { pointsAwarded: true } }),
      this.prisma.couponRedemption.groupBy({ by: ['couponId'], where: { redeemedAt: inWindow }, _count: { _all: true }, orderBy: [{ _count: { couponId: 'desc' } }, { couponId: 'asc' }], take: TOP_VOUCHERS }),
    ]);

    const truncated = orderRows.length > RETENTION_ORDER_SCAN_MAX;
    const rows = truncated ? orderRows.slice(0, RETENTION_ORDER_SCAN_MAX) : orderRows;
    const returning = await this.returningOf([...new Set(rows.map((r) => r.userId))], start);

    const coupons = redemptions.length
      ? await this.prisma.coupon.findMany({ where: { id: { in: redemptions.map((r) => r.couponId) } }, select: { id: true, code: true, title: true } })
      : [];
    const byId = new Map(coupons.map((c) => [c.id, c]));
    const topVouchers = redemptions
      .flatMap((r) => {
        const c = byId.get(r.couponId);
        return c ? [{ code: c.code, title: c.title ?? null, uses: r._count._all }] : [];
      })
      .sort((a, b) => b.uses - a.uses || a.code.localeCompare(b.code));

    const count = (outcome: string) => reminders.find((r) => r.outcome === outcome)?._count._all ?? 0;
    return {
      generatedAt: now.toISOString(),
      days,
      orders: summarizeOrders(rows, returning, truncated),
      memberPricing: { enabled: memberEnabled === true, cartsWithAutoCoupon },
      refill: {
        remindersSent: reminders.reduce((s, r) => s + r._count._all, 0),
        remindersReordered: count('REORDERED'),
        wasteCompleted: waste.reduce((s, w) => s + w._count._all, 0),
        wasteCompletedCustomers: waste.length,
        pointsAwarded: waste.reduce((s, w) => s + (w._sum.pointsAwarded ?? 0), 0),
      },
      topVouchers,
    };
  }

  private async returningOf(userIds: string[], before: Date): Promise<Set<string>> {
    const out = new Set<string>();
    for (let i = 0; i < userIds.length; i += PRIOR_CHUNK) {
      const prior = await this.prisma.order.groupBy({
        by: ['userId'],
        where: { ...COUNTED_ORDER_WHERE, userId: { in: userIds.slice(i, i + PRIOR_CHUNK) }, createdAt: { lt: before } },
      });
      for (const p of prior) out.add(p.userId);
    }
    return out;
  }
}
