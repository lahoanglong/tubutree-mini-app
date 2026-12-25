import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FLOWER_STOREFRONT_SLUG, type RepurchaseCallItem, type RepurchaseCallList, type RepurchaseCallPhone, type RepurchaseCallRow } from '@tubutree/shared-types';
import { maskPhoneKeepLast3, maskVnPhonesInText } from '../../common/mask-pii';
import { normalizeZaloPhone } from '../../common/phone';
import { isSignedInUser } from '../../common/real-user';
import { PrismaService } from '../../prisma/prisma.service';
import { NOT_PILOT_CLEANED_SQL } from '../admin/admin-revenue';
import { CHODELI_STOREFRONT_ID_KEY } from '../integrations/chodeli/chodeli-flags';
import { SystemConfigService } from '../system-config/system-config.service';
import { ReorderCycleReminderService } from './reorder-cycle-reminder.service';
import { boughtAgain, callRunsOutAt, callWindow, type CallCandidate, type CallOrderRef } from './repurchase-call.rules';

export const REPURCHASE_CALL_PHONE_VIEW_ACTION = 'REPURCHASE_CALL_PHONE_VIEW';
export const REPURCHASE_CALL_SHOWN = 200;
/** Trần dòng hàng đọc mỗi lượt, giao lâu nhất trước. */
const LINE_LIMIT = 5_000;

interface LineRow {
  orderId: string;
  code: string;
  checkoutGroup: string | null;
  createdAt: Date;
  deliveredAt: Date;
  userId: string;
  guestPhone: string | null;
  userPhone: string | null;
  zaloId: string | null;
  fullName: string | null;
  shipPhone: string | null;
  shipName: string | null;
  productName: string;
  variationName: string | null;
  storefrontId: string | null;
  quantity: number;
}

interface NewerOrderRow {
  orderId: string;
  checkoutGroup: string | null;
  createdAt: Date;
  userId: string;
  assisted: boolean;
  guestPhone: string | null;
  endCustomerPhone: string | null;
  shipPhone: string | null;
  userPhone: string | null;
}

interface CallEntry extends CallCandidate {
  code: string;
  name: string;
  guest: boolean;
  deliveredAt: Date;
  runsOutAt: Date;
  items: RepurchaseCallItem[];
}

/**
 * Khách tới lúc mua lại, gồm khách mua không đăng nhập, để nhân viên gọi tay. Chỉ đọc đơn và ghi nhật ký xem số: không gửi tin, không xếp hàng
 * tin nào, không ghi sổ `reorder_reminders`. Chu kỳ lấy cùng cấu hình với tin nhắc mua lại (reorder-cycle.rules.ts) nhưng không phụ thuộc cờ bật tin.
 *
 * Một khách một dòng, theo đơn gần nhất. Khách đã đặt đơn khác sau đó, hoặc đã từ chối nhận tin, thì không hiện; cả hai đều xét theo tài khoản
 * lẫn SĐT vì khách không đăng nhập đổi máy là thành một tài khoản khác.
 */
@Injectable()
export class RepurchaseCallService {
  private readonly logger = new Logger(RepurchaseCallService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly cycles: ReorderCycleReminderService,
  ) {}

  async list(now: Date = new Date()): Promise<RepurchaseCallList> {
    const due = await this.due(now);
    const shown = due.slice(0, REPURCHASE_CALL_SHOWN);
    const views = await this.lastViews(shown.map((e) => e.orderId));
    const rows = shown.map(
      (e): RepurchaseCallRow => ({
        orderId: e.orderId,
        orderCode: e.code,
        customerName: e.name,
        phoneMasked: maskPhoneKeepLast3(e.phone),
        guest: e.guest,
        deliveredAt: e.deliveredAt.toISOString(),
        runsOutAt: e.runsOutAt.toISOString(),
        items: e.items,
        lastView: views.get(e.orderId) ?? null,
      }),
    );
    return { rows, total: due.length };
  }

  /** Ghi nhật ký trước rồi mới trả số: không ghi được thì không xem được. Khách vừa mua lại hay vừa từ chối thì báo tải lại danh sách. */
  async revealPhone(actorId: string, orderId: string, now: Date = new Date()): Promise<RepurchaseCallPhone> {
    const entry = (await this.due(now)).find((e) => e.orderId === orderId);
    if (!entry) throw new ConflictException('Khách này không còn trong danh sách cần gọi. Tải lại danh sách nhé.');
    await this.prisma.adminAuditLog.create({
      data: { actorId, action: REPURCHASE_CALL_PHONE_VIEW_ACTION, targetType: 'ORDER', targetIds: [orderId], payload: { code: entry.code } },
    });
    return { phone: entry.phone };
  }

  private async due(now: Date): Promise<CallEntry[]> {
    const cfg = await this.cycles.loadConfig();
    const food = await this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '');
    const foodId = typeof food === 'string' && food ? food : null;

    const lines = await this.lines(callWindow(now, cfg));
    if (lines.length === LINE_LIMIT) this.logger.warn('Danh sách gọi mua lại chạm trần dòng đọc, đơn giao gần đây có thể chưa hiện.');
    const byOrder = new Map<string, CallEntry>();
    for (const r of lines) {
      const ownPhone = normalizeZaloPhone(r.guestPhone) ?? normalizeZaloPhone(r.userPhone);
      const phone = ownPhone ?? normalizeZaloPhone(r.shipPhone);
      const runsOutAt = callRunsOutAt(r, cfg, foodId, now);
      if (!phone || !runsOutAt) continue;
      const item = { name: r.productName, variationName: r.variationName, quantity: r.quantity };
      const seen = byOrder.get(r.orderId);
      if (seen) {
        seen.items.push(item);
        if (runsOutAt < seen.runsOutAt) seen.runsOutAt = runsOutAt;
        continue;
      }
      const guest = !isSignedInUser({ phone: r.userPhone, zaloId: r.zaloId });
      // Tài khoản chưa có số thì số gọi là của người nhận, nên tên cũng phải là người nhận.
      const name = (guest || !ownPhone ? r.shipName : r.fullName || r.shipName)?.trim();
      byOrder.set(r.orderId, {
        orderId: r.orderId,
        code: r.code,
        checkoutGroup: r.checkoutGroup,
        createdAt: r.createdAt,
        userId: r.userId,
        phone,
        name: name ? maskVnPhonesInText(name) : 'Khách',
        guest,
        deliveredAt: r.deliveredAt,
        runsOutAt,
        items: [item],
      });
    }
    const candidates = [...byOrder.values()];
    if (candidates.length === 0) return [];

    const [newer, declined] = await Promise.all([this.newerOrders(candidates), this.declined(candidates)]);
    const byCustomer = new Map<string, CallEntry>();
    for (const c of candidates) {
      if (declined.has(c.userId) || declined.has(c.phone) || boughtAgain(c, newer)) continue;
      const first = byCustomer.get(c.phone);
      if (!first) {
        byCustomer.set(c.phone, c);
        continue;
      }
      // Tới đây chỉ còn các đơn tách từ một lần đặt là trùng khách.
      first.items.push(...c.items);
      if (c.runsOutAt < first.runsOutAt) first.runsOutAt = c.runsOutAt;
    }
    return [...byCustomer.values()].sort((a, b) => a.runsOutAt.getTime() - b.runsOutAt.getTime() || a.orderId.localeCompare(b.orderId));
  }

  private lines(w: { from: Date; to: Date }): Promise<LineRow[]> {
    return this.prisma.$queryRaw<LineRow[]>`
      SELECT o.id AS "orderId", o.code, o."checkoutGroup", o."createdAt", o."deliveredAt", o."userId", o."guestPhone",
             u.phone AS "userPhone", u."zaloId", u."fullName",
             o."shippingAddress"->>'phone' AS "shipPhone", o."shippingAddress"->>'recipient' AS "shipName",
             oi."productName", oi."variationName", oi.quantity, p."storefrontId"
        FROM orders o
        JOIN users u ON u.id = o."userId"
        JOIN order_items oi ON oi."orderId" = o.id
        JOIN variations v ON v.id = oi."variationId"
        JOIN products p ON p.id = v."productId"
        LEFT JOIN storefronts s ON s.id = p."storefrontId"
       WHERE o.status::text = 'DELIVERED'
         AND o.type::text = 'RETAIL'
         -- Đơn CTV lên hộ: khách là của CTV, cửa hàng không gọi.
         AND o."placedForCustomer" = false
         AND o."paymentStatus"::text <> 'REFUNDED'
         AND ${NOT_PILOT_CLEANED_SQL}
         AND o."deliveredAt" >= ${w.from} AND o."deliveredAt" <= ${w.to}
         AND oi."isGift" = false
         AND v."isActive" = true AND p."isActive" = true AND p."approvalStatus"::text = 'APPROVED'
         -- Hoa không có chu kỳ dùng hết.
         AND s.slug IS DISTINCT FROM ${FLOWER_STOREFRONT_SLUG}
         AND NOT EXISTS (
           SELECT 1 FROM return_request_items ri JOIN return_requests r ON r.id = ri."returnRequestId"
            WHERE ri."orderItemId" = oi.id AND r.status::text <> 'REJECTED')
         -- Đang đặt định kỳ món này: hàng tự tới, không cần gọi.
         AND NOT EXISTS (
           SELECT 1 FROM subscriptions sb JOIN variations sv ON sv.id = sb."variationId"
            WHERE sb."userId" = o."userId" AND sb.status IN ('ACTIVE', 'PAUSED') AND sv."productId" = v."productId")
       ORDER BY o."deliveredAt" ASC, o.id ASC, oi.id ASC
       LIMIT ${LINE_LIMIT}`;
  }

  /** Mọi đơn còn hiệu lực, có hàng khác ngoài hoa và quà, đặt sau đơn cũ nhất trong danh sách. SĐT so ở mã vì địa chỉ giao lưu nhiều cách viết. */
  private async newerOrders(candidates: readonly CallCandidate[]): Promise<CallOrderRef[]> {
    const since = new Date(Math.min(...candidates.map((c) => c.createdAt.getTime())));
    const users = new Set(candidates.map((c) => c.userId));
    const phones = new Set(candidates.map((c) => c.phone));
    const rows = await this.prisma.$queryRaw<NewerOrderRow[]>`
      SELECT o.id AS "orderId", o."checkoutGroup", o."createdAt", o."userId", o."placedForCustomer" AS assisted,
             o."guestPhone", o."endCustomerKey" AS "endCustomerPhone", o."shippingAddress"->>'phone' AS "shipPhone",
             CASE WHEN o."placedForCustomer" THEN NULL ELSE u.phone END AS "userPhone"
        FROM orders o JOIN users u ON u.id = o."userId"
       WHERE o."createdAt" > ${since}
         AND o.type::text = 'RETAIL'
         AND o.status::text IN ('PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED')
         AND o."paymentStatus"::text <> 'REFUNDED'
         AND ${NOT_PILOT_CLEANED_SQL}
         AND EXISTS (
           SELECT 1 FROM order_items oi
             JOIN variations v ON v.id = oi."variationId"
             JOIN products p ON p.id = v."productId"
             LEFT JOIN storefronts s ON s.id = p."storefrontId"
            WHERE oi."orderId" = o.id AND oi."isGift" = false AND s.slug IS DISTINCT FROM ${FLOWER_STOREFRONT_SLUG})`;
    return rows
      .map(
        (r): CallOrderRef => ({
          orderId: r.orderId,
          checkoutGroup: r.checkoutGroup,
          createdAt: r.createdAt,
          userId: r.assisted ? null : r.userId,
          phones: [r.guestPhone, r.endCustomerPhone, r.shipPhone, r.userPhone].map((p) => normalizeZaloPhone(p)).filter((p): p is string => p !== null),
        }),
      )
      .filter((r) => (r.userId !== null && users.has(r.userId)) || r.phones.some((p) => phones.has(p)));
  }

  /**
   * Id tài khoản và SĐT không được gọi: tắt tin khuyến mãi, từ chối tin Zalo (MSS báo), tài khoản bị khoá hay đang chờ xoá. Khách không đăng nhập từ
   * chối tin Zalo chỉ để lại dấu ở dòng sự kiện của đơn, vì họ không có lựa chọn đã nhớ nào để tắt; bật lại sau đó thì dấu cũ hết hiệu lực.
   */
  private async declined(candidates: readonly CallCandidate[]): Promise<Set<string>> {
    const users = [...new Set(candidates.map((c) => c.userId))];
    const phones = [...new Set(candidates.map((c) => c.phone))];
    const off = Prisma.sql`(u."notifyPromo" = false OR u."notifyOrderZaloSource" = 'mss_opt_out' OR u."isBlocked" = true
      OR EXISTS (SELECT 1 FROM account_deletion_requests d WHERE d."userId" = u.id AND d.status::text = 'PENDING'))`;
    const rows = await this.prisma.$queryRaw<{ userId: string; phone: string | null; guestPhone: string | null }[]>`
      SELECT u.id AS "userId", u.phone, NULL::text AS "guestPhone" FROM users u
       WHERE (u.id = ANY(${users}) OR u.phone = ANY(${phones})) AND ${off}
      UNION
      SELECT o."userId", u.phone, o."guestPhone" FROM orders o JOIN users u ON u.id = o."userId"
       WHERE (o."userId" = ANY(${users}) OR o."guestPhone" = ANY(${phones}) OR u.phone = ANY(${phones}))
         AND (${off} OR EXISTS (
           SELECT 1 FROM mss_order_event_outbox e
            WHERE e."orderId" = o.id AND e."recipientRole" = 'buyer' AND e.status = 'RESULT_SKIPPED' AND e."resultReason" = 'opted_out'
              AND NOT (u."notifyOrderZalo" = true AND u."notifyOrderZaloAt" > COALESCE(e."resultAt", e."createdAt"))))`;
    return new Set(rows.flatMap((r) => [r.userId, normalizeZaloPhone(r.phone), normalizeZaloPhone(r.guestPhone)]).filter((k): k is string => k !== null));
  }

  private async lastViews(orderIds: string[]): Promise<Map<string, { at: string; by: string }>> {
    if (orderIds.length === 0) return new Map();
    const logs = await this.prisma.adminAuditLog.findMany({
      where: { action: REPURCHASE_CALL_PHONE_VIEW_ACTION, targetIds: { hasSome: orderIds } },
      orderBy: { createdAt: 'asc' },
      select: { actorId: true, targetIds: true, createdAt: true },
    });
    const actors = await this.prisma.user.findMany({ where: { id: { in: [...new Set(logs.map((l) => l.actorId))] } }, select: { id: true, fullName: true } });
    const names = new Map(actors.map((a) => [a.id, a.fullName?.trim() || 'Nhân viên']));
    return new Map(logs.flatMap((l) => l.targetIds.map((id) => [id, { at: l.createdAt.toISOString(), by: names.get(l.actorId) ?? 'Nhân viên' }] as const)));
  }
}
