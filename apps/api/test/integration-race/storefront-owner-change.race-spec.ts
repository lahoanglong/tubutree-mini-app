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
import { lockSellableStoreRow, merchantOrderRecipient, throwIfOwnerChanged } from '../../src/modules/merchant/partner-store';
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
  const input = (userId: string, expectedOwnerUserId: string | null) => ({ userId, expectedOwnerUserId });
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const settled = <T>(ps: Promise<T>[]) => Promise.allSettled(ps);

  it('đổi chủ: ghi chủ mới, sổ admin ở cả hai người, báo cả hai trong ứng dụng', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user('DEALER');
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

  it('ĐỔI chủ sang người thật khi chủ hiện tại là Đại lý KHÔNG có SĐT, không Zalo, gian hàng chưa có đơn, bảng kê, phiếu, tài khoản ngân hàng: đi thẳng, không có gì để chuyển hướng', async () => {
    const admin = await user('ADMIN');
    const placeholder = await user('DEALER', { phone: null, zaloId: null });
    const real = await user('DEALER', { phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, phoneVerifiedAt: new Date() });
    const s = await store(placeholder.id);
    expect(await owners.impact(s.id)).toMatchObject({
      blockedReason: null,
      bank: null,
      blockers: { openOrders: 0, consignmentOrders: 0, settlementLines: 0, activeLinks: 0, pendingPayouts: 0, pendingReturns: 0, unreceivedReturns: 0, wastePoint: false },
    });
    const r = await owners.changeOwner(admin.id, s.id, input(real.id, placeholder.id));
    expect(r.owner.id).toBe(real.id);
    expect(await ownerOf(s.id)).toBe(real.id);
    const row = await prisma.storefront.findUniqueOrThrow({ where: { id: s.id }, select: { bankName: true, bankAccountNo: true, bankAccountName: true } });
    expect(row).toEqual({ bankName: null, bankAccountNo: null, bankAccountName: null });
    expect(notify).toHaveBeenCalledWith(real.id, 'STOREFRONT_OWNER_ASSIGNED', { store: s.title });
    expect(notify).toHaveBeenCalledWith(placeholder.id, 'STOREFRONT_OWNER_REMOVED', { store: s.title });
  });

  it('THÔNG BÁO ĐƠN MỚI: chủ đọc lúc tính giá đã cũ vì admin đổi chủ trước khi đơn ghi → người nhận là chủ HIỆN TẠI; mất chủ thì không báo ai', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id);
    const quoted = oldOwner.id; // chủ trên giỏ lúc tính giá
    await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id));
    expect(await merchantOrderRecipient(prisma, s.id, quoted)).toBe(next.id);
    // Đua: đổi chủ và đọc người nhận cùng lúc không bao giờ trả chủ đã bị thay quá hai lần đổi.
    const third = await user();
    const [res, recipient] = await Promise.all([settled([owners.changeOwner(admin.id, s.id, input(third.id, next.id))]), merchantOrderRecipient(prisma, s.id, quoted)]);
    expect([next.id, third.id]).toContain(recipient);
    expect(res).toHaveLength(1);
    expect(await merchantOrderRecipient(prisma, s.id, quoted)).toBe(await ownerOf(s.id));
    await prisma.storefront.update({ where: { id: s.id }, data: { ownerUserId: null } });
    expect(await merchantOrderRecipient(prisma, s.id, quoted)).toBeNull();
  });

  it('lần gán đầu GIỮ tài khoản ngân hàng admin đã đặt sẵn (chỉ ĐỔI chủ mới xoá)', async () => {
    const admin = await user('ADMIN');
    const next = await user();
    const s = await store(null, { bankName: 'VCB', bankAccountNo: '7712345601', bankAccountName: 'CTY' });
    await owners.changeOwner(admin.id, s.id, input(next.id, null));
    const kept = await prisma.storefront.findUniqueOrThrow({ where: { id: s.id }, select: { bankName: true, bankAccountNo: true, bankAccountName: true } });
    expect(kept).toEqual({ bankName: 'VCB', bankAccountNo: '7712345601', bankAccountName: 'CTY' });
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
    const affiliate = await user('AFFILIATE');
    await expect(owners.changeOwner(admin.id, s.id, input(blocked.id, oldOwner.id))).rejects.toBeInstanceOf(BadRequestException);
    await expect(owners.changeOwner(admin.id, s.id, input(customer.id, oldOwner.id))).rejects.toBeInstanceOf(BadRequestException);
    await expect(owners.changeOwner(admin.id, s.id, input(staff.id, oldOwner.id))).rejects.toBeInstanceOf(BadRequestException);
    await expect(owners.changeOwner(admin.id, s.id, input(affiliate.id, oldOwner.id))).rejects.toThrow(/Cộng tác viên/);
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

  it('ĐUA chéo: hai gian hàng hoán đổi chủ cho nhau cùng lúc cùng khoá hai chủ theo thứ tự id, không khoá chéo (mỗi lệnh xong hoặc bị từ chối, không treo, không lỗi 40P01)', async () => {
    const [a1, a2, x, y] = await Promise.all([user('ADMIN'), user('ADMIN'), user(), user()]);
    const [s1, s2] = [await store(x.id), await store(y.id)];
    // s1: x → y và s2: y → x. Mỗi lệnh khoá CẢ HAI chủ (chủ cũ và chủ mới); nếu khoá theo thứ tự lệnh thì hai lệnh giữ chéo nhau và treo/40P01.
    const res = await settled([owners.changeOwner(a1.id, s1.id, input(y.id, x.id)), owners.changeOwner(a2.id, s2.id, input(x.id, y.id))]);
    for (const r of res) if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(ConflictException);
    expect(res.some((r) => r.status === 'rejected' && String((r.reason as Error).message).includes('40P01'))).toBe(false);
    // Khoá duy nhất: không bao giờ một người làm chủ hai gian hàng.
    expect(await prisma.storefront.count({ where: { ownerUserId: x.id } })).toBeLessThanOrEqual(1);
    expect(await prisma.storefront.count({ where: { ownerUserId: y.id } })).toBeLessThanOrEqual(1);
  });

  const buyerOrder = async (storeId: string, status: 'CONFIRMED' | 'SHIPPING' | 'DELIVERED' | 'CANCELLED' | 'RETURNED', over: Record<string, unknown> = {}) => {
    const buyer = await user('CUSTOMER');
    return createOrder(prisma, { userId: buyer.id, status, fulfiller: 'MERCHANT', fulfillerStorefrontId: storeId, paymentMethod: 'COD', paymentStatus: 'UNPAID', ...over });
  };

  it('CHẶN: còn đơn chưa giao xong (kể cả đang giao dở), đơn đã giao chưa lên phiếu, phiếu chưa tất toán → 409 nêu lý do, chủ không đổi, không báo', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id);
    await buyerOrder(s.id, 'CANCELLED');
    expect(await owners.impact(s.id)).toMatchObject({ blockedReason: null });
    const shipping = await buyerOrder(s.id, 'SHIPPING');
    expect((await owners.impact(s.id)).blockers.openOrders).toBe(1);
    await expect(owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id))).rejects.toThrow(/1 đơn tự giao chưa giao xong/);
    await prisma.order.update({ where: { id: shipping.id }, data: { status: 'DELIVERED', deliveredAt: ago(1), deliveredEffectsAt: new Date() } });
    await expect(owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id))).rejects.toThrow(/1 khoản chờ đối soát chưa lên phiếu/);
    expect(await ownerOf(s.id)).toBe(oldOwner.id);
    expect(notify).not.toHaveBeenCalled();
    expect(await prisma.userAdminEvent.count({ where: { kind: 'STOREFRONT_OWNER', reason: s.id } })).toBe(0);
  });

  it('CHẶN: lần gán đầu cũng bị chặn khi gian hàng đã có đơn (đếm thật), chỉ gian hàng thật sự trống mới gán thẳng', async () => {
    const admin = await user('ADMIN');
    const next = await user();
    const withOrder = await store(null);
    await buyerOrder(withOrder.id, 'CONFIRMED');
    await expect(owners.changeOwner(admin.id, withOrder.id, input(next.id, null))).rejects.toThrow(/chưa giao xong/);
    expect(await ownerOf(withOrder.id)).toBeNull();
    const empty = await store(null);
    await owners.changeOwner(admin.id, empty.id, input(next.id, null));
    expect(await ownerOf(empty.id)).toBe(next.id);
  });

  it('ĐUA: đơn mới vào đúng lúc đổi chủ — đơn giữ khoá dòng gian hàng đang ghi thì lệnh đổi chủ chờ, thấy đơn và bị từ chối; chủ không đổi', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id);
    const buyer = await user('CUSTOMER');
    let held!: () => void;
    const lockTaken = new Promise<void>((r) => (held = r));
    // Mô phỏng lệnh đặt đơn: giữ KEY SHARE trên dòng gian hàng (như assertPartnerStoresInTx), ghi đơn rồi mới commit.
    const placing = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "storefronts" WHERE "id" = ${s.id} FOR KEY SHARE`;
        held();
        await sleep(600);
        await createOrder(tx as unknown as PrismaService, { userId: buyer.id, status: 'CONFIRMED', fulfiller: 'MERCHANT', fulfillerStorefrontId: s.id, paymentMethod: 'COD', paymentStatus: 'UNPAID' });
      },
      { timeout: 20_000 },
    );
    await lockTaken;
    const change = owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id));
    const [placed, changed] = await Promise.allSettled([placing, change]);
    expect(placed.status).toBe('fulfilled');
    expect(changed.status).toBe('rejected');
    expect((changed as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    expect(String((changed as PromiseRejectedResult).reason.message)).toMatch(/1 đơn tự giao chưa giao xong/);
    expect(await ownerOf(s.id)).toBe(oldOwner.id);
  });

  it('ĐUA: đổi chủ xong TRƯỚC khi đơn kịp giữ khoá thì đơn thuộc chủ mới (không có đơn nào của chủ cũ bị chuyển tay)', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id);
    await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id));
    const o = await buyerOrder(s.id, 'CONFIRMED');
    expect(o.fulfillerStorefrontId).toBe(s.id);
    expect(await ownerOf(s.id)).toBe(next.id);
  });

  it('TIỀN: đổi chủ bị chặn tới khi A tất toán; đổi xong tài khoản bị xoá, chưa nhập thì chưa lập phiếu; B nhập tài khoản của mình thì phiếu cũ của A bị che số và phiếu mới chụp tài khoản của B', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id, { bankName: 'VCB', bankAccountNo: '7712345601', bankAccountName: 'CONG TY GIAN HANG' });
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
    const sold = await selfShip(20);
    // A đã bán, chưa lập phiếu: đổi chủ phải bị chặn (đường chuyển hướng tiền: B đổi số tài khoản rồi admin lập phiếu).
    await expect(owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id))).rejects.toThrow(/1 khoản chờ đối soát chưa lên phiếu/);
    expect(await ownerOf(s.id)).toBe(oldOwner.id);
    // Lập phiếu (chụp tài khoản của A) nhưng chưa chuyển tiền: vẫn chặn.
    const payout = await settlement.createPayout(admin.id, s.id, 'Kỳ của A');
    expect(payout.lines.map((l) => l.orderId)).toEqual([sold.id]);
    await expect(owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id))).rejects.toThrow(/1 phiếu đối soát chưa tất toán/);
    // Chuyển tiền xong thì sạch: đổi được.
    await settlement.markPayoutPaid(admin.id, payout.id, 'CK-1');
    expect((await owners.impact(s.id)).blockedReason).toBeNull();
    notify.mockClear();
    await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id));
    expect(await ownerOf(s.id)).toBe(next.id);
    // Phiếu đã lập không đổi, dòng không đổi.
    const kept = await prisma.merchantPayout.findUniqueOrThrow({ where: { id: payout.id }, include: { lines: true } });
    expect(kept.bankInfo).toEqual({ bankName: 'VCB', accountNo: '7712345601', accountName: 'CONG TY GIAN HANG' });
    expect(kept.lines.map((l) => l.orderId)).toEqual([sold.id]);
    // ĐỔI chủ xoá tài khoản ngân hàng của gian hàng: doanh thu của B không chảy vào tài khoản của A, B chưa nhập thì chưa lập được phiếu.
    const bare = await prisma.storefront.findUniqueOrThrow({ where: { id: s.id }, select: { bankName: true, bankBin: true, bankAccountNo: true, bankAccountName: true } });
    expect(bare).toEqual({ bankName: null, bankBin: null, bankAccountNo: null, bankAccountName: null });
    const fresh = await selfShip(10);
    await expect(settlement.createPayout(admin.id, s.id, 'Kỳ của B')).rejects.toThrow(/chưa có tài khoản ngân hàng nhận tiền/);
    expect(await prisma.merchantPayout.count({ where: { storefrontId: s.id, status: 'PENDING' } })).toBe(0);
    // B nhập tài khoản của mình: phiếu cũ của A chỉ còn 4 số cuối (số khác số hiện tại), số của B thấy đủ; phiếu mới chụp tài khoản của B.
    await prisma.storefront.update({ where: { id: s.id }, data: { bankName: 'ACB', bankAccountNo: '5566778899', bankAccountName: 'B' } });
    const view = await settlement.myStatement(next.id);
    const shown = view.payouts.find((p) => p.id === payout.id)!;
    expect((shown.bankInfo as { accountNo: string }).accountNo).toBe('••••••5601');
    expect(JSON.stringify(view)).not.toContain('7712345601');
    const forB = await settlement.createPayout(admin.id, s.id, 'Kỳ của B');
    expect(forB.lines.map((l) => l.orderId)).toEqual([fresh.id]);
    expect(forB.bankInfo).toEqual({ bankName: 'ACB', accountNo: '5566778899', accountName: 'B' });
    expect((await owners.impact(s.id)).bank).toEqual({ bankName: 'ACB', accountNoMasked: '••••••8899', accountName: 'B' });
  });

  it('KHÔNG KẸT: đơn đã giao nhưng chưa thu tiền (chuyển khoản chưa PAID) và đơn huỷ không bao giờ lên phiếu nên không chặn đổi chủ', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id);
    await buyerOrder(s.id, 'DELIVERED', { deliveredAt: ago(30), deliveredEffectsAt: new Date(), paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' });
    await buyerOrder(s.id, 'CANCELLED');
    expect((await owners.impact(s.id)).blockedReason).toBeNull();
    await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id));
    expect(await ownerOf(s.id)).toBe(next.id);
  });

  async function consignmentStore(ownerId: string | null) {
    const s = await store(ownerId);
    const tag = randCode(6).toLowerCase();
    const product = await prisma.product.create({
      data: {
        storefrontId: s.id, fulfilment: 'TUBU', brand: 'IT', slug: `itoc-c-${tag}`, name: 'Hàng giao hộ', description: 'IT', basePrice: 50_000,
        variations: { create: { sku: `ITOC-C-${tag}`, pancakeId: `itoc-c-${tag}`, name: 'Hũ', attributes: {}, retailPrice: 50_000, stock: 30 } },
      },
      include: { variations: true },
    });
    const variation = product.variations[0]!;
    await prisma.merchantPancakeLink.create({ data: { storefrontId: s.id, productId: product.id, variationId: variation.id, linkedAt: ago(60) } });
    return { s, variation };
  }
  const consignmentOrder = async (variationId: string, status: 'CONFIRMED' | 'SHIPPING' | 'DELIVERED', over: Record<string, unknown> = {}) => {
    const buyer = await user('CUSTOMER', { walletBalance: 0 });
    return createOrder(prisma, {
      userId: buyer.id, status, fulfiller: 'TUBU', paymentMethod: 'WALLET', paymentStatus: 'PAID', subtotal: 50_000, total: 50_000, createdAt: ago(2),
      items: { create: { variationId, productName: 'Hàng giao hộ', variationName: 'Hũ', unitPrice: 50_000, quantity: 1, total: 50_000 } },
      ...over,
    });
  };

  it('M1 CHẶN: đơn có hàng Tubu giao hộ đang CONFIRMED hoặc SHIPPING (chưa DELIVERED) chặn đổi chủ — tiền của nó lên phiếu SAU khi đổi sẽ về chủ mới', async () => {
    for (const status of ['CONFIRMED', 'SHIPPING'] as const) {
      const admin = await user('ADMIN');
      const oldOwner = await user();
      const next = await user();
      const { s, variation } = await consignmentStore(oldOwner.id);
      const o = await consignmentOrder(variation.id, status);
      const imp = await owners.impact(s.id);
      expect(imp.blockers.consignmentOrders).toBe(1);
      await expect(owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id))).rejects.toThrow(/1 đơn có hàng Tubu giao hộ chưa bán xong/);
      expect(await ownerOf(s.id)).toBe(oldOwner.id);
      expect(o.fulfiller).toBe('TUBU');
    }
  });

  it('M1b CHẶN: liên kết hàng Tubu giao hộ còn hiệu lực (chưa có đơn nào) chặn đổi chủ — hàng của chủ cũ còn bán, tiền bán sau về chủ mới; gỡ liên kết thì đổi được', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const { s } = await consignmentStore(oldOwner.id);
    expect((await owners.impact(s.id)).blockers.activeLinks).toBe(1);
    await expect(owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id))).rejects.toThrow(/1 liên kết hàng Tubu giao hộ còn hiệu lực/);
    expect(await ownerOf(s.id)).toBe(oldOwner.id);
    await prisma.merchantPancakeLink.updateMany({ where: { storefrontId: s.id }, data: { unlinkedAt: new Date() } });
    await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id));
    expect(await ownerOf(s.id)).toBe(next.id);
  });

  it('M1: hàng giao hộ đã giao nhưng chưa lên phiếu cũng chặn; gian hàng không có hàng giao hộ nào thì không bị chặn vì phần này', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const { s, variation } = await consignmentStore(oldOwner.id);
    await consignmentOrder(variation.id, 'DELIVERED', { deliveredAt: ago(1), deliveredEffectsAt: new Date() });
    await expect(owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id))).rejects.toThrow(/Chưa giao được cho người khác/);
    const clean = await store(await user().then((u) => u.id));
    expect((await owners.impact(clean.id)).blockers.consignmentOrders).toBe(0);
  });

  it('M3a KHÔNG KẸT: trả một phần chỉ món có paidTotal = 0 (giá niêm yết còn, khách không trả đồng nào) không tạo khoản đối soát nên không chặn đổi chủ mãi mãi', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id, { bankName: 'VCB', bankAccountNo: '7712345601', bankAccountName: 'CTY' });
    const buyer = await user('CUSTOMER', { walletBalance: 0 });
    const product = await prisma.product.create({
      data: {
        storefrontId: s.id, fulfilment: 'MERCHANT', brand: 'IT', slug: `itoc-z-${randCode(6).toLowerCase()}`, name: 'Hũ', description: 'IT', basePrice: 100_000,
        variations: { create: { sku: `ITOC-Z-${randCode(8)}`, pancakeId: `itoc-z-${randCode(8)}`, name: 'Hũ', attributes: {}, retailPrice: 100_000, stock: 40 } },
      },
      include: { variations: true },
    });
    const vid = product.variations[0]!.id;
    const order = await createOrder(prisma, {
      userId: buyer.id, status: 'DELIVERED', deliveredAt: ago(20), createdAt: ago(22), deliveredEffectsAt: new Date(), fulfiller: 'MERCHANT', fulfillerStorefrontId: s.id,
      merchantCommissionPct: 0.1, paymentMethod: 'WALLET', paymentStatus: 'PAID', subtotal: 150_000, total: 100_000,
      items: {
        create: [
          { variationId: vid, productName: 'Hũ', variationName: 'Hũ', unitPrice: 100_000, quantity: 1, total: 100_000, paidTotal: 100_000 },
          { variationId: vid, productName: 'Món trả bằng mã giảm', variationName: 'Hũ', unitPrice: 50_000, quantity: 1, total: 50_000, paidTotal: 0 },
        ],
      },
    });
    const payout = await settlement.createPayout(admin.id, s.id, 'Kỳ cũ');
    await settlement.markPayoutPaid(admin.id, payout.id, 'CK-Z');
    const freeItem = await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id, paidTotal: 0 } });
    await prisma.returnRequest.create({
      data: { orderId: order.id, userId: buyer.id, reason: 'Hỏng', status: 'APPROVED', fullReturn: false, shippingRefund: 0, receivedAt: new Date(), reviewedAt: new Date(), items: { create: { orderItemId: freeItem.id, quantity: 1 } } },
    });
    expect((await owners.impact(s.id)).blockedReason).toBeNull();
    await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id));
    expect(await ownerOf(s.id)).toBe(next.id);
  });

  it('M2: chủ cũ bấm Lưu (tìm gian hàng theo chủ rồi ghi theo id) đúng lúc admin đổi chủ — ghi kèm điều kiện vẫn là chủ trượt (P2025 → 409), tài khoản của chủ cũ KHÔNG dính vào gian hàng của chủ mới', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id);
    // Chủ cũ đã tìm thấy gian hàng (ownerUserId = oldOwner) trước khi admin đổi chủ.
    const found = await prisma.storefront.findFirstOrThrow({ where: { ownerUserId: oldOwner.id } });
    await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id));
    let err: unknown;
    try {
      await prisma.storefront.update({ where: { id: found.id, ownerUserId: oldOwner.id }, data: { bankName: 'TCB', bankAccountNo: '9990001112', bankAccountName: 'CHU CU' } });
    } catch (e) {
      err = e;
    }
    expect((err as { code?: string }).code).toBe('P2025');
    await expect(throwIfOwnerChanged(prisma, err, s.id, oldOwner.id)).rejects.toMatchObject({ status: 409 });
    const row = await prisma.storefront.findUniqueOrThrow({ where: { id: s.id }, select: { ownerUserId: true, bankAccountNo: true } });
    expect(row).toEqual({ ownerUserId: next.id, bankAccountNo: null });
    // Chủ mới ghi bình thường được.
    await prisma.storefront.update({ where: { id: s.id, ownerUserId: next.id }, data: { bankAccountNo: '5566778899' } });
  });

  /** Người thật vừa mở /merchant: hệ thống tự tạo gian hàng trống với slug = mã giới thiệu của họ. */
  async function userWithSelfStore(role: UserRole = 'DEALER') {
    const u = await user(role);
    const self = await store(u.id, { type: role === 'DEALER' ? 'MERCHANT' : 'CTV', isPartner: role === 'DEALER', slug: u.referralCode.toLowerCase(), title: `Gian hàng của ${u.fullName}` });
    await prisma.storefrontCollection.create({ data: { storefrontId: self.id, title: 'Sản phẩm nổi bật', sortOrder: 0 } });
    return { u, self };
  }

  it('M4: người nhận có gian hàng TRỐNG tự tạo vẫn được giao gian hàng khác — gian hàng trống chỉ bị gỡ chủ, không xoá gì (slug, bộ sưu tập còn nguyên), ghi sổ', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const { u, self } = await userWithSelfStore();
    const s = await store(oldOwner.id);
    expect((await owners.impact(s.id, u.id)).userStore).toEqual({ title: self.title, releasable: true });
    const r = await owners.changeOwner(admin.id, s.id, input(u.id, oldOwner.id));
    expect(r.releasedStore).toEqual({ id: self.id, title: self.title });
    expect(await ownerOf(s.id)).toBe(u.id);
    const kept = await prisma.storefront.findUniqueOrThrow({ where: { id: self.id }, include: { collections: true } });
    expect(kept.ownerUserId).toBeNull();
    expect(kept.slug).toBe(u.referralCode.toLowerCase());
    expect(kept.collections).toHaveLength(1);
    expect(await prisma.userAdminEvent.count({ where: { kind: 'STOREFRONT_OWNER', userId: u.id, reason: `${self.id}:EMPTY_RELEASED` } })).toBe(1);
  });

  it('M4 CHẶN: gian hàng của người nhận có sản phẩm / đã công khai / có tài khoản ngân hàng / không phải tự tạo (slug khác mã) thì 409, không gỡ gì', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const s = await store(oldOwner.id);
    const withProduct = await userWithSelfStore();
    await prisma.product.create({ data: { storefrontId: withProduct.self.id, fulfilment: 'MERCHANT', brand: 'IT', slug: `itoc-m4-${randCode(6).toLowerCase()}`, name: 'Hũ', description: 'IT', basePrice: 10_000 } });
    const published = await userWithSelfStore();
    await prisma.storefront.update({ where: { id: published.self.id }, data: { isPublished: true } });
    const withBank = await userWithSelfStore();
    await prisma.storefront.update({ where: { id: withBank.self.id }, data: { bankAccountNo: '7712345601' } });
    const foreign = await user();
    const notSelf = await store(foreign.id, { type: 'CTV', isPartner: false });
    for (const p of [withProduct.u, published.u, withBank.u, foreign]) {
      await expect(owners.changeOwner(admin.id, s.id, input(p.id, oldOwner.id))).rejects.toThrow(/đang có dữ liệu/);
      expect(await ownerOf(s.id)).toBe(oldOwner.id);
    }
    expect((await owners.impact(s.id, withProduct.u.id)).userStore).toMatchObject({ releasable: false });
    expect(await ownerOf(notSelf.id)).toBe(foreign.id);
    expect(await ownerOf(withProduct.self.id)).toBe(withProduct.u.id);
  });

  it('M4 ĐUA: hai admin cùng giao HAI gian hàng cho cùng một người (có gian hàng trống): đúng một lệnh thắng, người đó chỉ làm chủ một gian hàng, gian hàng khu của người thắng KHÔNG bị gỡ khi lệnh thua', async () => {
    for (let round = 0; round < 3; round++) {
      const [a1, a2, o1, o2] = await Promise.all([user('ADMIN'), user('ADMIN'), user(), user()]);
      const { u, self } = await userWithSelfStore();
      const [s1, s2] = [await store(o1.id), await store(o2.id)];
      const res = await settled([owners.changeOwner(a1.id, s1.id, input(u.id, o1.id)), owners.changeOwner(a2.id, s2.id, input(u.id, o2.id))]);
      expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const bad = res.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
      expect(bad.reason).toBeInstanceOf(ConflictException);
      // Lệnh thua thấy người đó đã làm chủ gian hàng KHÔNG tự tạo (gian hàng vừa nhận): không được gỡ nó.
      expect(await prisma.storefront.count({ where: { ownerUserId: u.id } })).toBe(1);
      const owned = await prisma.storefront.findFirstOrThrow({ where: { ownerUserId: u.id } });
      expect([s1.id, s2.id]).toContain(owned.id);
      expect(await ownerOf(self.id)).toBeNull();
    }
  });

  /** Đăng sản phẩm như MerchantService.createProduct: khoá dòng gian hàng KEY SHARE + kiểm lại chủ trong cùng transaction rồi ghi. */
  const addProductAsOwner = (storeId: string, ownerId: string, slug: string, hold = 0) =>
    prisma.$transaction(
      async (tx) => {
        await lockSellableStoreRow(tx, storeId, ownerId);
        await tx.product.create({ data: { storefrontId: storeId, fulfilment: 'MERCHANT', brand: 'IT', slug, name: 'Hũ', description: 'IT', basePrice: 10_000 } });
        if (hold) await sleep(hold);
      },
      { timeout: 20_000 },
    );

  it('M4 ĐUA: người nhận vừa thêm sản phẩm (qua đường đăng thật: khoá dòng + kiểm chủ) đúng lúc được giao — hoặc sản phẩm được ghi và lệnh giao bị từ chối, hoặc gian hàng trống bị gỡ chủ và sản phẩm bị TỪ CHỐI (409); KHÔNG BAO GIỜ có sản phẩm nằm ở gian hàng không chủ', async () => {
    let released = 0;
    let refused = 0;
    for (let round = 0; round < 8; round++) {
      const admin = await user('ADMIN');
      const oldOwner = await user();
      const { u, self } = await userWithSelfStore();
      const s = await store(oldOwner.id);
      const slug = `itoc-m4r-${randCode(6).toLowerCase()}`;
      const [change, add] = await Promise.allSettled([owners.changeOwner(admin.id, s.id, input(u.id, oldOwner.id)), addProductAsOwner(self.id, u.id, slug)]);
      expect(await prisma.storefront.count({ where: { ownerUserId: u.id } })).toBe(1);
      const stored = await prisma.product.count({ where: { slug } });
      if (change.status === 'fulfilled') {
        released += 1;
        expect(await ownerOf(self.id)).toBeNull();
        expect(await ownerOf(s.id)).toBe(u.id);
        expect(add.status).toBe('rejected');
        expect((add as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
        expect(stored).toBe(0);
      } else {
        refused += 1;
        expect(change.reason).toBeInstanceOf(ConflictException);
        expect(add.status).toBe('fulfilled');
        expect(stored).toBe(1);
        expect(await ownerOf(self.id)).toBe(u.id);
        expect(await ownerOf(s.id)).toBe(oldOwner.id);
      }
    }
    expect(released + refused).toBe(8);
  });

  it('M4 ĐUA (xác định): sản phẩm đang ghi giữ khoá dòng gian hàng trống thì lệnh giao CHỜ rồi thấy sản phẩm và từ chối; sau khi gỡ chủ thì đăng sản phẩm bị 409', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const { u, self } = await userWithSelfStore();
    const s = await store(oldOwner.id);
    const adding = addProductAsOwner(self.id, u.id, `itoc-m4d-${randCode(6).toLowerCase()}`, 600);
    await sleep(150);
    const [added, changed] = await Promise.allSettled([adding, owners.changeOwner(admin.id, s.id, input(u.id, oldOwner.id))]);
    expect(added.status).toBe('fulfilled');
    expect(changed.status).toBe('rejected');
    expect((changed as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    expect(await ownerOf(self.id)).toBe(u.id);
    // Gian hàng trống khác: gỡ chủ xong thì đăng sản phẩm vào đó (form mở từ trước) bị từ chối, không có sản phẩm nào lọt vào gian hàng không chủ.
    const second = await userWithSelfStore();
    const oldOwner2 = await user();
    const s2 = await store(oldOwner2.id);
    await owners.changeOwner(admin.id, s2.id, input(second.u.id, oldOwner2.id));
    await expect(addProductAsOwner(second.self.id, second.u.id, `itoc-m4e-${randCode(6).toLowerCase()}`)).rejects.toBeInstanceOf(ConflictException);
    expect(await prisma.product.count({ where: { storefrontId: second.self.id } })).toBe(0);
  });

  it('M4: gian hàng trống đã gỡ chủ GIỮ LẠI cho đúng người tạo (slug = mã giới thiệu): admin không giao được cho người khác, giao lại cho chính họ được', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const other = await user();
    const { u, self } = await userWithSelfStore();
    const s = await store(oldOwner.id);
    await owners.changeOwner(admin.id, s.id, input(u.id, oldOwner.id));
    expect(await ownerOf(self.id)).toBeNull();
    await expect(owners.changeOwner(admin.id, self.id, input(other.id, null))).rejects.toThrow(/giữ lại cho chính người tạo ra nó/);
    expect(await ownerOf(self.id)).toBeNull();
  });

  it('M6: gian hàng CTV, kể cả CTV đang bật cờ đối tác (isPartner), không đổi chủ được: chặn theo LOẠI gian hàng', async () => {
    const admin = await user('ADMIN');
    const owner = await user('AFFILIATE');
    const next = await user();
    const ctvPartner = await store(owner.id, { type: 'CTV', isPartner: true });
    await expect(owners.changeOwner(admin.id, ctvPartner.id, input(next.id, owner.id))).rejects.toThrow(/loại MERCHANT/);
    expect(await ownerOf(ctvPartner.id)).toBe(owner.id);
  });

  it('M7 CHẶN: chủ hiện tại đứng tên điểm nhận Đổi rác đang hoạt động (OWNER) thì không đổi chủ; điểm tạm dừng thì được', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id);
    const point = await prisma.wastePoint.create({
      data: { kind: 'PARTNER', name: `Điểm IT ${randCode(4)}`, addressLine: '1 IT', provinceCode: '79', provinceName: 'TP.HCM', communeCode: '00001', communeName: 'P IT', status: 'ACTIVE', monthlyQuotaPoints: 1000 },
    });
    await prisma.wastePointStaff.create({ data: { pointId: point.id, userId: oldOwner.id, role: 'OWNER', isActive: true } });
    expect((await owners.impact(s.id)).blockers.wastePoint).toBe(true);
    await expect(owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id))).rejects.toThrow(/điểm nhận Đổi rác/);
    expect(await ownerOf(s.id)).toBe(oldOwner.id);
    await prisma.wastePoint.update({ where: { id: point.id }, data: { status: 'PAUSED' } });
    await owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id));
    expect(await ownerOf(s.id)).toBe(next.id);
  });

  it('CHẶN: đơn bị trả/hoàn chưa trừ vào phiếu và yêu cầu trả hàng đang chờ duyệt cũng chặn đổi chủ', async () => {
    const admin = await user('ADMIN');
    const oldOwner = await user();
    const next = await user();
    const s = await store(oldOwner.id);
    const delivered = await buyerOrder(s.id, 'DELIVERED', { deliveredAt: ago(1), deliveredEffectsAt: new Date() });
    await prisma.returnRequest.create({ data: { orderId: delivered.id, userId: delivered.userId, reason: 'Hỏng', status: 'REQUESTED' } });
    expect((await owners.impact(s.id)).blockers.pendingReturns).toBe(1);
    await expect(owners.changeOwner(admin.id, s.id, input(next.id, oldOwner.id))).rejects.toThrow(/yêu cầu trả hàng chờ duyệt/);
    const refunded = await store(await user().then((u) => u.id));
    await buyerOrder(refunded.id, 'RETURNED', { paymentMethod: 'COD', paymentStatus: 'REFUNDED' });
    expect((await owners.impact(refunded.id)).blockers.settlementLines).toBeGreaterThan(0);
  });
});
