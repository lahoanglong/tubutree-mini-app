import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { CouponClaimExpiryService, couponClaimExpiryDedupeKey } from '../../src/modules/lifecycle/coupon-claim-expiry.service';
import { deleteItData, randCode, setConfig, warmPool } from './helpers';

/**
 * W176 trên Postgres thật: cron nhắc mã đã lưu sắp hết hạn (cờ `coupons.claim_expiry_notice_enabled`). Mỗi lượt chỉ đọc tối đa 2.000 dòng; dòng đã nhắc
 * phải bị loại ở SQL, nếu không đợt lớn hơn 2.000 mã kẹt mãi ở 2.000 dòng đầu (lượt sau chọn lại đúng các dòng đó, `notify` bỏ qua vì đã có tin) và dòng
 * 2.001+ không bao giờ được nhắc. Tài khoản bị khoá, đã gộp hay tắt tin khuyến mãi cũng không được chọn (chiếm chỗ mà không bao giờ nhận được tin).
 * Mock Prisma ở coupon-claim-expiry.service.spec.ts không bắt được cả hai.
 */
describe('w176: nhắc mã sắp hết hạn trên DB thật', () => {
  let prisma: PrismaService;
  let notifications: NotificationsService;
  const userIds: string[] = [];
  const couponIds: string[] = [];
  const tag = randCode(6);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const analytics = { record: async () => undefined, recordBestEffort: async () => undefined };
    notifications = new NotificationsService(prisma, {} as never, analytics as never);
  });

  // Cron chọn mọi mã CLAIM còn hạn trong cửa sổ 48 giờ, không riêng mã của ca này. DB race dùng chung giữa các spec: ví CLAIM spec khác để lại chiếm chỗ
  // trong trần 2.000 dòng của lượt đầu nên `sent(c.id)` và các số due/sent thiếu hoặc dư đúng số đó.
  beforeEach(async () => {
    await prisma.couponClaim.deleteMany({ where: { coupon: { scope: 'CLAIM', id: { notIn: couponIds } } } });
  });

  // Mỗi ca tự dọn: dòng ví còn lại của ca trước vẫn "sắp hết hạn" và chiếm trần 2.000 dòng của ca sau.
  afterEach(async () => {
    await prisma.couponClaim.deleteMany({ where: { couponId: { in: couponIds } } });
    await prisma.couponRedemption.deleteMany({ where: { couponId: { in: couponIds } } });
    await prisma.coupon.deleteMany({ where: { id: { in: couponIds } } });
    couponIds.length = 0;
  });

  afterAll(async () => {
    await prisma.couponClaim.deleteMany({ where: { couponId: { in: couponIds } } });
    await prisma.couponRedemption.deleteMany({ where: { couponId: { in: couponIds } } });
    await prisma.coupon.deleteMany({ where: { id: { in: couponIds } } });
    await prisma.notificationLog.deleteMany({ where: { userId: { in: userIds } } });
    await deleteItData(prisma, { userIds });
    await prisma?.$disconnect();
  });

  const service = () => new CouponClaimExpiryService(prisma, new SystemConfigService(prisma), notifications);
  const sent = async (couponId: string) =>
    prisma.notificationLog.count({ where: { channel: 'INAPP', templateCode: 'VOUCHER_EXPIRING', payload: { path: ['dedupeKey'], equals: couponClaimExpiryDedupeKey(couponId) } } });

  async function coupon(over: Record<string, unknown> = {}) {
    const c = await prisma.coupon.create({
      data: {
        code: `W176${tag}${randCode(5)}`, type: 'AMOUNT', value: 20_000, minOrder: 0, scope: 'CLAIM', isActive: true, usageLimit: null, perUserLimit: 1, listed: false,
        startAt: new Date(Date.now() - 86_400_000), endAt: new Date(Date.now() + 24 * 3_600_000), ...over,
      } as never,
    });
    couponIds.push(c.id);
    return c;
  }
  async function users(n: number, over: Record<string, unknown> = {}) {
    const base = randCode(6);
    await prisma.user.createMany({
      data: Array.from({ length: n }, (_, i) => ({ zaloId: `w176-${base}-${i}`, referralCode: `W${base}${String(i).padStart(5, '0')}`, fullName: `W176 ${i}`, ...over })),
    });
    const rows = await prisma.user.findMany({ where: { zaloId: { startsWith: `w176-${base}-` } }, select: { id: true } });
    userIds.push(...rows.map((r) => r.id));
    return rows.map((r) => r.id);
  }
  const claim = (couponId: string, ids: string[]) => prisma.couponClaim.createMany({ data: ids.map((userId) => ({ couponId, userId })) });

  it('đợt 2.150 mã: hai lượt báo hết, lượt thứ ba không còn gì; `sent` chỉ đếm tin thật sự mới', async () => {
    const c = await coupon();
    await claim(c.id, await users(2_150));
    const svc = service();
    const first = await svc.processPages(new Date());
    expect(first).toEqual({ due: 2_000, sent: 2_000 });
    expect(await sent(c.id)).toBe(2_000);
    const second = await svc.processPages(new Date());
    expect(second).toEqual({ due: 150, sent: 150 });
    expect(await sent(c.id)).toBe(2_150);
    expect(await svc.processPages(new Date())).toEqual({ due: 0, sent: 0 });
  }, 120_000);

  it('không chọn tài khoản bị khoá, đã gộp vào tài khoản khác, hay đã tắt tin khuyến mãi; vẫn chọn tài khoản bình thường', async () => {
    const c = await coupon();
    const [ok] = await users(1);
    const [blocked] = await users(1, { isBlocked: true });
    const [merged] = await users(1, { mergedIntoId: ok });
    const [optOut] = await users(1, { notifyPromo: false });
    await claim(c.id, [ok!, blocked!, merged!, optOut!]);
    const res = await service().processPages(new Date());
    expect(res).toEqual({ due: 1, sent: 1 });
    expect(await sent(c.id)).toBe(1);
    const logs = await prisma.notificationLog.findMany({ where: { userId: { in: [ok!, blocked!, merged!, optOut!] }, templateCode: 'VOUCHER_EXPIRING' }, select: { userId: true } });
    expect(logs.map((l) => l.userId)).toEqual([ok]);
  });

  it('cờ tắt: không gửi gì; bật qua cấu hình: gửi cho mã còn hạn, bỏ qua mã đã dùng, mã tắt, mã còn xa', async () => {
    const live = await coupon();
    const used = await coupon();
    const off = await coupon({ isActive: false });
    const far = await coupon({ endAt: new Date(Date.now() + 10 * 86_400_000) });
    const [u] = await users(1);
    for (const c of [live, used, off, far]) await claim(c.id, [u!]);
    await prisma.couponRedemption.create({ data: { couponId: used.id, userId: u! } });

    await setConfig(prisma, 'coupons.claim_expiry_notice_enabled', false);
    expect(await service().sendClaimExpiryNotices()).toEqual({ skipped: 'DISABLED' });
    expect(await sent(live.id)).toBe(0);

    await setConfig(prisma, 'coupons.claim_expiry_notice_enabled', true);
    try {
      const res = await service().sendClaimExpiryNotices();
      expect(res).not.toHaveProperty('skipped');
      expect(await sent(live.id)).toBe(1);
      for (const c of [used, off, far]) expect(await sent(c.id)).toBe(0);
    } finally {
      await setConfig(prisma, 'coupons.claim_expiry_notice_enabled', false);
    }
  });
});
