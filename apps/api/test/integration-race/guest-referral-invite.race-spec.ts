import { createHash, randomBytes } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { guestZaloId } from '../../src/modules/auth/device-id';
import { AuthService } from '../../src/modules/auth/auth.service';
import type { ZaloService } from '../../src/modules/auth/zalo.service';
import type { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import type { Env } from '../../src/config/env.validation';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { RewardPointsService } from '../../src/modules/wallet/reward-points.service';
import { GuestCheckoutService } from '../../src/modules/checkout/guest/guest-checkout.service';
import { GUEST_INVITE_ENABLED_KEY } from '../../src/modules/referral/guest-invite';
import { ReferralHoldReleaseCron } from '../../src/modules/referral/referral-hold-release.cron';
import { REFERRAL_VIRAL_ENABLED_KEY } from '../../src/modules/referral/viral-config';
import { createOrder, createUser, pinConfig, randCode, uniquePhone, warmPool } from './helpers';

const POINTS = 100;
const ORDER2 = 700;

/**
 * Khách vãng lai mời bạn sau khi mua (cờ referral.guest_invite_enabled) trên Postgres thật: thưởng chỉ cộng khi đơn của bạn giao xong VÀ người
 * mời đã xác minh SĐT, đúng một lần dù xét song song; các luật chống tự mời sẵn có vẫn chặn.
 */
describe('Khách vãng lai mời bạn sau khi mua (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let config: SystemConfigService;
  let auth: AuthService;
  let affiliate: AffiliateService;
  let guestCheckout: GuestCheckoutService;
  let cron: ReferralHoldReleaseCron;
  const restores: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule], providers: [SystemConfigService, RewardPointsService] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    config = moduleRef.get(SystemConfigService);
    await warmPool(prisma);
    for (const [key, value] of [
      [REFERRAL_VIRAL_ENABLED_KEY, true],
      [GUEST_INVITE_ENABLED_KEY, true],
      ['growth.referral_first_order_points', POINTS],
      ['growth.referral_first_order_min', 199_000],
      ['growth.referral_monthly_cap', 10],
      ['referral.referrer_reward_points', ORDER2],
      ['referral.min_order_amount', 100_000],
      ['referral.window_days', 30],
      ['referral.milestones_points', []],
      ['referral.order2_guard_enabled', false],
    ] as const) {
      restores.push(await pinConfig(prisma, key, value as never));
    }
    const cfg: Record<string, unknown> = { JWT_ACCESS_SECRET: 'it-secret-guest-invite', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 };
    const env = { get: (k: string) => cfg[k] } as unknown as ConfigService<Env, true>;
    const rbac = { applyGrants: async <T>(u: T) => u } as unknown as RbacService;
    auth = new AuthService(prisma, new JwtService(), env, {} as ZaloService, rbac);
    affiliate = new AffiliateService(prisma, config, {} as never, {} as never, moduleRef.get(RewardPointsService), {} as never);
    guestCheckout = new GuestCheckoutService(prisma, {} as never, auth, {} as never, config, {} as never, env, {} as never);
    cron = new ReferralHoldReleaseCron(prisma, affiliate);
  });

  afterAll(async () => {
    for (const restore of restores.reverse()) await restore();
    await moduleRef?.close();
  });

  const addressOf = (phone: string, street = `${randCode(6)} Duong IT`) => ({ phone, street, ward: 'Phuong IT', wardCode: '00001', district: '', province: 'Ha Noi' });
  const delivered = (userId: string, over: Record<string, unknown> = {}) =>
    createOrder(prisma, { userId, status: 'DELIVERED', subtotal: 250_000, total: 250_000, deliveredAt: new Date(), ...over });

  /** Khách vãng lai vừa đặt một đơn trên trình duyệt `deviceId`, có khoá theo dõi. */
  async function shopper(over: { ip?: string } = {}) {
    const deviceId = `w_${randomBytes(24).toString('base64url')}`;
    const key = randomBytes(32).toString('base64url');
    const phone = uniquePhone();
    const user = await createUser(prisma, { zaloId: guestZaloId(deviceId) });
    const order = await createOrder(prisma, {
      userId: user.id,
      status: 'CONFIRMED',
      subtotal: 250_000,
      total: 250_000,
      guestPhone: phone,
      guestTokenHash: createHash('sha256').update(key).digest('hex'),
      guestIpHash: over.ip ?? null,
      shippingAddress: addressOf(phone),
    });
    // Đơn cũ hơn cùng trình duyệt, giao cho người khác bằng SĐT của khách: số chỉ còn ở guestPhone của đơn.
    const oldPhone = uniquePhone();
    await createOrder(prisma, { userId: user.id, status: 'DELIVERED', guestPhone: oldPhone, shippingAddress: addressOf(uniquePhone()) });
    return { user, deviceId, key, phone, oldPhone, order };
  }

  const friendOf = (referrerId: string) => createUser(prisma, { phone: uniquePhone(), referredById: referrerId });
  const zaloAccount = (over: Record<string, unknown> = {}) => createUser(prisma, { zaloId: `zalo_it_${randCode(10)}`, ...over });
  const verify = (id: string) => prisma.user.update({ where: { id }, data: { phone: uniquePhone(), phoneVerifiedAt: new Date() } });
  const holds = (orderId: string) => prisma.referralRewardHold.count({ where: { orderId } });

  async function balanceOf(userId: string) {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { pointsBalance: true } });
    const sum = await prisma.pointsTransaction.aggregate({ where: { userId, lot: 'STANDARD' }, _sum: { delta: true } });
    expect(u.pointsBalance).toBe(sum._sum.delta ?? 0);
    return u.pointsBalance;
  }

  it('đơn của bạn giao trước khi người mời xác nhận SĐT: chưa ai được cộng; đăng nhập rồi xác nhận số thì cộng đúng một lần dù xét song song', async () => {
    const s = await shopper();
    expect(await guestCheckout.invite(s.order.code, s.key)).toEqual({ referralCode: s.user.referralCode });
    const friend = await friendOf(s.user.id);
    const order = await delivered(friend.id);

    await affiliate.grantReferralReward(order.id);
    expect([await balanceOf(s.user.id), await balanceOf(friend.id), await holds(order.id)]).toEqual([0, 0, 1]);

    const account = await zaloAccount();
    expect(await auth.claimGuestOrders(account.id, s.deviceId)).toBe(2);
    await cron.release();
    await affiliate.grantReferralReward(order.id);
    expect([await balanceOf(account.id), await balanceOf(friend.id), await holds(order.id)]).toEqual([0, 0, 1]);

    await verify(account.id);
    const other = new ReferralHoldReleaseCron(prisma, affiliate);
    await Promise.all([cron.release(), other.release(), affiliate.grantReferralReward(order.id), affiliate.grantReferralReward(order.id)]);
    await cron.release();
    expect([await balanceOf(account.id), await balanceOf(friend.id), await holds(order.id)]).toEqual([POINTS, POINTS, 0]);
  });

  it('người mời đã xác nhận số trước khi đơn của bạn giao: cộng ngay như luật cũ, không có dòng chờ', async () => {
    const s = await shopper();
    await guestCheckout.invite(s.order.code, s.key);
    const friend = await friendOf(s.user.id);
    const account = await zaloAccount({ phone: uniquePhone() });
    await auth.claimGuestOrders(account.id, s.deviceId);
    const order = await delivered(friend.id);
    await affiliate.grantReferralReward(order.id);
    expect([await balanceOf(account.id), await balanceOf(friend.id), await holds(order.id)]).toEqual([POINTS, POINTS, 0]);
  });

  it('thưởng đơn thứ hai cũng chờ xác nhận số: phiên khách không nhận điểm, xác nhận xong nhận đủ hai khoản theo mức sẵn có', async () => {
    const s = await shopper();
    await guestCheckout.invite(s.order.code, s.key);
    const friend = await friendOf(s.user.id);
    const first = await delivered(friend.id, { createdAt: new Date(Date.now() - 86_400_000) });
    const second = await delivered(friend.id);
    await affiliate.grantReferralReward(first.id);
    await affiliate.grantReferralReward(second.id);
    expect(await balanceOf(s.user.id)).toBe(0);

    const account = await zaloAccount();
    await auth.claimGuestOrders(account.id, s.deviceId);
    await verify(account.id);
    await cron.release();
    expect([await balanceOf(account.id), await balanceOf(friend.id)]).toEqual([POINTS + ORDER2, POINTS]);
  });

  type Shopper = Awaited<ReturnType<typeof shopper>>;
  it.each<[string, (s: Shopper) => Record<string, unknown>]>([
    ['cùng SĐT với đơn của người mời', (s) => ({ shippingAddress: addressOf(s.phone) })],
    ['cùng SĐT người mời gõ ở một đơn khác (sổ địa chỉ không còn giữ số đó)', (s) => ({ shippingAddress: addressOf(s.oldPhone) })],
    ['cùng địa chỉ giao', (s) => ({ shippingAddress: { ...(s.order.shippingAddress as object), phone: uniquePhone() } })],
    ['cùng IP trong 24 giờ', (s) => ({ placedIpHash: s.order.guestIpHash })],
  ])('tự mời bằng số khác, %s: không khoản nào được cộng, dòng chờ được bỏ', async (_name, trace) => {
    const s = await shopper({ ip: `ip-${randCode(12)}` });
    await guestCheckout.invite(s.order.code, s.key);
    const friend = await friendOf(s.user.id);
    const same = trace(s);
    const orders = [await delivered(friend.id, { createdAt: new Date(Date.now() - 3_600_000), ...same }), await delivered(friend.id, same)];
    for (const o of orders) await affiliate.grantReferralReward(o.id);
    const account = await zaloAccount();
    await auth.claimGuestOrders(account.id, s.deviceId);
    await verify(account.id);
    await cron.release();
    expect([await balanceOf(account.id), await balanceOf(friend.id), await holds(orders[0]!.id), await holds(orders[1]!.id)]).toEqual([0, 0, 0, 0]);
  });

  it('chính người mời dùng link của mình ở tài khoản khác rồi nhận đơn về đó: liên kết bị cắt, không cộng', async () => {
    const s = await shopper();
    await guestCheckout.invite(s.order.code, s.key);
    const self = await friendOf(s.user.id);
    const order = await delivered(self.id);
    await affiliate.grantReferralReward(order.id);
    await auth.claimGuestOrders(self.id, s.deviceId);
    await cron.release();
    expect([await balanceOf(self.id), await holds(order.id)]).toEqual([0, 0]);
  });

  it('bạn trả hàng trước khi người mời xác nhận số: không cộng, dòng chờ được bỏ', async () => {
    const s = await shopper();
    await guestCheckout.invite(s.order.code, s.key);
    const friend = await friendOf(s.user.id);
    const order = await delivered(friend.id);
    await affiliate.grantReferralReward(order.id);
    await prisma.order.update({ where: { id: order.id }, data: { status: 'RETURNED' } });
    const account = await zaloAccount();
    await auth.claimGuestOrders(account.id, s.deviceId);
    await verify(account.id);
    await cron.release();
    expect([await balanceOf(account.id), await balanceOf(friend.id), await holds(order.id)]).toEqual([0, 0, 0]);
  });

  it('một dòng chờ lỗi không cản dòng khác; dòng lỗi ở lại cho lượt sau', async () => {
    const accounts: { id: string }[] = [];
    const orders: { id: string }[] = [];
    for (let i = 0; i < 2; i++) {
      const s = await shopper();
      await guestCheckout.invite(s.order.code, s.key);
      const friend = await friendOf(s.user.id);
      const order = await delivered(friend.id);
      await affiliate.grantReferralReward(order.id);
      const account = await zaloAccount();
      await auth.claimGuestOrders(account.id, s.deviceId);
      await verify(account.id);
      accounts.push(account);
      orders.push(order);
    }
    const real = affiliate.grantReferralReward.bind(affiliate);
    const spy = jest.spyOn(affiliate, 'grantReferralReward').mockImplementation((id) => (id === orders[0]!.id ? Promise.reject(new Error('db down')) : real(id)));
    expect(await cron.release()).toMatchObject({ failed: 1 });
    expect([await balanceOf(accounts[0]!.id), await balanceOf(accounts[1]!.id), await holds(orders[0]!.id), await holds(orders[1]!.id)]).toEqual([0, POINTS, 1, 0]);
    spy.mockRestore();
    await cron.release();
    expect([await balanceOf(accounts[0]!.id), await holds(orders[0]!.id)]).toEqual([POINTS, 0]);
  });

  it('chỉ phiên khách đã nhận link mời mới bị giữ: người mời có tài khoản Zalo chưa có SĐT vẫn được thưởng như trước', async () => {
    const referrer = await zaloAccount();
    const friend = await friendOf(referrer.id);
    const order = await delivered(friend.id);
    await affiliate.grantReferralReward(order.id);
    expect([await balanceOf(referrer.id), await holds(order.id)]).toEqual([POINTS, 0]);
  });

  it('mở trang đơn chỉ thấy mức thưởng, chưa ghi dấu; cờ tắt hay đơn huỷ thì không có lời mời', async () => {
    const s = await shopper();
    expect((await guestCheckout.track(s.order.code, s.key)).inviteOffer).toEqual({ points: POINTS, minOrderAmount: 199_000 });
    expect(await prisma.guestReferralInvite.count({ where: { userId: s.user.id } })).toBe(0);
    await config.set(GUEST_INVITE_ENABLED_KEY, false, 'it');
    expect(await guestCheckout.track(s.order.code, s.key)).not.toHaveProperty('inviteOffer');
    await config.set(GUEST_INVITE_ENABLED_KEY, true, 'it');
    await prisma.order.update({ where: { id: s.order.id }, data: { status: 'CANCELLED' } });
    expect(await guestCheckout.track(s.order.code, s.key)).not.toHaveProperty('inviteOffer');
  });

  it('đăng nhập bằng SĐT, tài khoản chưa có Zalo: chưa gộp được và báo needsZalo để trình duyệt giữ lại; tài khoản Zalo không có gì để gộp thì không báo', async () => {
    const s = await shopper();
    const byPhone = await createUser(prisma, { phone: uniquePhone(), phoneVerifiedAt: new Date(), zaloId: null });
    // Khách chưa gửi link: như trước khi có tính năng, trình duyệt xoá dấu nên người đăng nhập sau trên máy chung không nhận đơn này.
    expect(await guestCheckout.claim(byPhone.id, s.deviceId)).toEqual({ claimed: 0 });
    await guestCheckout.invite(s.order.code, s.key);
    expect(await guestCheckout.claim(byPhone.id, s.deviceId)).toEqual({ claimed: 0, needsZalo: true });
    expect(await guestCheckout.claim((await zaloAccount()).id, `w_${randomBytes(24).toString('base64url')}`)).toEqual({ claimed: 0 });
  });

  it('cấp link: gọi song song chỉ một dấu; cờ tắt, sai khoá, đơn huỷ, đơn đã về tài khoản thì 404 và không ghi gì', async () => {
    const s = await shopper();
    const marks = (id: string) => prisma.guestReferralInvite.count({ where: { userId: id } });
    await expect(guestCheckout.invite(s.order.code, 'a'.repeat(43))).rejects.toBeInstanceOf(NotFoundException);
    for (const key of [GUEST_INVITE_ENABLED_KEY, REFERRAL_VIRAL_ENABLED_KEY]) {
      await config.set(key, false, 'it');
      await expect(guestCheckout.invite(s.order.code, s.key)).rejects.toBeInstanceOf(NotFoundException);
      await config.set(key, true, 'it');
    }
    expect(await marks(s.user.id)).toBe(0);
    await Promise.all(Array.from({ length: 6 }, () => guestCheckout.invite(s.order.code, s.key)));
    expect(await marks(s.user.id)).toBe(1);

    const cancelled = await shopper();
    await prisma.order.update({ where: { id: cancelled.order.id }, data: { status: 'CANCELLED' } });
    await expect(guestCheckout.invite(cancelled.order.code, cancelled.key)).rejects.toBeInstanceOf(NotFoundException);
    const claimed = await shopper();
    await auth.claimGuestOrders((await zaloAccount()).id, claimed.deviceId);
    await expect(guestCheckout.invite(claimed.order.code, claimed.key)).rejects.toBeInstanceOf(NotFoundException);
    expect([await marks(cancelled.user.id), await marks(claimed.user.id)]).toEqual([0, 0]);
  });
});
