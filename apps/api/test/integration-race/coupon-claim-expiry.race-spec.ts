import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { CouponClaimExpiryService } from '../../src/modules/lifecycle/coupon-claim-expiry.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createRealUser, createUser, randCode, warmPool } from './helpers';

/**
 * W164 trên Postgres THẬT: câu SQL chọn mã đã lưu sắp hết hạn chỉ gồm đúng dòng cần nhắc: mã CLAIM đang bật, đã tới ngày dùng, còn lượt dùng chung,
 * hết hạn trong 48 giờ, khách CHƯA dùng và là tài khoản đăng nhập thật. Mock Prisma không bắt được lỗi cú pháp/tên cột của câu thô nên chạy ở đây.
 */
const HOUR = 3_600_000;

describe('CouponClaimExpiryService chọn dòng cần nhắc (real Postgres)', () => {
  let prisma: PrismaService;
  let svc: CouponClaimExpiryService;
  let notify: jest.Mock;
  const tag = randCode(8);
  const couponIds: string[] = [];
  const userIds: string[] = [];
  /** Khách tạo trong ca đang chạy: dòng của ca trước còn trong DB (dọn ở afterAll) không được lẫn vào kết quả. */
  let mine: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });

  beforeEach(() => {
    mine = [];
    notify = jest.fn().mockResolvedValue(undefined);
    svc = new CouponClaimExpiryService(prisma, new SystemConfigService(prisma), { notify } as unknown as NotificationsService);
  });

  afterAll(async () => {
    await prisma.couponRedemption.deleteMany({ where: { couponId: { in: couponIds } } }).catch(() => undefined);
    await prisma.couponClaim.deleteMany({ where: { couponId: { in: couponIds } } }).catch(() => undefined);
    await prisma.coupon.deleteMany({ where: { id: { in: couponIds } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
    await prisma?.$disconnect();
  });

  async function coupon(data: Partial<Prisma.CouponUncheckedCreateInput> = {}) {
    const c = await prisma.coupon.create({
      data: {
        code: `W164-${randCode(10)}`.toUpperCase(),
        type: 'AMOUNT',
        value: 30000,
        startAt: new Date(Date.now() - 24 * HOUR),
        endAt: new Date(Date.now() + 24 * HOUR),
        scope: 'CLAIM',
        perUserLimit: 1,
        ...data,
      },
    });
    couponIds.push(c.id);
    return c;
  }
  async function realUser() {
    const u = await createRealUser(prisma);
    userIds.push(u.id);
    mine.push(u.id);
    return u;
  }
  const claim = (couponId: string, userId: string) => prisma.couponClaim.create({ data: { couponId, userId } });
  /** Các (khách, mã) đã nhắc trong lượt này, chỉ của dữ liệu spec này. */
  const noticed = () =>
    notify.mock.calls
      .filter((c) => mine.includes(c[0] as string))
      .map((c) => `${c[0]}|${(c[3] as { dedupeKey: string }).dedupeKey.replace('coupon-claim-expiring:', '')}`)
      .sort();

  it('mã CLAIM còn 24 giờ, chưa dùng, khách thật: được nhắc đúng một tin trong app, khử trùng theo mã, không ZNS', async () => {
    const u = await realUser();
    const c = await coupon();
    await claim(c.id, u.id);
    await svc.processPages(new Date());
    expect(noticed()).toEqual([`${u.id}|${c.id}`]);
    const call = notify.mock.calls.find((x) => x[0] === u.id)!;
    expect(call[1]).toBe('VOUCHER_EXPIRING');
    expect(call[2]).toMatchObject({ code: c.code });
    expect(call[3]).toEqual({ dedupeKey: `coupon-claim-expiring:${c.id}`, inAppOnly: true });
  });

  it('ngoài cửa sổ 48 giờ (còn 72 giờ) hoặc đã hết hạn: không nhắc; đúng biên 47 giờ thì nhắc', async () => {
    const u = await realUser();
    const far = await coupon({ endAt: new Date(Date.now() + 72 * HOUR) });
    const gone = await coupon({ startAt: new Date(Date.now() - 72 * HOUR), endAt: new Date(Date.now() - HOUR) });
    const edge = await coupon({ endAt: new Date(Date.now() + 47 * HOUR) });
    for (const c of [far, gone, edge]) await claim(c.id, u.id);
    await svc.processPages(new Date());
    expect(noticed()).toEqual([`${u.id}|${edge.id}`]);
  });

  it('khách đã dùng mã thì không nhắc; khách khác cùng mã chưa dùng vẫn được nhắc', async () => {
    const used = await realUser();
    const other = await realUser();
    const c = await coupon();
    await claim(c.id, used.id);
    await claim(c.id, other.id);
    await prisma.couponRedemption.create({ data: { couponId: c.id, userId: used.id, orderId: `w164-${tag}-order` } });
    await svc.processPages(new Date());
    expect(noticed()).toEqual([`${other.id}|${c.id}`]);
  });

  it('mã đã tắt, chưa tới ngày dùng, hết lượt dùng chung, hoặc không phải scope CLAIM: không nhắc', async () => {
    const u = await realUser();
    const off = await coupon({ isActive: false });
    const notYet = await coupon({ startAt: new Date(Date.now() + HOUR) });
    const exhausted = await coupon({ usageLimit: 5, usedCount: 5 });
    const roomLeft = await coupon({ usageLimit: 5, usedCount: 4 });
    const publicScope = await coupon({ scope: 'PUBLIC' });
    for (const c of [off, notYet, exhausted, roomLeft, publicScope]) await claim(c.id, u.id);
    await svc.processPages(new Date());
    expect(noticed()).toEqual([`${u.id}|${roomLeft.id}`]);
  });

  it('tài khoản guest_ (không SĐT) không được nhắc: không có chuông trong app', async () => {
    const guest = await createUser(prisma, { zaloId: `guest_${randCode(10)}` });
    userIds.push(guest.id);
    mine.push(guest.id);
    const c = await coupon();
    await claim(c.id, guest.id);
    await svc.processPages(new Date());
    expect(noticed()).toEqual([]);
  });

  it('chạy hai lượt liền nhau gọi notify cho cùng cặp với cùng khoá khử trùng (tin thật chỉ ghi một lần ở NotificationsService)', async () => {
    const u = await realUser();
    const c = await coupon();
    await claim(c.id, u.id);
    await svc.processPages(new Date());
    await svc.processPages(new Date());
    const keys = notify.mock.calls.filter((x) => x[0] === u.id).map((x) => (x[3] as { dedupeKey: string }).dedupeKey);
    expect(keys).toEqual([`coupon-claim-expiring:${c.id}`, `coupon-claim-expiring:${c.id}`]);
  });
});
