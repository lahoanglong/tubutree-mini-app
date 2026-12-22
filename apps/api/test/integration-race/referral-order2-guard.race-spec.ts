import { PrismaService } from '../../src/prisma/prisma.service';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { RewardPointsService } from '../../src/modules/wallet/reward-points.service';
import { createOrder, createUser, randCode, warmPool } from './helpers';

/**
 * Thưởng giới thiệu đơn thứ hai dùng cùng luật chống tự mời với đơn đầu (cờ referral.order2_guard_enabled) và trần tháng
 * (referral.order2_monthly_cap). Postgres thật: khoá dòng, sổ điểm và sự kiện chặn đều là dữ liệu thật.
 */
const REWARD = 5000;
const DAY = 864e5;
const EVENT = 'referral_order2_blocked';

describe('Chống tự mời ở thưởng giới thiệu đơn thứ hai (real Postgres)', () => {
  const prisma = new PrismaService();
  const eventsBefore = new Set<string>();

  beforeAll(async () => {
    await prisma.$connect();
    await warmPool(prisma);
  });
  beforeEach(async () => {
    eventsBefore.clear();
    for (const e of await prisma.analyticsEvent.findMany({ where: { eventName: EVENT }, select: { id: true } })) eventsBefore.add(e.id);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const service = (over: Record<string, unknown> = {}) => {
    const values: Record<string, unknown> = { 'referral.referrer_reward_points': REWARD, 'referral.min_order_amount': 200_000, ...over };
    return new RewardPointsService(prisma, {
      get: async (key: string, fallback?: unknown) => (key in values ? values[key] : fallback),
    } as unknown as SystemConfigService);
  };
  const ON = { 'referral.order2_guard_enabled': true };

  const phone = () => `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const address = (street: string, over: Record<string, unknown> = {}) => ({
    recipient: 'Khach IT',
    phone: phone(),
    street,
    ward: 'Phuong IT',
    wardCode: '00001',
    district: '',
    districtCode: '',
    province: 'Ha Noi',
    provinceCode: '84_VN01',
    ...over,
  });
  const home = () => `12 Duong ${randCode(8)}`;
  const order = (userId: string, daysAgo: number, street: string, over: Record<string, unknown> = {}) =>
    createOrder(prisma, {
      userId,
      status: 'DELIVERED',
      total: 250_000,
      shippingAddress: address(street),
      createdAt: new Date(Date.now() - daysAgo * DAY),
      deliveredAt: new Date(),
      ...over,
    });

  /** Người mời có một đơn giao về nhà mình (`street`); người được mời là tài khoản riêng, SĐT và Zalo khác. */
  async function pair() {
    const street = home();
    const referrer = await createUser(prisma, { phone: phone() });
    await order(referrer.id, 60, street);
    const referee = await createUser(prisma, { phone: phone(), referredById: referrer.id });
    return { referrer, referee, street };
  }
  const balance = async (userId: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { pointsBalance: true } })).pointsBalance;
  const newEvents = async () => (await prisma.analyticsEvent.findMany({ where: { eventName: EVENT } })).filter((e) => !eventsBefore.has(e.id));

  it('cờ BẬT: hai đơn về cùng địa chỉ với người mời → không cấp điểm', async () => {
    const { referrer, referee, street } = await pair();
    await order(referee.id, 5, street);
    await order(referee.id, 2, street);
    expect(await service(ON).grantReferralOrderReward(referee.id)).toBe(false);
    expect(await balance(referrer.id)).toBe(0);
    expect((await newEvents()).map((e) => e.props)).toEqual([{ reason: 'ADDRESS', enforced: true }]);
  });

  it.each([
    ['đơn đầu', true],
    ['đơn thứ hai', false],
  ])('cờ BẬT: chỉ %s về địa chỉ người mời cũng chặn', async (_label, firstMatches) => {
    const { referrer, referee, street } = await pair();
    await order(referee.id, 5, firstMatches ? street : home());
    await order(referee.id, 2, firstMatches ? home() : street);
    expect(await service(ON).grantReferralOrderReward(referee.id)).toBe(false);
    expect(await balance(referrer.id)).toBe(0);
  });

  it('cờ BẬT: SĐT nhận hàng là SĐT người mời → chặn', async () => {
    const { referrer, referee } = await pair();
    await order(referee.id, 5, home());
    await order(referee.id, 2, home(), { shippingAddress: address(home(), { phone: referrer.phone }) });
    expect(await service(ON).grantReferralOrderReward(referee.id)).toBe(false);
    expect((await newEvents()).map((e) => e.props)).toEqual([{ reason: 'PHONE', enforced: true }]);
  });

  it('cờ BẬT: trùng Zalo với phiên khách đã gộp vào người mời → chặn', async () => {
    const { referrer, referee } = await pair();
    const device = `guest_${randCode(10)}`;
    await createUser(prisma, { zaloId: `${device}_merged_1700000000000`, mergedIntoId: referrer.id });
    await prisma.user.update({ where: { id: referee.id }, data: { zaloId: device } });
    await order(referee.id, 5, home());
    await order(referee.id, 2, home());
    expect(await service(ON).grantReferralOrderReward(referee.id)).toBe(false);
    expect((await newEvents()).map((e) => e.props)).toEqual([{ reason: 'ZALO', enforced: true }]);
  });

  it('cờ BẬT: đơn thứ hai cùng IP với đơn người mời đặt trong 24 giờ → chặn', async () => {
    const { referrer, referee } = await pair();
    const ip = `ip-${randCode(12)}`;
    await order(referrer.id, 2.2, home(), { placedIpHash: ip });
    await order(referee.id, 5, home());
    await order(referee.id, 2, home(), { placedIpHash: ip });
    expect(await service(ON).grantReferralOrderReward(referee.id)).toBe(false);
    expect((await newEvents()).map((e) => e.props)).toEqual([{ reason: 'IP', enforced: true }]);
  });

  it('cờ BẬT: bạn bè thật, địa chỉ khác → vẫn được thưởng', async () => {
    const { referrer, referee } = await pair();
    const friendHome = home();
    await order(referee.id, 5, friendHome);
    await order(referee.id, 2, friendHome);
    expect(await service(ON).grantReferralOrderReward(referee.id)).toBe(true);
    expect(await balance(referrer.id)).toBe(REWARD);
    expect(await newEvents()).toEqual([]);
  });

  it('cờ BẬT: cặp đã bị chặn thì xoá địa chỉ trong sổ rồi mua thêm đơn cũng không được xét lại', async () => {
    const { referrer, referee } = await pair();
    const shared = home();
    const saved = await prisma.address.create({ data: { userId: referrer.id, ...address(shared) } });
    await order(referee.id, 5, shared);
    await order(referee.id, 2, shared);
    expect(await service(ON).grantReferralOrderReward(referee.id)).toBe(false);
    await prisma.address.delete({ where: { id: saved.id } });
    await order(referee.id, 1, home());
    expect(await service(ON).grantReferralOrderReward(referee.id)).toBe(false);
    expect(await balance(referrer.id)).toBe(0);
    expect(await newEvents()).toHaveLength(1);
  });

  it('cờ TẮT: vẫn cấp như cũ, ghi đúng một sự kiện ẩn danh; bật cờ sau đó không thu hồi điểm đã trả', async () => {
    const { referrer, referee, street } = await pair();
    const o1 = await order(referee.id, 5, street);
    const o2 = await order(referee.id, 2, street);
    expect(await service().grantReferralOrderReward(referee.id)).toBe(true);
    expect(await service().grantReferralOrderReward(referee.id)).toBe(false);
    expect(await balance(referrer.id)).toBe(REWARD);

    const events = await newEvents();
    expect(events.map((e) => e.props)).toEqual([{ reason: 'ADDRESS', enforced: false }]);
    expect(events[0]).toMatchObject({ userId: null, anonymousId: null, platform: 'system' });
    for (const identifying of [referrer.id, referee.id, o1.id, o2.id, street]) expect(JSON.stringify(events)).not.toContain(identifying);

    await order(referee.id, 1, street);
    expect(await service(ON).grantReferralOrderReward(referee.id)).toBe(false);
    expect(await balance(referrer.id)).toBe(REWARD);
  });

  describe('trần tháng', () => {
    /** Một bạn thật của `referrerId`, đã có đủ hai đơn giao về nhà riêng. */
    async function friendOf(referrerId: string) {
      const referee = await createUser(prisma, { phone: phone(), referredById: referrerId });
      await order(referee.id, 5, home());
      await order(referee.id, 2, home());
      return referee.id;
    }

    it('trần 1: hai bạn xét cùng lúc chỉ một bạn đem về thưởng; trần 0 là không giới hạn', async () => {
      const { referrer } = await pair();
      const a = await friendOf(referrer.id);
      const b = await friendOf(referrer.id);
      const capped = service({ ...ON, 'referral.order2_monthly_cap': 1 });
      const out = await Promise.all([capped.grantReferralOrderReward(a), capped.grantReferralOrderReward(b)]);
      expect(out.filter(Boolean)).toHaveLength(1);
      expect(await balance(referrer.id)).toBe(REWARD);
      const free = service({ ...ON, 'referral.order2_monthly_cap': 0 });
      await Promise.all([free.grantReferralOrderReward(a), free.grantReferralOrderReward(b)]);
      expect(await balance(referrer.id)).toBe(2 * REWARD);
    });

    it('thưởng của tháng trước không chiếm chỗ; cờ TẮT thì trần không có tác dụng', async () => {
      const { referrer } = await pair();
      const a = await friendOf(referrer.id);
      const b = await friendOf(referrer.id);
      const c = await friendOf(referrer.id);
      const capped = service({ ...ON, 'referral.order2_monthly_cap': 1 });
      expect(await capped.grantReferralOrderReward(a)).toBe(true);
      await prisma.pointsTransaction.updateMany({
        where: { userId: referrer.id, reason: `REFERRAL_ORDER2:${a}` },
        data: { createdAt: new Date(Date.now() - 40 * DAY) },
      });
      expect(await capped.grantReferralOrderReward(b)).toBe(true);
      expect(await capped.grantReferralOrderReward(c)).toBe(false);
      expect(await service({ 'referral.order2_monthly_cap': 1 }).grantReferralOrderReward(c)).toBe(true);
    });
  });
});
