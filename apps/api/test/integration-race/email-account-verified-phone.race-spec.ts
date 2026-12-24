import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { VouchersService } from '../../src/modules/vouchers/vouchers.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { GameService } from '../../src/modules/game/game.service';
import { GroupBuyService } from '../../src/modules/groupbuy/groupbuy.service';
import { RewardPointsService } from '../../src/modules/wallet/reward-points.service';
import { emailLoginZaloId } from '../../src/modules/auth/web-login/email-otp.rules';
import { isRealUser, REAL_USER_SQL, REAL_USER_WHERE, VERIFY_PHONE_MSG } from '../../src/common/real-user';
import { REFERRAL_FIRST_ORDER_MIN_KEY, REFERRAL_FIRST_ORDER_POINTS_KEY, REFERRAL_VIRAL_ENABLED_KEY } from '../../src/modules/referral/viral-config';
import { createOrder, createUser, pinConfig, randCode, warmPool } from './helpers';

const VERIFIED = new Date('2026-11-01T00:00:00Z');
const REFERRAL_POINTS = 100;
const SPROUT_POINTS = 2000;

/**
 * W71 (PO 30/11 "Chỉ tính SĐT đã OTP"): tài khoản đăng nhập Email (zaloId `email_…`) chỉ là user thật khi SĐT đã xác minh
 * (`phoneVerifiedAt`). SĐT liên hệ tự gõ (setContactPhone để phoneVerifiedAt null) không mở quà khuyến mãi. Chạy trên Postgres thật
 * cho từng đường quà: voucher chào mừng (REAL_USER_WHERE) và winback (REAL_USER_SQL), điểm cây mầm của game, thưởng giới thiệu
 * đơn đầu, mở nhóm mua chung. Tài khoản Zalo giữ luật cũ.
 */
describe('Tài khoản Email chỉ nhận quà khi SĐT đã xác minh (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let vouchers: VouchersService;
  let game: GameService;
  let groupBuy: GroupBuyService;
  let rewards: RewardPointsService;
  const restores: (() => Promise<void>)[] = [];
  const tag = randCode(6).toLowerCase();
  let productId = '';

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        VouchersService,
        AnalyticsEventsService,
        LoyaltyService,
        GameService,
        GroupBuyService,
        RewardPointsService,
        { provide: NotificationsService, useValue: { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true) } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    vouchers = moduleRef.get(VouchersService);
    game = moduleRef.get(GameService);
    groupBuy = moduleRef.get(GroupBuyService);
    rewards = moduleRef.get(RewardPointsService);
    // Cấu hình PHẢI có trước lần get() đầu (SystemConfigService đệm 60 s).
    for (const [key, value] of [
      [REFERRAL_VIRAL_ENABLED_KEY, true],
      [REFERRAL_FIRST_ORDER_POINTS_KEY, REFERRAL_POINTS],
      [REFERRAL_FIRST_ORDER_MIN_KEY, 199_000],
      ['game.first_harvest_points', SPROUT_POINTS],
      ['game.tree_target_ladder', [60, 300, 600]],
      ['game.tank_capacity', 1000],
      ['vouchers.winback_enabled', true],
    ] as const) {
      restores.push(await pinConfig(prisma, key, value as never));
    }
    const product = await prisma.product.create({
      data: { brand: 'IT Brand', slug: `it-w71-gb-${tag}`, name: `Nước rửa chén IT ${tag}`, description: 'IT', basePrice: 100_000, approvalStatus: 'APPROVED' },
    });
    productId = product.id;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.groupBuy.deleteMany({ where: { productId } });
      await prisma.product.deleteMany({ where: { id: productId } });
      for (const restore of restores.reverse()) await restore();
    }
    await moduleRef?.close();
  });

  const phone = () => `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const emailZaloId = () => emailLoginZaloId(`it-${randCode(10).toLowerCase()}@example.com`);
  /** Bốn kiểu tài khoản theo thứ tự: Email không SĐT, Email SĐT tự gõ (chưa xác minh), Email SĐT đã xác minh, Zalo thật không SĐT. */
  const fourAccounts = async (extra: Record<string, unknown> = {}) => [
    await createUser(prisma, { zaloId: emailZaloId(), ...extra }),
    // createUser tự điền phoneVerifiedAt khi có SĐT mà không nói gì: null viết rõ để giữ đúng trạng thái setContactPhone.
    await createUser(prisma, { zaloId: emailZaloId(), phone: phone(), phoneVerifiedAt: null, ...extra }),
    await createUser(prisma, { zaloId: emailZaloId(), phone: phone(), phoneVerifiedAt: VERIFIED, ...extra }),
    await createUser(prisma, { zaloId: `zalo_it_${randCode(10)}`, ...extra }),
  ];

  const couponsOf = (userId: string, prefix: string) =>
    prisma.coupon.count({ where: { code: { startsWith: `${prefix}-` }, scopeMeta: { path: ['userId'], equals: userId } } });

  it('REAL_USER_WHERE và REAL_USER_SQL trên Postgres khớp isRealUser ở đủ 20 tổ hợp zaloId × SĐT × phoneVerifiedAt', async () => {
    const zaloIds = [null, `zalo_it_${randCode(10)}`, `guest_d_${randCode(12)}`, `guest_d_${randCode(12)}_merged_${Date.now()}`, null];
    const rows = [];
    for (const [i, base] of zaloIds.entries()) {
      for (const hasPhone of [false, true]) {
        for (const verified of [null, VERIFIED]) {
          // Mỗi dòng một zaloId riêng (cột unique): tổ hợp email_ sinh mã băm mới mỗi lần.
          const zaloId = i === 4 ? emailZaloId() : base === null ? null : `${base}_${hasPhone ? 'p' : 'n'}${verified ? 'v' : 'u'}`;
          rows.push(await createUser(prisma, { zaloId, phone: hasPhone ? phone() : null, phoneVerifiedAt: verified }));
        }
      }
    }
    const ids = rows.map((r) => r.id);
    const byWhere = new Set((await prisma.user.findMany({ where: { AND: [{ id: { in: ids } }, REAL_USER_WHERE] }, select: { id: true } })).map((r) => r.id));
    const bySql = new Set(
      (await prisma.$queryRaw<{ id: string }[]>`SELECT u.id FROM users u WHERE u.id IN (${Prisma.join(ids)}) AND ${REAL_USER_SQL}`).map((r) => r.id),
    );
    const expected = rows.map((r) => isRealUser(r));
    expect(rows.map((r) => byWhere.has(r.id))).toEqual(expected);
    expect(rows.map((r) => bySql.has(r.id))).toEqual(expected);
    // zaloId null + SĐT: 2, Zalo thật: 4, guest_ + SĐT: 2, guest_ đã gộp + SĐT: 2, email_ + SĐT đã xác minh: 1.
    expect(expected.filter(Boolean)).toHaveLength(11);
  });

  it('WELCOME (cron, REAL_USER_WHERE) và WINBACK (cron, REAL_USER_SQL): chỉ Email SĐT đã xác minh và Zalo nhận', async () => {
    const fresh = await fourAccounts();
    // Cron chỉ quét WELCOME_MAX_PAGES trang user tạo trong 24 giờ, theo id tăng dần: trên DB race dùng chung, user của ca này có thể nằm ngoài trần.
    const welcome = VouchersService as unknown as { WELCOME_MAX_PAGES: number };
    const maxPages = welcome.WELCOME_MAX_PAGES;
    welcome.WELCOME_MAX_PAGES = 10_000;
    try {
      await vouchers.welcomeVouchers();
    } finally {
      welcome.WELCOME_MAX_PAGES = maxPages;
    }
    expect(await Promise.all(fresh.map((u) => couponsOf(u.id, 'WELCOME')))).toEqual([0, 0, 1, 1]);

    const lapsed = await fourAccounts();
    const old = new Date(Date.now() - 120 * 864e5);
    for (const u of lapsed) await createOrder(prisma, { userId: u.id, createdAt: old });
    await vouchers.winbackVouchers();
    expect(await Promise.all(lapsed.map((u) => couponsOf(u.id, 'WINBACK')))).toEqual([0, 0, 1, 1]);
  });

  it('game: điểm cây mầm (thu hoạch đầu) chỉ cộng cho Email SĐT đã xác minh và Zalo; ván vẫn chạy với mọi tài khoản', async () => {
    const accounts = await fourAccounts();
    const sprouts: number[] = [];
    for (const u of accounts) {
      await prisma.gameProfile.create({
        data: { userId: u.id, totalSeeds: 1000, ecoImpact: { progress: 0, target: 60, treeType: 'Cây Dứa Fuwa3e', treesPlanted: 0 } },
      });
      await game.waterTree(u.id, 60);
      sprouts.push(await prisma.pointsTransaction.count({ where: { userId: u.id, reason: 'GAME_FIRST_HARVEST' } }));
    }
    expect(sprouts).toEqual([0, 0, 1, 1]);
    const balances = await prisma.user.findMany({ where: { id: { in: accounts.map((u) => u.id) } }, select: { id: true, pointsBalance: true } });
    const byId = new Map(balances.map((b) => [b.id, b.pointsBalance]));
    expect(accounts.map((u) => byId.get(u.id))).toEqual([0, 0, SPROUT_POINTS, SPROUT_POINTS]);
  });

  it('giới thiệu đơn đầu: người được mời hay người mời là Email SĐT chưa xác minh thì không thưởng; đã xác minh thì có', async () => {
    const zaloReferrer = await createUser(prisma, { zaloId: `zalo_it_${randCode(10)}` });
    const deliveredFirstOrder = async (refereeId: string) =>
      createOrder(prisma, { userId: refereeId, status: 'DELIVERED', subtotal: 250_000, total: 250_000, deliveredAt: new Date() });

    const unverifiedReferee = await createUser(prisma, { zaloId: emailZaloId(), phone: phone(), phoneVerifiedAt: null, referredById: zaloReferrer.id });
    const o1 = await deliveredFirstOrder(unverifiedReferee.id);
    expect(await rewards.grantReferralFirstOrderReward(o1.id)).toEqual({ status: 'SKIPPED', reason: 'GUEST' });

    const verifiedReferee = await createUser(prisma, { zaloId: emailZaloId(), phone: phone(), phoneVerifiedAt: VERIFIED, referredById: zaloReferrer.id });
    const o2 = await deliveredFirstOrder(verifiedReferee.id);
    expect(await rewards.grantReferralFirstOrderReward(o2.id)).toEqual({
      status: 'GRANTED',
      referrerId: zaloReferrer.id,
      refereeId: verifiedReferee.id,
      points: REFERRAL_POINTS,
      spins: 0,
    });

    const unverifiedReferrer = await createUser(prisma, { zaloId: emailZaloId(), phone: phone(), phoneVerifiedAt: null });
    const zaloReferee = await createUser(prisma, { zaloId: `zalo_it_${randCode(10)}`, referredById: unverifiedReferrer.id });
    const o3 = await deliveredFirstOrder(zaloReferee.id);
    expect(await rewards.grantReferralFirstOrderReward(o3.id)).toEqual({ status: 'SKIPPED', reason: 'REFERRER_INELIGIBLE' });
    expect(await prisma.pointsTransaction.count({ where: { userId: { in: [unverifiedReferee.id, unverifiedReferrer.id, zaloReferee.id] } } })).toBe(0);
  });

  it('mua chung: Email không SĐT và Email SĐT chưa xác minh bị từ chối (lời nhắn đăng nhập Zalo); Email đã xác minh và Zalo mở được nhóm', async () => {
    const accounts = await fourAccounts();
    const results = await Promise.allSettled(accounts.map((u) => groupBuy.create(u.id, productId)));
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'fulfilled', 'fulfilled']);
    for (const r of results.slice(0, 2)) {
      const reason = (r as PromiseRejectedResult).reason as unknown;
      expect(reason).toBeInstanceOf(BadRequestException);
      expect((reason as BadRequestException).message).toBe(VERIFY_PHONE_MSG);
    }
    expect(await prisma.groupBuy.count({ where: { productId, initiatorId: { in: accounts.map((u) => u.id) } } })).toBe(2);
  });
});
