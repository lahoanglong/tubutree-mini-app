import { HttpException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import type { ZaloService } from '../../src/modules/auth/zalo.service';
import type { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import type { Env } from '../../src/config/env.validation';
import type { SessionStateService } from '../../src/modules/auth/session-state.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { VouchersService } from '../../src/modules/vouchers/vouchers.service';
import { applyWalletDelta } from '../../src/modules/wallet/wallet-ledger.service';
import { findPointsLotDrift } from '../../src/modules/loyalty/points-reconcile';
import { AccountMergeService, type MergePreview } from '../../src/modules/admin/account-merge/account-merge.service';
import { snapshotSql, type SnapshotRow } from '../../src/modules/admin/account-merge/account-merge.registry';
import { createOrder, createUser, randCode, warmPool } from './helpers';

const DAY = 864e5;

/**
 * W81-04: admin gộp tài khoản Email vào tài khoản Zalo (ca ZALO_LINK_CONFLICT). Chạy trên Postgres thật vì phần cần chứng minh
 * là: xem trước không ghi gì, gộp chuyển đúng các dòng xem trước đã liệt kê, điểm không sinh/mất (sổ khớp số dư, lô giữ hạn),
 * bấm lại không làm gì, hai admin bấm cùng lúc chỉ một lần gộp, và không có tin nào gửi cho khách.
 */
describe('Admin gộp tài khoản Email vào tài khoản Zalo (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let auth: AuthService;
  let merges: AccountMergeService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const invalidate = jest.fn();
  const touched: string[] = [];
  let adminId = '';

  const newEmail = () => `it-w81m-${randCode(10).toLowerCase()}@example.com`;
  const codeOf = (e: unknown) => (e instanceof HttpException ? (e.getResponse() as { code?: string }).code : undefined);
  const statusOf = (e: unknown) => (e instanceof HttpException ? e.getStatus() : undefined);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [SystemConfigService, VouchersService, { provide: NotificationsService, useValue: { notify, notifySafe: notify } }],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    const cfg: Record<string, unknown> = { JWT_ACCESS_SECRET: 'it-secret-w81-04', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 };
    const config = { get: (k: string) => cfg[k] } as unknown as ConfigService<Env, true>;
    const zalo = {
      exchangeOAuthCode: async (code: string) => code,
      getUserInfo: async (accessToken: string) => ({ zaloId: accessToken, name: 'Zalo IT' }),
      resolvePhoneNumber: async () => null,
    } as unknown as ZaloService;
    const rbac = { applyGrants: async <T>(u: T) => u } as unknown as RbacService;
    auth = new AuthService(prisma, new JwtService(), config, zalo, rbac, undefined, moduleRef.get(VouchersService));
    merges = new AccountMergeService(prisma, { invalidate } as unknown as SessionStateService, moduleRef.get(SystemConfigService));
    adminId = (await createUser(prisma, { role: 'ADMIN', zaloId: `zalo_admin_${randCode(8)}` })).id;
  });

  afterEach(async () => {
    expect(await findPointsLotDrift(prisma, touched)).toEqual([]);
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  /** Lô điểm (CONVERTED không hạn): dòng sổ cộng đúng cột số dư của lô, khớp sổ. */
  async function lot(userId: string, points: number, lot: 'STANDARD' | 'CONVERTED' | 'MARKETPLACE', expiresAt: Date | null) {
    const col = lot === 'STANDARD' ? 'pointsBalance' : lot === 'CONVERTED' ? 'pointsConvertedBalance' : 'pointsMarketplaceBalance';
    const [row] = await prisma.$transaction([
      prisma.pointsTransaction.create({ data: { userId, delta: points, lot, reason: `IT_W81M_${randCode(6)}`, refType: 'GAME', expiresAt } }),
      prisma.user.update({ where: { id: userId }, data: { [col]: { increment: points } } }),
    ]);
    return row;
  }

  async function personalVoucher(userId: string, reason: string) {
    return prisma.coupon.create({
      data: {
        code: `${reason}-${userId}-${randCode(4)}`.toUpperCase(),
        type: 'AMOUNT',
        value: 20_000,
        startAt: new Date(),
        endAt: new Date(Date.now() + 30 * DAY),
        usageLimit: 1,
        perUserLimit: 1,
        scope: 'USER_GROUP',
        scopeMeta: { userId, reason },
      },
    });
  }

  /**
   * Ca đầy đủ: tài khoản Email (đơn, địa chỉ, ba lô điểm, ví, voucher riêng + chào mừng, phiên khách đã gộp vào nó, SĐT tự gõ)
   * thử gắn Zalo của một tài khoản Zalo (có đơn, điểm, voucher chào mừng) → sổ admin có ZALO_LINK_CONFLICT ở cả hai.
   */
  async function conflictCase(opts: { conflict?: boolean } = {}) {
    const email = newEmail();
    const login = await auth.loginWithVerifiedEmail(email);
    const sourceId = login.user.id;
    const zaloId = `${Date.now()}${randCode(8)}`;
    const target = await createUser(prisma, { zaloId, fullName: null });
    touched.push(sourceId, target.id);
    await prisma.user.update({ where: { id: sourceId }, data: { fullName: 'Khach Email' } });

    const srcOrders = [await createOrder(prisma, { userId: sourceId }), await createOrder(prisma, { userId: sourceId, status: 'DELIVERED' })];
    const tgtOrder = await createOrder(prisma, { userId: target.id });
    await prisma.address.create({
      data: { userId: sourceId, recipient: 'Khach Email', phone: '0911111111', province: 'HCM', district: 'Q1', ward: 'P1', street: '1 Le Loi', provinceCode: '79', districtCode: '760', wardCode: '26734', isDefault: true },
    });
    const srcLots = [
      await lot(sourceId, 120, 'STANDARD', new Date(Date.now() + 90 * DAY)),
      await lot(sourceId, 30, 'CONVERTED', null),
      await lot(sourceId, 15, 'MARKETPLACE', new Date(Date.now() + 40 * DAY)),
    ];
    await lot(target.id, 50, 'STANDARD', new Date(Date.now() + 200 * DAY));
    await prisma.$transaction((tx) =>
      applyWalletDelta(tx, { userId: sourceId, delta: 25_000, type: 'ADJUST', refType: 'IT', refId: `it-${randCode(6)}`, reason: 'IT' }),
    );
    const gift = await personalVoucher(sourceId, 'GIFT');
    const srcWelcome = await personalVoucher(sourceId, 'WELCOME');
    await personalVoucher(target.id, 'WELCOME');
    await prisma.user.update({
      where: { id: sourceId },
      data: { phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, phoneVerifiedAt: null, email },
    });
    const guest = await createUser(prisma, { zaloId: `guest_h_${randCode(10)}_merged_1`, mergedIntoId: sourceId });

    if (opts.conflict !== false) {
      await expect(auth.linkZaloToEmailAccount(sourceId, zaloId, 'verifier')).rejects.toBeInstanceOf(HttpException);
    }
    return { email, sourceId, targetId: target.id, srcOrders, tgtOrder, srcLots, gift, srcWelcome, guest };
  }

  /** Mọi dòng của hai tài khoản theo sổ bảng, cộng dòng users của hai bên và sổ admin: chứng minh "không ghi gì". */
  async function fingerprint(sourceId: string, targetId: string) {
    const rows = await prisma.$queryRaw<SnapshotRow[]>(snapshotSql(sourceId, targetId));
    const users = await prisma.$queryRaw<{ h: string }[]>`SELECT md5(u::text) AS "h" FROM "users" u WHERE u."id" IN (${sourceId}, ${targetId}) ORDER BY u."id"`;
    const events = await prisma.userAdminEvent.count({ where: { userId: { in: [sourceId, targetId] } } });
    return JSON.stringify({ rows: rows.map((r) => `${r.t}:${r.k}:${r.o}:${r.h}`).sort(), users, events });
  }

  const listOf = (p: MergePreview, table: string) => p.tables.find((t) => t.table === table);

  it('xem trước: liệt kê đúng dòng sẽ chuyển và số dư sau gộp, không ghi gì; hai lần xem cho cùng mã', async () => {
    const c = await conflictCase();
    const before = await fingerprint(c.sourceId, c.targetId);

    const p1 = await merges.preview(c.sourceId, c.targetId);
    const p2 = await merges.preview(c.sourceId, c.targetId);

    expect(await fingerprint(c.sourceId, c.targetId)).toBe(before);
    expect(p1.status).toBe('READY');
    expect(p1.blockers).toEqual([]);
    expect(p1.planHash).toMatch(/^[0-9a-f]{32}$/);
    expect(p2.planHash).toBe(p1.planHash);
    expect(listOf(p1, 'orders')?.moved).toEqual(c.srcOrders.map((o) => o.id).sort());
    expect(listOf(p1, 'points_transactions')?.moved).toEqual(expect.arrayContaining(c.srcLots.map((l) => l.id)));
    expect(listOf(p1, 'coupons')?.moved).toEqual([c.gift.id]);
    // Đích đã có voucher chào mừng: voucher chào mừng của tài khoản Email ở lại.
    expect(listOf(p1, 'coupons')?.stayed).toEqual([c.srcWelcome.id]);
    expect(listOf(p1, 'users:merged')?.moved).toEqual([c.guest.id]);
    expect(listOf(p1, 'wallet_transactions')?.created).toHaveLength(2);
    expect(p1.balances?.after.target).toMatchObject({ pointsBalance: 170, pointsConvertedBalance: 30, pointsMarketplaceBalance: 15, walletBalance: 25_000 });
    expect(p1.balances?.after.source).toMatchObject({ pointsBalance: 0, pointsConvertedBalance: 0, pointsMarketplaceBalance: 0, walletBalance: 0 });
    expect(p1.profileFilled).toEqual(expect.arrayContaining(['fullName', 'email', 'phone']));
  });

  it('gộp: chuyển đơn, lô điểm (giữ hạn), ví, voucher; email vào thẳng tài khoản Zalo; sổ admin ghi số trước/sau; không nhắn khách', async () => {
    const c = await conflictCase();
    const srcPhone = (await prisma.user.findUniqueOrThrow({ where: { id: c.sourceId } })).phone;
    await prisma.cart.create({ data: { userId: c.sourceId } });
    const p = await merges.preview(c.sourceId, c.targetId);
    notify.mockClear();
    const logsBefore = await prisma.notificationLog.count({ where: { userId: { in: [c.sourceId, c.targetId] } } });

    const out = await merges.merge(adminId, { sourceId: c.sourceId, targetId: c.targetId, planHash: p.planHash!, confirm: 'gộp' });

    expect(out).toMatchObject({ status: 'MERGED', planHash: p.planHash });
    const [src, tgt] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: c.sourceId } }),
      prisma.user.findUniqueOrThrow({ where: { id: c.targetId } }),
    ]);
    expect(src.mergedIntoId).toBe(c.targetId);
    expect(src.zaloId?.startsWith('email_')).toBe(true);
    expect(src.phone).toBeNull();
    expect(src.sessionsRevokedAt).not.toBeNull();
    expect(tgt).toMatchObject({
      pointsBalance: 170,
      pointsConvertedBalance: 30,
      pointsMarketplaceBalance: 15,
      walletBalance: 25_000,
      phone: srcPhone,
      fullName: 'Khach Email',
      email: c.email,
    });
    expect(await prisma.order.count({ where: { id: { in: c.srcOrders.map((o) => o.id) }, userId: c.targetId } })).toBe(2);
    for (const l of c.srcLots) {
      const row = await prisma.pointsTransaction.findUniqueOrThrow({ where: { id: l.id } });
      expect(row).toMatchObject({ userId: c.targetId, lot: l.lot, delta: l.delta });
      expect(row.expiresAt?.getTime() ?? null).toBe(l.expiresAt?.getTime() ?? null);
    }
    const gift = await prisma.coupon.findUniqueOrThrow({ where: { id: c.gift.id } });
    expect((gift.scopeMeta as { userId: string }).userId).toBe(c.targetId);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: c.guest.id } })).mergedIntoId).toBe(c.targetId);
    expect(await prisma.address.count({ where: { userId: c.targetId } })).toBe(1);
    // Giỏ chuyển sang là giỏ "mới cập nhật" của đích: không được thành lý do cho tin nhắc giỏ bỏ quên vài giờ sau.
    const cart = await prisma.cart.findUniqueOrThrow({ where: { userId: c.targetId } });
    expect(cart.abandonRemindedAt).not.toBeNull();
    expect(cart.abandonRemindedAt!.getTime()).toBeGreaterThanOrEqual(cart.updatedAt.getTime());

    // Mã email vào thẳng tài khoản Zalo; dòng Email không tự đăng nhập được nữa.
    const relogin = await auth.loginWithVerifiedEmail(c.email);
    expect(relogin.user.id).toBe(c.targetId);
    expect(invalidate).toHaveBeenCalledWith(c.sourceId);

    const events = await prisma.userAdminEvent.findMany({ where: { kind: 'ACCOUNT_MERGED', userId: { in: [c.sourceId, c.targetId] } } });
    expect(events).toHaveLength(2);
    for (const e of events) {
      expect(e.actorId).toBe(adminId);
      expect(JSON.parse(e.fromValue!)).toHaveProperty('balances');
      expect(JSON.parse(e.toValue!)).toHaveProperty('balances');
      expect(e.reason).toContain(p.planHash!);
    }
    expect(JSON.parse(events.find((e) => e.userId === c.sourceId)!.fromValue!).rows.orders).toBe(2);
    expect(notify).not.toHaveBeenCalled();
    expect(await prisma.notificationLog.count({ where: { userId: { in: [c.sourceId, c.targetId] } } })).toBe(logsBefore);
    expect((await merges.listCases()).some((x) => x.sourceId === c.sourceId)).toBe(false);
  });

  it('bấm "Gộp" lần hai: không làm gì', async () => {
    const c = await conflictCase();
    const p = await merges.preview(c.sourceId, c.targetId);
    await merges.merge(adminId, { sourceId: c.sourceId, targetId: c.targetId, planHash: p.planHash!, confirm: 'GOP' });
    const after = await fingerprint(c.sourceId, c.targetId);

    const again = await merges.merge(adminId, { sourceId: c.sourceId, targetId: c.targetId, planHash: p.planHash!, confirm: 'GOP' });

    expect(again.status).toBe('ALREADY_MERGED');
    expect(await fingerprint(c.sourceId, c.targetId)).toBe(after);
    expect((await merges.preview(c.sourceId, c.targetId)).status).toBe('ALREADY_MERGED');
  });

  it('hai admin bấm cùng lúc: đúng một lần gộp, số dư không nhân đôi', async () => {
    const c = await conflictCase();
    const p = await merges.preview(c.sourceId, c.targetId);
    const otherAdmin = (await createUser(prisma, { role: 'ADMIN', zaloId: `zalo_admin_${randCode(8)}` })).id;

    const results = await Promise.allSettled([
      merges.merge(adminId, { sourceId: c.sourceId, targetId: c.targetId, planHash: p.planHash!, confirm: 'GOP' }),
      merges.merge(otherAdmin, { sourceId: c.sourceId, targetId: c.targetId, planHash: p.planHash!, confirm: 'GOP' }),
    ]);

    const merged = results.filter((r) => r.status === 'fulfilled' && r.value.status === 'MERGED');
    expect(merged).toHaveLength(1);
    for (const r of results) {
      if (r.status === 'fulfilled') expect(['MERGED', 'ALREADY_MERGED']).toContain(r.value.status);
      else expect(statusOf(r.reason)).toBe(503);
    }
    expect(await prisma.userAdminEvent.count({ where: { kind: 'ACCOUNT_MERGED', userId: { in: [c.sourceId, c.targetId] } } })).toBe(2);
    const tgt = await prisma.user.findUniqueOrThrow({ where: { id: c.targetId } });
    expect(tgt).toMatchObject({ pointsBalance: 170, pointsConvertedBalance: 30, pointsMarketplaceBalance: 15, walletBalance: 25_000 });
    expect(await prisma.walletTransaction.count({ where: { userId: c.targetId, type: 'MERGE_IN' } })).toBe(1);
  });

  it('dữ liệu đổi sau lúc xem trước: từ chối gộp, không đổi gì', async () => {
    const c = await conflictCase();
    const p = await merges.preview(c.sourceId, c.targetId);
    const late = await createOrder(prisma, { userId: c.sourceId });
    const before = await fingerprint(c.sourceId, c.targetId);

    const err = await merges.merge(adminId, { sourceId: c.sourceId, targetId: c.targetId, planHash: p.planHash!, confirm: 'GOP' }).catch((e) => e);

    expect(codeOf(err)).toBe('ACCOUNT_MERGE_PLAN_CHANGED');
    expect(await fingerprint(c.sourceId, c.targetId)).toBe(before);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: late.id } })).userId).toBe(c.sourceId);
  });

  it('sai chữ xác nhận: 400, không chạm DB', async () => {
    const c = await conflictCase();
    const p = await merges.preview(c.sourceId, c.targetId);
    const before = await fingerprint(c.sourceId, c.targetId);
    const err = await merges.merge(adminId, { sourceId: c.sourceId, targetId: c.targetId, planHash: p.planHash!, confirm: 'ok' }).catch((e) => e);
    expect(statusOf(err)).toBe(400);
    expect(await fingerprint(c.sourceId, c.targetId)).toBe(before);
  });

  it('không có ca xung đột giữa hai tài khoản: chặn, kể cả khi gọi thẳng API', async () => {
    const c = await conflictCase({ conflict: false });
    const p = await merges.preview(c.sourceId, c.targetId);
    expect(p.status).toBe('BLOCKED');
    expect(p.blockers.map((b) => b.code)).toContain('NO_CONFLICT_CASE');
    const err = await merges
      .merge(adminId, { sourceId: c.sourceId, targetId: c.targetId, planHash: 'a'.repeat(32), confirm: 'GOP' })
      .catch((e) => e);
    expect(codeOf(err)).toBe('ACCOUNT_MERGE_BLOCKED');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: c.sourceId } })).mergedIntoId).toBeNull();
  });

  it('tài khoản Email là CTV: chặn', async () => {
    const c = await conflictCase();
    await prisma.user.update({ where: { id: c.sourceId }, data: { role: 'AFFILIATE' } });
    const p = await merges.preview(c.sourceId, c.targetId);
    expect(p.status).toBe('BLOCKED');
    expect(p.blockers.map((b) => b.code)).toContain('SOURCE_SELLER');
  });

  // Sau gộp, đơn của tài khoản Email thuộc chính CTV giới thiệu nó; reverseCommissionsForOrder bỏ qua đơn tự giới thiệu, nên huỷ/trả
  // đơn đó không còn thu hồi hoa hồng.
  it.each([
    ['PENDING', true],
    ['PAID', true],
    ['REJECTED', false],
  ] as const)('tài khoản Zalo là CTV, có hoa hồng %s trên đơn của tài khoản Email: chặn = %s', async (status, blocked) => {
    const c = await conflictCase();
    await prisma.user.update({ where: { id: c.targetId }, data: { role: 'AFFILIATE' } });
    const order = await createOrder(prisma, { userId: c.sourceId, referrerUserId: c.targetId });
    await prisma.commission.create({
      data: { affiliateUserId: c.targetId, orderId: order.id, orderTotal: order.total, commissionableTotal: order.total, rate: 10, amount: 10_000, status },
    });
    const before = await fingerprint(c.sourceId, c.targetId);

    const p = await merges.preview(c.sourceId, c.targetId);

    if (!blocked) {
      expect(p.blockers.map((b) => b.code)).not.toContain('TARGET_COMMISSION_ON_SOURCE_ORDER');
      return;
    }
    expect(p.status).toBe('BLOCKED');
    expect(p.blockers.map((b) => b.code)).toEqual(['TARGET_COMMISSION_ON_SOURCE_ORDER']);
    const err = await merges
      .merge(adminId, { sourceId: c.sourceId, targetId: c.targetId, planHash: 'a'.repeat(32), confirm: 'GOP' })
      .catch((e) => e);
    expect(codeOf(err)).toBe('ACCOUNT_MERGE_BLOCKED');
    expect(await fingerprint(c.sourceId, c.targetId)).toBe(before);
  });

  it.each([
    ['tài khoản Email được tài khoản Zalo giới thiệu', 'SOURCE_BY_TARGET'],
    ['tài khoản Zalo được tài khoản Email giới thiệu', 'TARGET_BY_SOURCE'],
    ['tài khoản Zalo được phiên khách đã gộp vào tài khoản Email giới thiệu', 'TARGET_BY_SOURCE_GUEST'],
  ] as const)('%s: gộp là tự giới thiệu (thu thưởng, có tin báo) nên chặn, không đổi gì', async (_name, shape) => {
    const c = await conflictCase();
    if (shape === 'SOURCE_BY_TARGET') await prisma.user.update({ where: { id: c.sourceId }, data: { referredById: c.targetId } });
    if (shape === 'TARGET_BY_SOURCE') await prisma.user.update({ where: { id: c.targetId }, data: { referredById: c.sourceId } });
    if (shape === 'TARGET_BY_SOURCE_GUEST') await prisma.user.update({ where: { id: c.targetId }, data: { referredById: c.guest.id } });
    const before = await fingerprint(c.sourceId, c.targetId);
    notify.mockClear();

    const p = await merges.preview(c.sourceId, c.targetId);
    const err = await merges
      .merge(adminId, { sourceId: c.sourceId, targetId: c.targetId, planHash: 'a'.repeat(32), confirm: 'GOP' })
      .catch((e) => e);

    expect(p.status).toBe('BLOCKED');
    expect(p.blockers.map((b) => b.code)).toEqual(['REFERRAL_SELF']);
    expect(codeOf(err)).toBe('ACCOUNT_MERGE_BLOCKED');
    expect(await fingerprint(c.sourceId, c.targetId)).toBe(before);
    expect(notify).not.toHaveBeenCalled();
  });

  it('tài khoản Email mời X, X mời tài khoản Zalo: gộp tạo vòng, cắt liên kết của X kèm thu thưởng nên chặn, không đổi gì', async () => {
    const c = await conflictCase();
    const x = await createUser(prisma, { zaloId: `${Date.now()}${randCode(8)}`, referredById: c.sourceId });
    touched.push(x.id);
    await prisma.user.update({ where: { id: c.targetId }, data: { referredById: x.id } });
    const before = await fingerprint(c.sourceId, c.targetId);
    notify.mockClear();

    const p = await merges.preview(c.sourceId, c.targetId);

    expect(p.status).toBe('BLOCKED');
    expect(p.blockers.map((b) => b.code)).toEqual(['REFERRAL_CUT']);
    expect(await fingerprint(c.sourceId, c.targetId)).toBe(before);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: x.id } })).referredById).toBe(c.sourceId);
    expect(notify).not.toHaveBeenCalled();
  });

  it('lượt tiêu cũ của tài khoản Zalo sẽ ăn vào lô cũ hơn của tài khoản Email làm điểm hết hạn sớm: chặn, không đổi gì', async () => {
    const c = await conflictCase();
    const at = (days: number) => new Date(Date.now() + days * DAY);
    await prisma.$transaction([
      prisma.pointsTransaction.create({
        data: { userId: c.sourceId, delta: 100, lot: 'STANDARD', reason: `IT_W81M_${randCode(6)}`, refType: 'GAME', expiresAt: at(120), createdAt: at(-90) },
      }),
      prisma.user.update({ where: { id: c.sourceId }, data: { pointsBalance: { increment: 100 } } }),
      prisma.pointsTransaction.create({
        data: { userId: c.targetId, delta: 100, lot: 'STANDARD', reason: `IT_W81M_${randCode(6)}`, refType: 'GAME', expiresAt: at(5), createdAt: at(-60) },
      }),
      prisma.pointsTransaction.create({
        data: { userId: c.targetId, delta: -100, lot: 'STANDARD', reason: `IT_W81M_SPEND_${randCode(6)}`, refType: 'GAME', createdAt: at(-30) },
      }),
    ]);
    const before = await fingerprint(c.sourceId, c.targetId);

    const p = await merges.preview(c.sourceId, c.targetId);

    expect(p.status).toBe('BLOCKED');
    expect(p.blockers.map((b) => b.code)).toEqual(['POINTS_EXPIRY_SHIFT']);
    expect(p.blockers[0]!.message).toContain('100');
    expect(await fingerprint(c.sourceId, c.targetId)).toBe(before);
  });

  it('thưởng giới thiệu đơn thứ 2 của tài khoản Email còn thu hồi được (đơn còn trong hạn đổi/trả): chặn; hết hạn đổi/trả thì gộp được', async () => {
    const c = await conflictCase();
    const referrer = await createUser(prisma, { zaloId: `${Date.now()}${randCode(8)}` });
    touched.push(referrer.id);
    await prisma.user.update({ where: { id: c.sourceId }, data: { referredById: referrer.id } });
    await prisma.$transaction([
      prisma.pointsTransaction.create({
        data: {
          userId: referrer.id,
          delta: 50,
          lot: 'STANDARD',
          reason: `REFERRAL_ORDER2:${c.sourceId}`,
          refType: 'REFERRAL',
          refId: `${c.srcOrders[0]!.id}:${c.srcOrders[1]!.id}`,
          expiresAt: new Date(Date.now() + 90 * DAY),
        },
      }),
      prisma.user.update({ where: { id: referrer.id }, data: { pointsBalance: { increment: 50 } } }),
    ]);

    const open = await merges.preview(c.sourceId, c.targetId);
    expect(open.status).toBe('BLOCKED');
    expect(open.blockers.map((b) => b.code)).toEqual(['REFERRAL_REWARD_OPEN']);

    const old = new Date(Date.now() - 30 * DAY);
    await prisma.order.updateMany({ where: { id: { in: c.srcOrders.map((o) => o.id) } }, data: { status: 'DELIVERED', deliveredAt: old, deliveredEffectsAt: old } });
    expect((await merges.preview(c.sourceId, c.targetId)).status).toBe('READY');
  });

  it('đích đã có SĐT khác: SĐT của tài khoản Email bị bỏ (không còn tra ra dòng đã gộp), đích giữ SĐT của mình', async () => {
    const c = await conflictCase();
    const tgtPhone = `08${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    await prisma.user.update({ where: { id: c.targetId }, data: { phone: tgtPhone, phoneVerifiedAt: new Date() } });
    await prisma.user.update({ where: { id: c.sourceId }, data: { phoneVerifiedAt: new Date() } });
    const p = await merges.preview(c.sourceId, c.targetId);
    expect(p.sourceCleared).toEqual(['phone']);
    expect(p.profileFilled).not.toContain('phone');

    await merges.merge(adminId, { sourceId: c.sourceId, targetId: c.targetId, planHash: p.planHash!, confirm: 'GOP' });

    const [src, tgt] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: c.sourceId } }),
      prisma.user.findUniqueOrThrow({ where: { id: c.targetId } }),
    ]);
    expect(src).toMatchObject({ phone: null, phoneVerifiedAt: null });
    expect(tgt.phone).toBe(tgtPhone);
  });

  it.each([
    ['tài khoản Zalo mới tạo (cron chào mừng còn cấp được cho nó)', 0, 'stayed'],
    ['tài khoản Zalo đã qua 24 giờ đầu', 2, 'moved'],
  ] as const)('voucher chào mừng của tài khoản Email, %s (tuổi %s ngày), đích chưa có voucher chào mừng: %s', async (_name, ageDays, bucket) => {
    const c = await conflictCase();
    await prisma.coupon.deleteMany({ where: { scope: 'USER_GROUP', scopeMeta: { path: ['userId'], equals: c.targetId } } });
    if (ageDays > 0) await prisma.user.update({ where: { id: c.targetId }, data: { createdAt: new Date(Date.now() - ageDays * DAY) } });

    const p = await merges.preview(c.sourceId, c.targetId);

    expect(p.status).toBe('READY');
    expect(listOf(p, 'coupons')?.[bucket]).toContain(c.srcWelcome.id);
  });

  it('danh sách ca mở: hai bên cạnh nhau, đủ đơn, điểm, voucher, địa chỉ, CTV', async () => {
    const c = await conflictCase();
    const found = (await merges.listCases()).find((x) => x.sourceId === c.sourceId);
    expect(found).toBeDefined();
    expect(found!.targetId).toBe(c.targetId);
    expect(found!.attempts).toBe(1);
    expect(found!.source).toMatchObject({
      login: 'EMAIL',
      orders: { count: 2 },
      points: { standard: 120, converted: 30, marketplace: 15, activeLots: 2 },
      vouchers: { usable: 2, total: 2 },
      addresses: 1,
      walletBalance: 25_000,
      ctv: { commissions: 0, affiliateLinks: 0, storefront: false },
    });
    expect(found!.target).toMatchObject({ login: 'ZALO', orders: { count: 1 }, points: { standard: 50 } });
  });
});
