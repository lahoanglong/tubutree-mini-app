import { ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import { linkClaimsByPhone } from '../../src/modules/external-points/external-chat.claim';
import { linkScanClaimsByPhone } from '../../src/modules/external-points/external-scan-link';
import { MssCustomerOrdersService } from '../../src/modules/integrations/mss/mss-customer-orders.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { OrdersService } from '../../src/modules/orders/orders.service';
import { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { UsersService } from '../../src/modules/users/users.service';
import { createOrder, createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

/**
 * Số liên hệ tự gõ trên web (`phoneVerifiedAt` null) chỉ để liên lạc, không mở quyền xem hay nhận gì theo số; ai xác minh được số thì giữ
 * số. Chạy qua đúng service của khách trên Postgres thật.
 */
describe('Phạm vi của SĐT liên hệ tự gõ (real Postgres)', () => {
  let prisma: PrismaService;
  let users: UsersService;
  let orders: OrdersService;
  let loyalty: LoyaltyService;
  let auth: AuthService;
  let bridge: MssCustomerOrdersService;
  let config: SystemConfigService;
  let zaloPhone: string | null = null;
  const userIds: string[] = [];
  const externalOrderIds: string[] = [];
  const restore: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    restore.push(await pinConfig(prisma, 'loyalty.marketplace_claim_enabled', true));
    restore.push(await pinConfig(prisma, 'loyalty.chat_order_points_enabled', true));
    config = new SystemConfigService(prisma);
    users = new UsersService(prisma);
    const none = undefined as never;
    loyalty = new LoyaltyService(prisma, config, none);
    orders = new OrdersService(prisma, loyalty, none, none, config, none, none);
    bridge = new MssCustomerOrdersService(prisma);
    const env = { get: (k: string) => ({ JWT_ACCESS_SECRET: 'it-secret', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 } as Record<string, unknown>)[k] };
    const zalo = { getUserInfo: async (token: string) => ({ zaloId: token, name: 'IT' }), resolvePhoneNumber: async () => zaloPhone };
    auth = new AuthService(prisma, new JwtService(), env as never, zalo as never, new RbacService(prisma));
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.externalPointsClaim.deleteMany({ where: { externalOrderId: { in: externalOrderIds } } });
    await prisma.externalOrder.deleteMany({ where: { id: { in: externalOrderIds } } });
    await prisma.userAdminEvent.deleteMany({ where: { userId: { in: userIds } } });
    for (const r of restore.reverse()) await r();
    await deleteItData(prisma, { userIds });
    await prisma.$disconnect();
  });

  const phone = () => `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  async function mkUser(over: Parameters<typeof createUser>[1]) {
    const u = await createUser(prisma, over);
    userIds.push(u.id);
    return u;
  }
  /** Tài khoản web đăng nhập bằng Email, chưa có số. */
  const mkWeb = () => mkUser({ zaloId: `email_it_${randCode(12)}`, phone: null });
  const mkGuest = (over: Parameters<typeof createUser>[1] = {}) => mkUser({ zaloId: `guest_d_${randCode(12)}`, phone: null, ...over });
  const codesOf = async (userId: string) => (await orders.list(userId, {}, 1, 20)).data.map((o) => o.code);
  const bridgeCodes = async (p: string) => (await bridge.list({ phone: p }))!.map((o) => o.code);

  it('số liên hệ chưa xác minh không mở đơn, địa chỉ, điểm hay tin của tài khoản khác', async () => {
    const P = phone();
    const b = await mkGuest({ pointsBalance: 777 });
    const bOrder = await createOrder(prisma, { userId: b.id, guestPhone: P });
    await prisma.address.create({
      data: { userId: b.id, recipient: 'Khach B', phone: P, street: '9 Duong B', ward: 'Phuong IT', district: '', province: 'Ha Noi', provinceCode: '84_VN01', districtCode: '', wardCode: '00001', isDefault: true },
    });
    for (const kind of ['SCAN', 'PHONE'] as const) {
      const o = await prisma.externalOrder.create({
        data: {
          pancakeOrderId: `EXTCP${randCode(10)}`,
          source: kind === 'SCAN' ? 'MARKETPLACE' : 'CHAT',
          channel: 'it',
          sourceKey: '-3|it|-3',
          trackingCodes: [],
          goodsValue: 200_000,
          pancakeStatus: 2,
          status: 'OPEN',
          pancakeInsertedAt: new Date(),
          pancakeUpdatedAt: new Date(),
          phone: P,
          lastPayload: {},
        },
      });
      externalOrderIds.push(o.id);
      await prisma.externalPointsClaim.create({ data: { externalOrderId: o.id, kind, state: 'PENDING', points: 2_000, ratePct: 1, multiplier: 1, orderPhone: P, dayKey: '2026-12-30' } });
    }

    const a = await mkWeb();
    expect(await users.setContactPhone(a.id, P)).toMatchObject({ phone: P, phoneVerified: false });

    expect(await codesOf(b.id)).toEqual([bOrder.code]);
    expect(await codesOf(a.id)).toEqual([]);
    await expect(orders.detail(a.id, bOrder.code)).rejects.toMatchObject({ status: 404 });
    expect(await users.listAddresses(a.id)).toEqual([]);
    expect((await users.getMe(a.id)).pointsBalance).toBe(0);

    const inbox = new NotificationsService(prisma, {} as never, { recordBestEffort: async () => undefined } as never);
    await inbox.notify(b.id, 'ORDER_CONFIRMED', { code: bOrder.code });
    expect(await inbox.listForUser(b.id)).toHaveLength(1);
    expect(await inbox.listForUser(a.id)).toEqual([]);

    const row = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
    expect((await linkScanClaimsByPhone(prisma, { config }, row)).linked).toBe(0);
    expect((await linkClaimsByPhone(prisma, { config }, row)).linked).toBe(0);
    expect(await prisma.externalPointsClaim.count({ where: { externalOrderId: { in: externalOrderIds }, userId: null } })).toBe(2);

    // Đối chứng: cùng dữ liệu, chỉ thêm mốc xác minh thì cả hai yêu cầu gắn được, nên hai số 0 ở trên là do số chưa xác minh.
    const verified = await prisma.user.update({ where: { id: a.id }, data: { phoneVerifiedAt: new Date() } });
    expect((await linkScanClaimsByPhone(prisma, { config }, verified)).linked).toBe(1);
    expect((await linkClaimsByPhone(prisma, { config }, verified)).linked).toBe(1);
  });

  it('tra đơn theo số: có đơn đặt không đăng nhập bằng số đó, đơn của tài khoản chỉ tính khi số đã xác minh', async () => {
    const P = phone();
    const guest = await mkGuest();
    const bOrder = await createOrder(prisma, { userId: guest.id, guestPhone: P });
    const a = await mkWeb();
    await users.setContactPhone(a.id, P);
    const aOrder = await createOrder(prisma, { userId: a.id });
    expect(await codesOf(a.id)).toEqual([aOrder.code]);
    expect(await bridgeCodes(P)).toEqual([bOrder.code]);
  });

  it('Zalo trả đúng số khi mở Mini App: số về tài khoản vừa xác minh, tra theo số ra đơn của tài khoản đó', async () => {
    const P = phone();
    const a = await mkWeb();
    await users.setContactPhone(a.id, P);
    await createOrder(prisma, { userId: a.id });
    const b = await mkUser({ zaloId: `zalo_it_${randCode(12)}` });
    const bOrder = await createOrder(prisma, { userId: b.id });

    zaloPhone = P;
    await auth.loginWithZaloMiniApp('code', b.zaloId!, 'phone-token');

    const freshA = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
    const freshB = await prisma.user.findUniqueOrThrow({ where: { id: b.id } });
    expect(freshA.phone).toBeNull();
    expect(freshB.phone).toBe(P);
    expect(freshB.phoneVerifiedAt).not.toBeNull();
    expect(await bridgeCodes(P)).toEqual([bOrder.code]);
  });

  it('một số chỉ nằm ở một tài khoản: lưu trùng thì 409, hai tài khoản giữ nguyên', async () => {
    const P = phone();
    const a = await mkWeb();
    await users.setContactPhone(a.id, P);
    const b = await mkWeb();
    await expect(users.setContactPhone(b.id, P)).rejects.toBeInstanceOf(ConflictException);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).phone).toBe(P);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: b.id } })).phone).toBeNull();
  });
});
