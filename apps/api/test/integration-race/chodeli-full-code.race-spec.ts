import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { CheckoutService } from '../../src/modules/checkout/checkout.service';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { PricingService } from '../../src/modules/pricing/pricing.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PancakeOrderService } from '../../src/modules/integrations/pancake/pancake-order.service';
import { GomdonOrderService } from '../../src/modules/integrations/gomdon/gomdon-order.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { RewardPointsService } from '../../src/modules/wallet/reward-points.service';
import { WalletService } from '../../src/modules/wallet/wallet.service';
import { WalletLedgerService } from '../../src/modules/wallet/wallet-ledger.service';
import { ComboService } from '../../src/modules/storefront/combo.service';
import { StorefrontService } from '../../src/modules/storefront/storefront.service';
import { ImageRegistryStale } from '../../src/modules/catalog/image-registry-stale';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { LifecycleService } from '../../src/modules/lifecycle/lifecycle.service';
import { CashbackService } from '../../src/modules/cashback/cashback.service';
import { CashbackProviderRegistry } from '../../src/modules/cashback/providers/cashback-provider.registry';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { readChodeliPartnerOrderEnv } from '../../src/modules/integrations/chodeli/chodeli-partner-order.config';
import { ChodeliPartnerOrderSender, PARTNER_SIGNATURE_HEADER, signPartnerInboundBody } from '../../src/modules/integrations/chodeli/chodeli-partner-order.sender';
import { FULL_CODE_ACTION, FULL_CODE_UNDO_ACTION, runFullCodes, type ErpProduct } from '../../src/modules/integrations/chodeli/chodeli-full-code';
import { createUser, pinConfig, randCode, warmPool } from './helpers';

const SECRET = 'partner-secret-not-for-prod-0123456789';

/**
 * Khách đặt món Chợ Deli bằng giỏ và thanh toán thật, trên Postgres thật; đơn gửi qua HTTP thật tới một máy chủ giả tra món theo mã đầy đủ
 * như `createPartnerInboundOrder` của ERP. Trước khi đổi mã đơn không về được, đổi xong thì về, hoàn tác trả lại y như cũ.
 */
describe('Mã món Chợ Deli đầy đủ (real Postgres, ERP giả qua HTTP)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let server: Server;
  let storefrontId = '';
  const restores: (() => Promise<void>)[] = [];
  const drafts: { externalOrderId: string; items: { productId: string; qty: number }[] }[] = [];
  let calls = 0;

  const tag = randCode(5).toLowerCase();
  const erpOf = (name: string, over: Partial<ErpProduct> = {}): ErpProduct => ({ id: `cmit${tag}${randCode(16).toLowerCase()}`, name, unit: 'kg', active: true, type: 'STANDARD', ...over });
  const rau = erpOf('Rau muống');
  const mi = erpOf('Mì gói', { unit: 'Thùng', type: 'MUA_HO' });
  const tom = erpOf('Tôm sú sống');
  const erp = [rau, mi, tom];
  const short = (p: ErpProduct) => `CDL-${p.id.slice(-8).toUpperCase()}`;
  const variationOf: Record<string, string> = {};

  const snapshot = () =>
    prisma.product.findMany({
      where: { storefrontId },
      orderBy: { slug: 'asc' },
      select: { slug: true, name: true, isActive: true, updatedAt: true, variations: { select: { id: true, sku: true, name: true, retailPrice: true, stock: true, isActive: true, attributes: true } } },
    });
  const skus = async () => (await snapshot()).flatMap((p) => p.variations.map((v) => v.sku)).sort();
  const auditCount = async (action: string) => {
    const ids = (await prisma.product.findMany({ where: { storefrontId }, select: { id: true } })).map((p) => p.id);
    return prisma.adminAuditLog.count({ where: { action, targetIds: { hasSome: ids } } });
  };

  async function item(p: ErpProduct, name: string) {
    const created = await prisma.product.create({
      data: {
        storefrontId,
        fulfilment: 'MERCHANT',
        brand: 'Chợ Deli',
        slug: `cdl-${p.id}`,
        name,
        description: 'IT',
        basePrice: 60_000,
        variations: { create: { sku: short(p), name, attributes: {}, retailPrice: 60_000, stock: 50 } },
      },
      include: { variations: true },
    });
    variationOf[p.id] = created.variations[0]!.id;
  }

  async function order(p: ErpProduct): Promise<string> {
    const u = await createUser(prisma);
    const a = await prisma.address.create({
      data: { userId: u.id, recipient: 'Khach IT', phone: '0900000123', province: 'Hồ Chí Minh', district: '', ward: 'Phường Sài Gòn', street: '1 Duong IT', provinceCode: '84_VN129', districtCode: '', wardCode: '84_VN129100' },
    });
    await moduleRef.get(CartService).addItem(u.id, { variationId: variationOf[p.id]!, quantity: 2 });
    await moduleRef.get(CheckoutService).placeOrder(u.id, { addressId: a.id, paymentMethod: 'COD' } as never, `itfc-${randCode(12)}`);
    return (await prisma.order.findFirstOrThrow({ where: { userId: u.id }, select: { code: true } })).code;
  }

  const sender = () => {
    const { port } = server.address() as AddressInfo;
    const env = {
      NODE_ENV: 'test',
      PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true',
      PARTNER_B2C_ORDER_WEBHOOK_SECRET: SECRET,
      PARTNER_B2C_ORDER_WEBHOOK_URL: `http://127.0.0.1:${port}/api/partner/orders/inbound`,
    } as unknown as NodeJS.ProcessEnv;
    return new ChodeliPartnerOrderSender(prisma, () => readChodeliPartnerOrderEnv(env));
  };

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c: Buffer) => (raw += c.toString('utf8')));
      req.on('end', () => {
        calls += 1;
        const answer = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
        if (req.headers[PARTNER_SIGNATURE_HEADER] !== signPartnerInboundBody(SECRET, raw)) return answer(401, { error: 'Unauthorized' });
        const body = JSON.parse(raw) as (typeof drafts)[number] & { deliveryDate: string };
        const missing = body.items.map((i) => i.productId).filter((id) => !erp.some((p) => p.id === id && p.type === 'STANDARD'));
        if (missing.length > 0) return answer(409, { code: 'ITEM_UNAVAILABLE', unavailableItems: missing });
        if (!/^\d{4}-\d{2}-\d{2}$/.test(body.deliveryDate)) return answer(400, { code: 'VALIDATION' });
        drafts.push(body);
        return answer(201, { ok: true, draftId: 'd1', duplicate: false });
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        AnalyticsEventsService,
        CartService,
        CheckoutService,
        CouponsService,
        PricingService,
        LoyaltyService,
        AffiliateService,
        RewardPointsService,
        WalletService,
        WalletLedgerService,
        CashbackService,
        OrderReversalService,
        OrderStatusService,
        ComboService,
        StorefrontService,
        ImageRegistryStale,
        FlashSaleService,
        { provide: NotificationsService, useValue: { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true) } },
        { provide: PancakeOrderService, useValue: { enqueuePush: jest.fn().mockResolvedValue(undefined) } },
        { provide: GomdonOrderService, useValue: { isRecyclingEnabled: jest.fn().mockResolvedValue(false), enqueuePush: jest.fn() } },
        { provide: LifecycleService, useValue: { notifyWishlistPriceDrop: jest.fn().mockResolvedValue(undefined) } },
        { provide: CashbackProviderRegistry, useValue: { all: () => [] } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    const owner = await createUser(prisma, { role: 'DEALER' });
    storefrontId = (
      await prisma.storefront.create({ data: { type: 'MERCHANT', ownerUserId: owner.id, isPartner: true, isPublished: true, slug: `it-fc-${tag}`, title: 'IT' }, select: { id: true } })
    ).id;
    restores.push(await pinConfig(prisma, 'food.chodeli_storefront_id', storefrontId));
    restores.push(await pinConfig(prisma, 'zones.hcm_excluded_wards', ['84_VN7925747']));
    await item(rau, 'Rau muống (kg)');
    await item(mi, 'Mì gói (Thùng)');
    await item(tom, 'Tôm sú 500g');
  });

  afterAll(async () => {
    // Bảng đổi mã đọc mọi mã CDL- của DB: để lại món mã rút thì lượt chạy sau trên cùng DB đếm cả nó.
    for (const id of Object.values(variationOf)) await prisma.variation.update({ where: { id }, data: { sku: `IT-${id}` } });
    for (const restore of restores.reverse()) await restore();
    await moduleRef?.close();
    await new Promise((done) => server.close(done));
  });

  it('món còn mã rút: đơn không về ERP, không có lời gọi nào bằng mã rút', async () => {
    const code = await order(rau);
    await expect(sender().deliver(code)).rejects.toThrow('chodeli_short_code');
    expect([calls, drafts.length]).toEqual([0, 0]);
  });

  it('chạy thử không ghi; ghi cần đúng mã duyệt; hai lượt cùng lúc chỉ một lượt đổi; món khác quy cách giữ nguyên', async () => {
    const before = await snapshot();
    const dry = await runFullCodes(prisma, { apply: false, undo: false, erp });
    expect(dry.move.map((m) => [m.row.sku, m.to]).sort()).toEqual([[short(mi), `CDL-MH-${mi.id}`], [short(rau), `CDL-${rau.id}`]].sort());
    expect(dry.left.map((l) => l.row.sku)).toEqual([short(tom)]);
    expect(await snapshot()).toEqual(before);

    await expect(runFullCodes(prisma, { apply: true, undo: false, erp, approve: 'saisaisaisai' })).rejects.toThrow('mã duyệt');
    expect(await snapshot()).toEqual(before);

    const both = await Promise.allSettled([1, 2].map(() => runFullCodes(prisma, { apply: true, undo: false, erp, approve: dry.approval })));
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await skus()).toEqual([`CDL-${rau.id}`, `CDL-MH-${mi.id}`, short(tom)].sort());
    const rest = (rows: typeof before) => rows.map((p) => ({ ...p, variations: p.variations.map((v) => ({ ...v, sku: '', attributes: {} })) }));
    expect(rest(await snapshot())).toEqual(rest(before));
    expect(await auditCount(FULL_CODE_ACTION)).toBe(1);
  });

  it('đổi mã xong: khách đặt món, ERP nhận nháp với mã đầy đủ và đúng số lượng', async () => {
    const code = await order(rau);
    expect(await sender().deliver(code)).toBe('sent');
    expect(drafts).toEqual([expect.objectContaining({ externalOrderId: code, items: [{ productId: rau.id, qty: 2 }] })]);
    expect(await prisma.partnerOrderPush.findUnique({ where: { orderCode: code }, select: { pushState: true } })).toEqual({ pushState: 'CONFIRMED' });
  });

  it('một món đổi mã sau lượt thử: cả lượt dừng, không món nào bị ghi', async () => {
    const { approval } = await runFullCodes(prisma, { apply: false, undo: true });
    const id = variationOf[mi.id]!;
    await prisma.variation.update({ where: { id }, data: { sku: `CDL-MH-khac${tag}` } });
    const before = await skus();
    await expect(runFullCodes(prisma, { apply: true, undo: true, approve: approval })).rejects.toThrow('mã duyệt');
    expect(await skus()).toEqual(before);
    await prisma.variation.update({ where: { id }, data: { sku: `CDL-MH-${mi.id}` } });
  });

  it('hoàn tác: chỉ trả món lệnh này đã đổi, mã và dấu về như cũ; hoàn tác lần nữa không có gì để làm', async () => {
    const own = erpOf('Món công cụ khác nhận');
    await item(own, 'Món công cụ khác nhận (kg)');
    await prisma.variation.update({ where: { id: variationOf[own.id]! }, data: { sku: `CDL-${own.id}`, attributes: { legacySku: short(own) } } });
    const { approval } = await runFullCodes(prisma, { apply: false, undo: true });
    await runFullCodes(prisma, { apply: true, undo: true, approve: approval });
    const now = new Map((await snapshot()).flatMap((p) => p.variations.map((v) => [v.sku, v.attributes] as const)));
    expect(Object.fromEntries(now)).toEqual({ [short(rau)]: {}, [short(mi)]: {}, [short(tom)]: {}, [`CDL-${own.id}`]: { legacySku: short(own) } });
    expect((await runFullCodes(prisma, { apply: false, undo: true })).move).toEqual([]);
    expect(await auditCount(FULL_CODE_UNDO_ACTION)).toBe(1);
  });
});
