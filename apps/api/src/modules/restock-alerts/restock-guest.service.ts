import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RESTOCK_GUEST_KEEP_DAYS, type RestockGuestResult, type RestockGuestWaitersPage } from '@tubutree/shared-types';
import { hashIp } from '../../common/ip-hash';
import type { Env } from '../../config/env.validation';
import { PrismaService } from '../../prisma/prisma.service';
import { maskPhone } from '../auth/web-login/phone-otp.rules';
import { deepestCategoryTrail } from '../catalog/category-scope';
import { effectiveCategoryIds } from '../catalog/mss-enrichment';
import { MSS_FLAG_KEYS } from '../integrations/mss/mss-flag-keys';
import { SystemConfigService } from '../system-config/system-config.service';
import { RESTOCK_ALERT_ENABLED_KEY, RESTOCK_MAX_PENDING_PER_USER } from './restock-alerts.service';
import { RESTOCK_PLAN_VARIATION_WHERE } from './restock-plan-scope';

export const RESTOCK_GUEST_ENABLED_KEY = 'catalog.restock_guest_enabled';
/** Lượt gửi số mỗi ngày giờ Việt Nam. IP rộng hơn thiết bị vì nhiều thuê bao di động chung một IP; deviceId do máy khách tự chọn nên chỉ là lớp phụ. */
export const RESTOCK_GUEST_IP_DAILY_CAP = 20;
export const RESTOCK_GUEST_DEVICE_DAILY_CAP = 10;
export const RESTOCK_GUEST_WAITERS_PAGE = 50;
export const RESTOCK_GUEST_LIMIT = 'RESTOCK_GUEST_LIMIT';
/** Một câu cho ô bẫy, trần IP và trần thiết bị: không lộ lớp nào đã chặn. */
export const RESTOCK_GUEST_LIMIT_MESSAGE = 'Hiện chưa nhận thêm được số. Bạn đăng nhập để chờ hàng, hoặc thử lại vào ngày mai nhé.';

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
const CONVERT_USERS_PER_RUN = 200;

export interface RestockGuestMeta {
  deviceId: string;
  /** IP đã gom như throttle (IPv4, IPv6 theo /64). */
  ip: string;
}

/** Phần thêm vào `GET /restock-alerts` khi khách để lại số được ở sản phẩm này. */
export interface RestockGuestStatus {
  guestEnabled: true;
  /** Nhóm hàng để hỏi món thay; GET /products/:slug cố ý không trả danh mục. null khi sản phẩm chưa gắn nhóm nào còn tồn tại. */
  guestCategoryId: string | null;
}

/** Ngày giờ Việt Nam dạng `Date` nửa đêm UTC, khớp cột DATE. */
const vnDay = (now: Date): Date => new Date(Math.floor((now.getTime() + VN_OFFSET_MS) / DAY_MS) * DAY_MS);
const keepFrom = (now: Date): Date => new Date(now.getTime() - RESTOCK_GUEST_KEEP_DAYS * DAY_MS);

/**
 * Khách chưa đăng nhập để lại số điện thoại ở món hết hàng (cờ catalog.restock_guest_enabled, chỉ có tác dụng khi catalog.restock_alert_enabled
 * bật). Chỉ ghi nhu cầu để kho quyết nhập hàng: lớp này không gửi tin nào. Không ghi số vào log, lỗi hay phản hồi.
 */
@Injectable()
export class RestockGuestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly env: ConfigService<Env, true>,
  ) {}

  async enabled(): Promise<boolean> {
    const [guest, alerts] = await Promise.all([
      this.config.get<unknown>(RESTOCK_GUEST_ENABLED_KEY, false),
      this.config.get<unknown>(RESTOCK_ALERT_ENABLED_KEY, false),
    ]);
    return guest === true && alerts === true;
  }

  /** Chỉ hàng kho Tubu: hàng gian hàng đối tác không có trong Kế hoạch nhập hàng nên nhận số ở đó thì không ai thấy. */
  async forProduct(productId: string): Promise<RestockGuestStatus | null> {
    if (!(await this.enabled())) return null;
    const hit = await this.prisma.variation.findFirst({
      where: { ...RESTOCK_PLAN_VARIATION_WHERE, productId },
      select: { product: { select: { categoryIds: true, mssEnrichment: { select: { state: true, categoryOverride: true, categoryIds: true } } } } },
    });
    if (!hit) return null;
    // Cùng luật danh mục với bộ lọc `category` của GET /products, nơi trang hỏi món thay.
    const mssOn = (await this.config.get<unknown>(MSS_FLAG_KEYS.catalogEnrichment, false)) === true;
    const ids = mssOn ? effectiveCategoryIds(hit.product) : hit.product.categoryIds;
    return { guestEnabled: true, guestCategoryId: await this.leafCategory(ids) };
  }

  /** Nhóm sát nhất: bỏ id đã xoá và nhóm là cha của một nhóm khác cũng được gán, rồi lấy theo thứ tự gán. */
  private async leafCategory(ids: string[]): Promise<string | null> {
    if (ids.length === 0) return null;
    const rows = await this.prisma.category.findMany({ where: { id: { in: ids } }, select: { id: true, parentId: true } });
    const parents = new Set(rows.map((r) => r.parentId));
    return ids.find((id) => rows.some((r) => r.id === id) && !parents.has(id)) ?? null;
  }

  /**
   * Phản hồi giống hệt nhau khi số mới, số đã có và số đã chờ đủ `RESTOCK_MAX_PENDING_PER_USER` món. Lượt gửi luôn được đếm trước khi xét số,
   * nên trần cũng không cho biết số đã đăng ký hay chưa.
   */
  async register(
    meta: RestockGuestMeta,
    input: { variationId: string; phone: string; consentVersion: string; website?: string },
    now = new Date(),
  ): Promise<RestockGuestResult> {
    if (!(await this.enabled())) throw new NotFoundException('Tính năng báo hàng về chưa mở.');
    if ((input.website ?? '').trim() !== '') throw this.limited();
    const variation = await this.prisma.variation.findFirst({ where: { ...RESTOCK_PLAN_VARIATION_WHERE, id: input.variationId }, select: { stock: true } });
    if (!variation) throw new NotFoundException('Không tìm thấy sản phẩm này hoặc sản phẩm đã ngừng bán.');
    if (variation.stock > 0) throw new ConflictException('Sản phẩm đang có hàng, bạn đặt mua được ngay.');

    await this.spend(meta, now);
    const { phone, variationId, consentVersion } = input;
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`restock-guest:${phone}`}))`;
      if ((await tx.restockGuestAlert.count({ where: { phone, restockedAt: null } })) >= RESTOCK_MAX_PENDING_PER_USER) return;
      // Hàng đã về một lần rồi lại hết: khách vừa đồng ý lại, nên chờ đợt mới với ngày giữ mới. Dòng còn chờ thì giữ nguyên ngày cũ.
      const again = await tx.restockGuestAlert.updateMany({
        where: { phone, variationId, restockedAt: { not: null } },
        data: { restockedAt: null, createdAt: now, consentVersion },
      });
      if (again.count > 0) return;
      await tx.restockGuestAlert.createMany({ data: [{ phone, variationId, consentVersion, createdAt: now }], skipDuplicates: true });
    });
    return { ok: true };
  }

  private limited(): ForbiddenException {
    return new ForbiddenException({ statusCode: 403, error: 'Forbidden', code: RESTOCK_GUEST_LIMIT, message: RESTOCK_GUEST_LIMIT_MESSAGE });
  }

  /** Cộng một lượt cho IP và thiết bị trong một giao dịch; chạm trần nào thì cả hai không đổi. Luôn IP trước, thiết bị sau. */
  private async spend(meta: RestockGuestMeta, now: Date): Promise<void> {
    const secret = this.env.get('JWT_ACCESS_SECRET', { infer: true });
    const day = vnDay(now);
    const keys = [
      { key: `ip:${hashIp(meta.ip, secret, 'restock-guest-ip')}`, cap: RESTOCK_GUEST_IP_DAILY_CAP },
      { key: `dev:${hashIp(meta.deviceId, secret, 'restock-guest-device')}`, cap: RESTOCK_GUEST_DEVICE_DAILY_CAP },
    ];
    await this.prisma.$transaction(async (tx) => {
      for (const { key, cap } of keys) {
        const n = await tx.$executeRaw`
          INSERT INTO "restock_guest_counters" ("key", "dayKey", "count") VALUES (${key}, ${day}::date, 1)
          ON CONFLICT ("key", "dayKey") DO UPDATE SET "count" = "restock_guest_counters"."count" + 1
           WHERE "restock_guest_counters"."count" < ${cap}`;
        if (n === 0) throw this.limited();
      }
    });
  }

  /** Số người chờ theo biến thể; null khi cờ tắt để Kế hoạch nhập hàng y như cũ. */
  async waitingCounts(now = new Date()): Promise<Map<string, number> | null> {
    if (!(await this.enabled())) return null;
    const rows = await this.prisma.restockGuestAlert.groupBy({ by: ['variationId'], where: { restockedAt: null, createdAt: { gt: keepFrom(now) } }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.variationId, r._count._all]));
  }

  async waiters(variationId: string, cursor?: string, now = new Date()): Promise<RestockGuestWaitersPage> {
    if (!(await this.enabled())) throw new NotFoundException('Tính năng khách để lại số chưa mở.');
    const where = { variationId, restockedAt: null, createdAt: { gt: keepFrom(now) } };
    const [total, rows] = await Promise.all([
      this.prisma.restockGuestAlert.count({ where }),
      this.prisma.restockGuestAlert.findMany({
        // Mốc trang so bằng id, không dùng `cursor` của Prisma: dòng làm mốc có thể đã được chuyển hay xoá giữa hai trang.
        where: cursor ? { ...where, id: { gt: cursor } } : where,
        orderBy: { id: 'asc' },
        take: RESTOCK_GUEST_WAITERS_PAGE + 1,
        select: { id: true, phone: true, createdAt: true },
      }),
    ]);
    const page = rows.slice(0, RESTOCK_GUEST_WAITERS_PAGE);
    return {
      variationId,
      total,
      items: page.map((r) => ({ phoneMasked: maskPhone(r.phone), createdAt: r.createdAt.toISOString() })),
      nextCursor: rows.length > page.length ? page[page.length - 1]!.id : null,
    };
  }

  /**
   * Chuyển số đã để lại thành đăng ký thường của tài khoản vừa xác minh đúng số đó. Chỉ khi lần xác minh (`phoneVerifiedAt`) đến SAU lúc để lại số:
   * người khác gõ hộ một số đã có tài khoản thì tài khoản đó không tự nhận đăng ký nào cho tới khi chính chủ xác minh lại số.
   * Quét theo `users` thay vì gắn vào từng đường đăng nhập (Zalo, OTP, gắn số, gộp tài khoản) để không đường nào bị sót.
   */
  async convertVerified(now = new Date()): Promise<number> {
    if (!(await this.enabled())) return 0;
    const users = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT DISTINCT u."id"
        FROM "restock_guest_alerts" g
        JOIN "users" u ON u."phone" = g."phone"
       WHERE u."phoneVerifiedAt" >= g."createdAt" AND u."mergedIntoId" IS NULL AND NOT u."isBlocked" AND g."createdAt" > ${keepFrom(now)}
       LIMIT ${CONVERT_USERS_PER_RUN}`;
    let moved = 0;
    for (const { id: userId } of users) {
      moved += await this.prisma.$transaction(async (tx) => {
        // Cùng khoá với RestockAlertsService.subscribe và gộp tài khoản, lấy trước mọi khoá dòng.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`restock-sub:${userId}`}))`;
        // Xoá tài khoản khoá `users` rồi mới xoá số: giữ cùng chiều, không thì khoá ngoại của câu chèn bên dưới gây 40P01.
        await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR KEY SHARE`;
        const taken = await tx.$queryRaw<Array<{ variationId: string; createdAt: Date }>>`
          DELETE FROM "restock_guest_alerts" g USING "users" u
           WHERE u."id" = ${userId} AND u."phone" = g."phone" AND u."phoneVerifiedAt" >= g."createdAt"
             AND u."mergedIntoId" IS NULL AND NOT u."isBlocked" AND g."createdAt" > ${keepFrom(now)}
          RETURNING g."variationId", g."createdAt"`;
        if (taken.length === 0) return 0;
        const have = await tx.restockAlert.findMany({
          where: { userId, OR: [{ notifiedAt: null }, { variationId: { in: taken.map((t) => t.variationId) } }] },
          select: { variationId: true, notifiedAt: true },
        });
        const pending = new Set(have.filter((a) => a.notifiedAt === null).map((a) => a.variationId));
        // Khách được hứa MỘT tin: món tài khoản đã được báo sau ngày để lại số thì không chờ lại.
        const told = (t: { variationId: string; createdAt: Date }) =>
          have.some((a) => a.variationId === t.variationId && a.notifiedAt !== null && a.notifiedAt >= t.createdAt);
        // Cùng trần với subscribe: số người khác gõ hộ không được chiếm hết suất chờ của chính chủ. Phần dư bỏ hẳn, dòng khách đã xoá ở trên.
        const data = taken
          .filter((t) => !pending.has(t.variationId) && !told(t))
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .slice(0, Math.max(0, RESTOCK_MAX_PENDING_PER_USER - pending.size))
          .map((t) => ({ userId, ...t }));
        const { count } = await tx.restockAlert.createMany({ data, skipDuplicates: true });
        return count;
      });
    }
    return moved;
  }

  /** Đóng lượt chờ của món đã có hàng để kho không nhập dư cho người chờ cũ. Chạy cả khi cờ tắt, không thì bật lại sẽ đếm nhầm đợt trước. */
  async markRestocked(now = new Date()): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE "restock_guest_alerts" g SET "restockedAt" = ${now}
        FROM "variations" v
       WHERE v."id" = g."variationId" AND v."stock" > 0 AND g."restockedAt" IS NULL`;
  }

  /** Chạy cả khi cờ tắt: hạn giữ số là lời hứa với khách. */
  async purgeExpired(now = new Date()): Promise<number> {
    const { count } = await this.prisma.restockGuestAlert.deleteMany({ where: { createdAt: { lte: keepFrom(now) } } });
    await this.prisma.restockGuestCounter.deleteMany({ where: { dayKey: { lt: new Date(vnDay(now).getTime() - DAY_MS) } } });
    return count;
  }
}
