import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { UserRole } from '@prisma/client';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { MerchantFulfilmentService } from '../../src/modules/merchant/merchant-fulfilment.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { StorefrontOwnerService } from '../../src/modules/storefront/storefront-owner.service';
import { createOrder, createUser, randCode, setConfig, warmPool } from './helpers';

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

/**
 * Đổi chủ gian hàng đối tác trên Postgres THẬT: hai admin đổi cùng lúc, một người được giao hai gian hàng cùng lúc, hai lệnh đổi chéo
 * không khoá chéo; và tiền đối soát KHÔNG đổi (phiếu đã lập giữ nguyên tài khoản nhận, phiếu lập sau dùng tài khoản của gian hàng).
 */
describe('Đổi chủ gian hàng đối tác (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let owners: StorefrontOwnerService;
  let settlement: MerchantFulfilmentService;
  const notify = jest.fn().mockResolvedValue(undefined);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        LoyaltyService,
        OrderReversalService,
        OrderStatusService,
        MerchantFulfilmentService,
        StorefrontOwnerService,
        {
          provide: AffiliateService,
          useValue: {
            reverseCommissionsForOrder: jest.fn().mockResolvedValue(undefined),
            lockCommissionsForOrder: jest.fn().mockResolvedValue(undefined),
            grantReferralReward: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: NotificationsService, useValue: { notify, notifySafe: notify } },
        { provide: FlashSaleService, useValue: { restore: jest.fn().mockResolvedValue(undefined) } },
        { provide: CouponsService, useValue: { release: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    await setConfig(prisma, 'merchant.settlement_hold_days', 7);
    await setConfig(prisma, 'merchant.commission_pct', 0.15);
    await setConfig(prisma, 'merchant.negative_payout_due_days', 7);
    await setConfig(prisma, 'merchant.consignment_settle_from', '2000-01-01T00:00:00Z');
    owners = moduleRef.get(StorefrontOwnerService);
    settlement = moduleRef.get(MerchantFulfilmentService);
  });

  beforeEach(() => notify.mockClear());
  afterAll(async () => {
    await moduleRef?.close();
  });

  const user = (role: UserRole = 'DEALER', extra: Record<string, unknown> = {}) => createUser(prisma, { role, ...extra });
  async function store(ownerUserId: string | null, over: Record<string, unknown> = {}) {
    const tag = randCode(8).toLowerCase();
    return prisma.storefront.create({ data: { type: 'MERCHANT', slug: `itoc-${tag}`, title: `Gian hàng ${tag}`, ownerUserId, commissionPct: 0.1, ...over } });
  }
  const ownerOf = async (id: string) => (await prisma.storefront.findUniqueOrThrow({ where: { id }, select: { ownerUserId: true } })).ownerUserId;
  const input = (userId: string, expectedOwnerUserId: string | null, expectedOpenOrders = 0) => ({ userId, expectedOwnerUserId, expectedOpenOrders });
  const settled = <T>(ps: Promise<T>[]) => Promise.allSettled(ps);

  it('đổi chủ: ghi chủ mới, sổ admin ở cả hai người, báo cả hai trong ứng dụng', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user('AFFILIATE');
    const s = await store(oldOwner.id);
    const r = await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id));
    expect(r.owner.id).toBe(next.id);
    expect(await ownerOf(s.id)).toBe(next.id);
    const ev = await prisma.userAdminEvent.findMany({ where: { kind: 'STOREFRONT_OWNER', reason: s.id }, orderBy: { userId: 'asc' } });
    expect(ev.map((e) => e.userId).sort()).toEqual([oldOwner.id, next.id].sort());
    expect(ev.every((e) => e.actorId === admin.id && e.fromValue === oldOwner.id && e.toValue === next.id)).toBe(true);
    expect(notify).toHaveBeenCalledWith(next.id, 'STOREFRONT_OWNER_ASSIGNED', { store: s.title });
    expect(notify).toHaveBeenCalledWith(oldOwner.id, 'STOREFRONT_OWNER_REMOVED', { store: s.title });
  });

  it('gian hàng chưa có chủ: gán được, chỉ một dòng sổ, chỉ báo chủ mới', async () => {
    const admin = await user('ADMIN');
    const next = await user();
    const s = await store(null);
    await owners.changeOwner(admin.id, s.id, input(next.id, null));
    expect(await ownerOf(s.id)).toBe(next.id);
    expect(await prisma.userAdminEvent.count({ where: { kind: 'STOREFRONT_OWNER', reason: s.id } })).toBe(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('từ chối: chủ bị khoá, sai vai, đã làm chủ gian hàng khác, gian hàng CTV; DB không đổi', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const s = await store(oldOwner.id);
    const blocked = await user('DEALER', { isBlocked: true });
    const customer = await user('CUSTOMER');
    const staff = await user('STAFF');
    await expect(owners.changeOwner(admin.id, s.id, input(blocked.id, oldOwner.id))).rejects.toBeInstanceOf(BadRequestException);
    await expect(owners.changeOwner(admin.id, s.id, input(customer.id, oldOwner.id))).rejects.toBeInstanceOf(BadRequestException);
    await expect(owners.changeOwner(admin.id, s.id, input(staff.id, oldOwner.id))).rejects.toBeInstanceOf(BadRequestException);
    const busy = await user();
    const busyStore = await store(busy.id);
    await expect(owners.changeOwner(admin.id, s.id, input(busy.id, oldOwner.id))).rejects.toThrow(new RegExp(busyStore.title));
    const ctvOwner = await user('AFFILIATE');
    const ctv = await store(ctvOwner.id, { type: 'CTV', isPartner: false });
    const fresh = await user();
    await expect(owners.changeOwner(admin.id, ctv.id, input(fresh.id, ctvOwner.id))).rejects.toBeInstanceOf(BadRequestException);
    expect(await ownerOf(s.id)).toBe(oldOwner.id);
    expect(await ownerOf(ctv.id)).toBe(ctvOwner.id);
    expect(notify).not.toHaveBeenCalled();
  });

  it('ĐUA: hai admin cùng đổi một gian hàng sang hai người khác nhau (cùng thấy chủ cũ): đúng một lệnh thắng, lệnh kia 409, chủ là người thắng', async () => {
    const [a1, a2, oldOwner, u1, u2] = await Promise.all([user('ADMIN'), user('ADMIN'), user(), user(), user()]);
    const s = await store(oldOwner.id);
    const res = await settled([owners.changeOwner(a1.id, s.id, input(u1.id, oldOwner.id)), owners.changeOwner(a2.id, s.id, input(u2.id, oldOwner.id))]);
    const ok = res.filter((r) => r.status === 'fulfilled');
    const bad = res.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason).toBeInstanceOf(ConflictException);
    const winner = (ok[0] as PromiseFulfilledResult<{ owner: { id: string } }>).value.owner.id;
    expect([u1.id, u2.id]).toContain(winner);
    expect(await ownerOf(s.id)).toBe(winner);
    const loser = winner === u1.id ? u2.id : u1.id;
    expect(await prisma.userAdminEvent.count({ where: { kind: 'STOREFRONT_OWNER', userId: loser } })).toBe(0);
  });

  it('ĐUA: hai admin cùng đổi sang CÙNG một người: một thắng, một 409 (chủ đã đổi hoặc đã là chủ)', async () => {
    const [a1, a2, oldOwner, u1] = await Promise.all([user('ADMIN'), user('ADMIN'), user(), user()]);
    const s = await store(oldOwner.id);
    const res = await settled([owners.changeOwner(a1.id, s.id, input(u1.id, oldOwner.id)), owners.changeOwner(a2.id, s.id, input(u1.id, oldOwner.id))]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await ownerOf(s.id)).toBe(u1.id);
    expect(await prisma.userAdminEvent.count({ where: { kind: 'STOREFRONT_OWNER', userId: u1.id } })).toBe(1);
  });

  it('ĐUA: một người được giao cho hai gian hàng cùng lúc: đúng một gian hàng có người đó, gian hàng kia 409, người đó chỉ làm chủ một gian hàng', async () => {
    const [a1, a2, o1, o2, target] = await Promise.all([user('ADMIN'), user('ADMIN'), user(), user(), user()]);
    const [s1, s2] = [await store(o1.id), await store(o2.id)];
    const res = await settled([owners.changeOwner(a1.id, s1.id, input(target.id, o1.id)), owners.changeOwner(a2.id, s2.id, input(target.id, o2.id))]);
    const ok = res.filter((r) => r.status === 'fulfilled');
    const bad = res.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason).toBeInstanceOf(ConflictException);
    expect(await prisma.storefront.count({ where: { ownerUserId: target.id } })).toBe(1);
    // Gian hàng thua giữ nguyên chủ cũ, không mất chủ.
    const [c1, c2] = await Promise.all([ownerOf(s1.id), ownerOf(s2.id)]);
    expect([c1, c2].filter((c) => c === target.id)).toHaveLength(1);
    expect([c1, c2]).toEqual(expect.arrayContaining([expect.any(String), expect.any(String)]));
  });

  it('ĐUA chéo: hai gian hàng đổi chủ ngược chiều cùng lúc không khoá chéo (mỗi lệnh xong hoặc bị từ chối, không treo, không lỗi 40P01)', async () => {
    const [a1, a2, x, y, z] = await Promise.all([user('ADMIN'), user('ADMIN'), user(), user(), user()]);
    const [s1, s2] = [await store(x.id), await store(y.id)];
    // s1: x → y và s2: y → z chạy cùng lúc. y đang làm chủ s2 nên lệnh đầu 409 nếu chạy trước lệnh sau; nếu sau thì thành công. Không được treo.
    const res = await settled([owners.changeOwner(a1.id, s1.id, input(y.id, x.id)), owners.changeOwner(a2.id, s2.id, input(z.id, y.id))]);
    for (const r of res) if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(ConflictException);
    const [c1, c2] = await Promise.all([ownerOf(s1.id), ownerOf(s2.id)]);
    expect(c2).toBe(z.id);
    expect([x.id, y.id]).toContain(c1);
  });

  it('đơn chưa giao xong: hộp xác nhận đếm đúng; số đếm lệch (đơn mới vào giữa chừng) bị từ chối và không đổi chủ', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id);
    const buyer = await user('CUSTOMER');
    const mk = (status: 'CONFIRMED' | 'SHIPPING' | 'DELIVERED' | 'CANCELLED') =>
      createOrder(prisma, { userId: buyer.id, status, fulfiller: 'MERCHANT', fulfillerStorefrontId: s.id, paymentMethod: 'COD', paymentStatus: 'UNPAID' });
    await mk('CONFIRMED');
    await mk('SHIPPING');
    await mk('DELIVERED');
    await mk('CANCELLED');
    expect((await owners.impact(s.id)).openOrders).toBe(2);
    await expect(owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id, 1))).rejects.toBeInstanceOf(ConflictException);
    expect(await ownerOf(s.id)).toBe(oldOwner.id);
    const r = await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id, 2));
    expect(r.openOrders).toBe(2);
    // Đơn gắn với GIAN HÀNG: chủ mới thấy đủ hai đơn đang mở, không đơn nào đổi tay.
    expect(await prisma.order.count({ where: { fulfillerStorefrontId: s.id, status: { in: ['CONFIRMED', 'SHIPPING'] } } })).toBe(2);
  });

  it('TIỀN: đổi chủ không đụng phiếu đối soát, dòng, tài khoản ngân hàng, đơn; phiếu lập SAU đó dùng tài khoản của gian hàng và báo chủ MỚI', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id, { bankName: 'VCB', bankAccountNo: '0011223344', bankAccountName: 'CONG TY GIAN HANG' });
    const buyer = await user('CUSTOMER', { walletBalance: 0 });
    const product = await prisma.product.create({
      data: {
        storefrontId: s.id, fulfilment: 'MERCHANT', brand: 'IT', slug: `itoc-p-${randCode(6).toLowerCase()}`, name: 'Hũ tự giao', description: 'IT', basePrice: 100_000,
        variations: { create: { sku: `ITOC-${randCode(8)}`, pancakeId: `itoc-${randCode(8)}`, name: 'Hũ', attributes: {}, retailPrice: 100_000, stock: 40 } },
      },
      include: { variations: true },
    });
    const selfShip = (daysAgo: number) =>
      createOrder(prisma, {
        userId: buyer.id, status: 'DELIVERED', deliveredAt: ago(daysAgo), createdAt: ago(daysAgo + 2), fulfiller: 'MERCHANT', fulfillerStorefrontId: s.id, merchantCommissionPct: 0.1,
        paymentMethod: 'WALLET', paymentStatus: 'PAID', subtotal: 100_000, total: 100_000,
        items: { create: { variationId: product.variations[0]!.id, productName: 'Hũ tự giao', variationName: 'Hũ', unitPrice: 100_000, quantity: 1, total: 100_000 } },
      });
    const closed = await selfShip(20);
    const payout = await settlement.createPayout(admin.id, s.id, 'Kỳ cũ');
    expect(payout.lines.map((l) => l.orderId)).toEqual([closed.id]);
    const open = await selfShip(10);
    expect((await settlement.statementFor(s.id)).lines.map((l) => l.orderId)).toEqual([open.id]);

    const snap = async () => ({
      payout: await prisma.merchantPayout.findUniqueOrThrow({ where: { id: payout.id }, include: { lines: true } }),
      store: await prisma.storefront.findUniqueOrThrow({ where: { id: s.id }, select: { bankName: true, bankAccountNo: true, bankAccountName: true, commissionPct: true } }),
      orders: await prisma.order.findMany({ where: { id: { in: [closed.id, open.id] } }, select: { id: true, fulfillerStorefrontId: true, merchantCommissionPct: true, status: true }, orderBy: { id: 'asc' } }),
      statement: (await settlement.statementFor(s.id)).lines.map((l) => [l.orderId, l.netAmount]),
    });
    const before = await snap();
    notify.mockClear();
    await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id, 0));
    const after = await snap();
    expect(after).toEqual(before);
    expect(after.payout.storefrontId).toBe(s.id);
    expect(after.payout.bankInfo).toEqual({ bankName: 'VCB', accountNo: '0011223344', accountName: 'CONG TY GIAN HANG' });

    notify.mockClear();
    const next2 = await settlement.createPayout(admin.id, s.id, 'Kỳ sau đổi chủ');
    expect(next2.lines.map((l) => l.orderId)).toEqual([open.id]);
    expect(next2.bankInfo).toEqual({ bankName: 'VCB', accountNo: '0011223344', accountName: 'CONG TY GIAN HANG' });
    expect(notify).toHaveBeenCalledWith(next.id, 'MERCHANT_PAYOUT_CREATED', expect.any(Object));
    expect(notify).not.toHaveBeenCalledWith(oldOwner.id, 'MERCHANT_PAYOUT_CREATED', expect.anything());

    const imp = await owners.impact(s.id);
    expect(imp.bank).toEqual({ bankName: 'VCB', accountNoMasked: '••••••3344', accountName: 'CONG TY GIAN HANG' });
    expect(JSON.stringify(imp)).not.toContain('0011223344');
  });
});
