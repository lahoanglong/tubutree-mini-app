import { randomInt } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { PricingService } from '../../src/modules/pricing/pricing.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PancakeOrderService } from '../../src/modules/integrations/pancake/pancake-order.service';
import { WalletLedgerService } from '../../src/modules/wallet/wallet-ledger.service';
import { SubscriptionsService } from '../../src/modules/subscriptions/subscriptions.service';
import { SubscriptionBoxesService } from '../../src/modules/subscriptions/subscription-boxes.service';
import { createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

/**
 * W209 hộp định kỳ nhiều món trên Postgres THẬT: một hộp đến hạn ra MỘT đơn nhiều dòng, MỘT phí ship, đúng % bậc từng dòng như các gói lẻ;
 * chạy lại / chạy song song không ra đơn hai; thiếu hàng giao phần còn lại; ngừng bán tách món; Ví trừ một lần; gói lẻ không đổi.
 */
const SHIP = 20_000;
const PRICE = 100_000;
const vnDate = (days: number) => new Date(Date.now() + 7 * 3600e3 + days * 864e5).toISOString().slice(0, 10);

describe('Hộp định kỳ nhiều món (W209, real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let subs: SubscriptionsService;
  let boxes: SubscriptionBoxesService;
  let notifySafe: jest.Mock;
  const created = { userIds: [] as string[], productIds: [] as string[] };
  const restores: Array<() => Promise<void>> = [];

  beforeAll(async () => {
    notifySafe = jest.fn().mockResolvedValue(true);
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        AnalyticsEventsService,
        WalletLedgerService,
        SubscriptionsService,
        SubscriptionBoxesService,
        { provide: PricingService, useValue: { calcShippingFee: jest.fn().mockResolvedValue(SHIP), calcPointsEarned: jest.fn().mockResolvedValue(0) } },
        { provide: LoyaltyService, useValue: { getTierMultiplier: jest.fn().mockResolvedValue(1) } },
        { provide: NotificationsService, useValue: { notify: jest.fn().mockResolvedValue(undefined), notifySafe } },
        { provide: PancakeOrderService, useValue: { enqueuePush: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    subs = moduleRef.get(SubscriptionsService);
    boxes = moduleRef.get(SubscriptionBoxesService);
    restores.push(await pinConfig(prisma, 'subscribe.discount_tiers', [{ minActive: 1, pct: 0.1 }, { minActive: 3, pct: 0.15 }]));
    restores.push(await pinConfig(prisma, 'subscriptions.box_enabled', true));
  });

  afterAll(async () => {
    for (const r of restores.reverse()) await r();
    if (prisma) {
      await prisma.$executeRaw`DELETE FROM "subscriptions" WHERE "userId" = ANY(${created.userIds}::text[])`;
      await prisma.$executeRaw`DELETE FROM "subscription_boxes" WHERE "userId" = ANY(${created.userIds}::text[])`;
      await deleteItData(prisma, created);
    }
    await moduleRef?.close();
  });

  beforeEach(() => notifySafe.mockClear());
  afterEach(() => jest.restoreAllMocks());

  async function product(stock = 50) {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: { pancakeId: `it-p-${tag}`, brand: 'IT Brand', slug: `it-sp-${tag.toLowerCase()}`, name: `SP IT ${tag}`, description: 'IT', basePrice: PRICE },
    });
    created.productIds.push(p.id);
    const v = await prisma.variation.create({
      data: { pancakeId: `it-v-${tag}`, productId: p.id, sku: `IT-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: PRICE, affiliateRate: 10, stock },
    });
    return { p, v };
  }

  async function customer(opts: { wallet?: number } = {}) {
    const u = await createUser(prisma, opts.wallet ? { walletBalance: opts.wallet } : {});
    created.userIds.push(u.id);
    const addr = await prisma.address.create({
      data: {
        userId: u.id,
        recipient: 'Khach IT',
        phone: `09${String(randomInt(0, 100_000_000)).padStart(8, '0')}`,
        province: 'Ha Noi',
        district: '',
        ward: 'Phuong IT',
        street: '1 Duong IT',
        provinceCode: '84_VN01',
        districtCode: '',
        wardCode: '00001',
      },
    });
    return { u, addr };
  }

  /** Hộp ba món (số lượng 1, 2, 3), hẹn sau hôm nay rồi lùi nextRunAt để cron bốc. */
  async function dueBox(opts: { stocks?: number[]; payment?: 'COD' | 'WALLET'; wallet?: number } = {}) {
    const { u, addr } = await customer({ wallet: opts.wallet });
    const items = [];
    for (const s of opts.stocks ?? [50, 50, 50]) items.push(await product(s));
    const res = await boxes.create(u.id, {
      items: items.map((it, i) => ({ variationId: it.v.id, quantity: i + 1 })),
      intervalWeeks: 4,
      addressId: addr.id,
      startDate: vnDate(3),
      paymentMethod: opts.payment ?? 'COD',
    });
    await prisma.subscription.updateMany({ where: { boxId: res.boxId }, data: { nextRunAt: new Date(Date.now() - 60_000) } });
    return { u, addr, items, boxId: res.boxId };
  }

  const ordersOf = (userId: string) => prisma.order.findMany({ where: { userId }, include: { items: true }, orderBy: { createdAt: 'asc' } });

  it('hộp ba món đến hạn: MỘT đơn ba dòng, MỘT phí ship, giảm đúng % bậc từng dòng, nextRunAt cả hộp dời một chu kỳ', async () => {
    const { u, items, boxId } = await dueBox();
    await boxes.processDueBoxes();
    const orders = await ordersOf(u.id);
    expect(orders).toHaveLength(1);
    const o = orders[0]!;
    expect(o.items).toHaveLength(3);
    expect(o.shippingFee).toBe(SHIP);
    // 3 gói ACTIVE ⇒ bậc 15%: dòng 100k/200k/300k giảm 15k/30k/45k.
    expect(o.subtotal).toBe(600_000);
    expect(o.discount).toBe(90_000);
    expect(o.total).toBe(510_000 + SHIP);
    expect(o.idempotencyKey).toMatch(new RegExp(`^subscription-box:${boxId}:`));
    expect((await prisma.variation.findUniqueOrThrow({ where: { id: items[2]!.v.id } })).stock).toBe(47);
    const members = await prisma.subscription.findMany({ where: { boxId } });
    expect(members).toHaveLength(3);
    const next = members.map((m) => m.nextRunAt.getTime());
    expect(new Set(next).size).toBe(1);
    expect(next[0]).toBeGreaterThan(Date.now() + 20 * 864e5);
    expect(members.every((m) => m.lastOrderId === o.id && m.status === 'ACTIVE')).toBe(true);
  });

  it('tương đương ba gói lẻ: tổng giảm và tiền hàng bằng nhau, chỉ khác là phí ship một lần thay vì ba', async () => {
    const box = await dueBox();
    const { u, addr } = await customer();
    for (let i = 0; i < 3; i++) {
      const it = await product();
      const s = await subs.create(u.id, { variationId: it.v.id, quantity: i + 1, intervalWeeks: 4, addressId: addr.id, startDate: vnDate(3), paymentMethod: 'COD' });
      await prisma.subscription.update({ where: { id: s.id }, data: { nextRunAt: new Date(Date.now() - 60_000) } });
    }
    await boxes.processDueBoxes();
    await subs.processDue();
    const boxOrders = await ordersOf(box.u.id);
    const singleOrders = await ordersOf(u.id);
    expect(boxOrders).toHaveLength(1);
    expect(singleOrders).toHaveLength(3);
    expect(boxOrders[0]!.discount).toBe(singleOrders.reduce((a, o) => a + o.discount, 0));
    expect(boxOrders[0]!.subtotal).toBe(singleOrders.reduce((a, o) => a + o.subtotal, 0));
    expect(singleOrders.reduce((a, o) => a + o.shippingFee, 0)).toBe(3 * SHIP);
    expect(boxOrders[0]!.shippingFee).toBe(SHIP);
  });

  it('chạy lại cron và chạy hai cron cùng lúc: vẫn một đơn, tồn trừ một lần', async () => {
    const { u, items } = await dueBox();
    await Promise.all([boxes.processDueBoxes(), boxes.processDueBoxes()]);
    await boxes.processDueBoxes();
    expect(await ordersOf(u.id)).toHaveLength(1);
    expect((await prisma.variation.findUniqueOrThrow({ where: { id: items[0]!.v.id } })).stock).toBe(49);
  });

  it('cron gói lẻ không đụng món trong hộp', async () => {
    const { u } = await dueBox();
    await subs.processDue();
    expect(await ordersOf(u.id)).toHaveLength(0);
  });

  it('một món hết hàng: giao phần còn lại, món thiếu vẫn ACTIVE và cùng lịch kỳ sau, khách được báo', async () => {
    const { u, items, boxId } = await dueBox({ stocks: [50, 0, 50] });
    await boxes.processDueBoxes();
    const orders = await ordersOf(u.id);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.items.map((i) => i.variationId).sort()).toEqual([items[0]!.v.id, items[2]!.v.id].sort());
    const members = await prisma.subscription.findMany({ where: { boxId } });
    expect(members).toHaveLength(3);
    expect(members.every((m) => m.status === 'ACTIVE')).toBe(true);
    expect(new Set(members.map((m) => m.nextRunAt.getTime())).size).toBe(1);
    expect((await prisma.variation.findUniqueOrThrow({ where: { id: items[1]!.v.id } })).stock).toBe(0);
    expect(notifySafe).toHaveBeenCalledWith(
      u.id,
      'SUBSCRIPTION_BOX_SKIPPED',
      expect.objectContaining({ items: expect.stringContaining(items[1]!.p.name), note: expect.stringContaining('Phần còn lại của hộp vẫn được giao') }),
      undefined,
      `box=${boxId}`,
    );
  });

  it('một món ngừng bán: tách khỏi hộp và tạm dừng, hai món còn lại vẫn ra đơn', async () => {
    const { u, items, boxId } = await dueBox();
    await prisma.product.update({ where: { id: items[1]!.p.id }, data: { isActive: false } });
    await boxes.processDueBoxes();
    const orders = await ordersOf(u.id);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.items).toHaveLength(2);
    const detached = await prisma.subscription.findFirstOrThrow({ where: { userId: u.id, variationId: items[1]!.v.id } });
    expect(detached).toMatchObject({ boxId: null, status: 'PAUSED', pausedReason: 'inactive_product' });
    expect(await prisma.subscription.count({ where: { boxId, status: 'ACTIVE' } })).toBe(2);
  });

  it('Ví: trừ MỘT lần cho cả đơn; thiếu số dư thì cả hộp tạm dừng, không đơn, không trừ kho', async () => {
    const ok = await dueBox({ payment: 'WALLET', wallet: 1_000_000 });
    await boxes.processDueBoxes();
    const o = (await ordersOf(ok.u.id))[0]!;
    const tx = await prisma.walletTransaction.findMany({ where: { userId: ok.u.id, refId: o.id } });
    expect(tx).toHaveLength(1);
    expect(-tx[0]!.delta).toBe(o.total);
    expect(o.paymentStatus).toBe('PAID');

    const short = await dueBox({ payment: 'WALLET', wallet: 1_000 });
    await boxes.processDueBoxes();
    expect(await ordersOf(short.u.id)).toHaveLength(0);
    const members = await prisma.subscription.findMany({ where: { boxId: short.boxId } });
    expect(members.every((m) => m.status === 'PAUSED' && m.pausedReason === 'insufficient_wallet')).toBe(true);
    for (const it of short.items) expect((await prisma.variation.findUniqueOrThrow({ where: { id: it.v.id } })).stock).toBe(50);
  });

  it('COD kiểm hạn mức trên TỔNG đơn: ba món cộng lại vượt 5 triệu thì cả hộp tạm dừng', async () => {
    const { u, boxId } = await dueBox();
    await prisma.subscription.updateMany({ where: { boxId }, data: { quantity: 20 } });
    await boxes.processDueBoxes();
    expect(await ordersOf(u.id)).toHaveLength(0);
    const members = await prisma.subscription.findMany({ where: { boxId } });
    expect(members.every((m) => m.status === 'PAUSED' && m.pausedReason === 'cod_limit')).toBe(true);
  });

  it('tạo hộp không hẹn ngày: ra ngay MỘT đơn đầu nhiều dòng; "Đặt kỳ này ngay" lần hai trong ngày bị 409', async () => {
    const { u, addr } = await customer();
    const a = await product();
    const b = await product();
    const res = await boxes.create(u.id, {
      items: [{ variationId: a.v.id, quantity: 1 }, { variationId: b.v.id, quantity: 1 }],
      intervalWeeks: 4,
      addressId: addr.id,
    });
    expect(res.firstOrder).toMatchObject({ status: 'CONFIRMED' });
    const orders = await ordersOf(u.id);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.items).toHaveLength(2);
    const err = await boxes.runNow(u.id, res.boxId).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(await ordersOf(u.id)).toHaveLength(1);
  });

  it('đơn đầu không đặt được (món hết hàng): không để lại hộp hay gói nào, kho không đổi', async () => {
    const { u, addr } = await customer();
    const a = await product();
    const b = await product(0);
    await expect(
      boxes.create(u.id, {
        items: [{ variationId: a.v.id, quantity: 1 }, { variationId: b.v.id, quantity: 1 }],
        intervalWeeks: 4,
        addressId: addr.id,
      }),
    ).rejects.toBeDefined();
    expect(await prisma.subscriptionBox.count({ where: { userId: u.id } })).toBe(0);
    expect(await prisma.subscription.count({ where: { userId: u.id } })).toBe(0);
    expect((await prisma.variation.findUniqueOrThrow({ where: { id: a.v.id } })).stock).toBe(50);
  });

  it('món nằm trong hộp: sửa riêng lịch / bỏ qua / tạm dừng bị chặn, sửa số lượng vẫn được', async () => {
    const { u, boxId } = await dueBox();
    const m = await prisma.subscription.findFirstOrThrow({ where: { boxId } });
    await expect(subs.skipCycle(u.id, m.id, undefined)).rejects.toThrow(/hộp/);
    await expect(subs.setStatus(u.id, m.id, 'PAUSED')).rejects.toThrow(/hộp/);
    await expect(subs.update(u.id, m.id, { intervalWeeks: 8 })).rejects.toThrow(/hộp/);
    await expect(subs.update(u.id, m.id, { quantity: 5 })).resolves.toMatchObject({ quantity: 5 });
  });

  it('đổi lịch cả hộp một lần: mọi món cùng chu kỳ/cách trả; bỏ một món = huỷ gói đó, hộp còn lại giữ lịch', async () => {
    const { u, boxId } = await dueBox();
    const view = await boxes.update(u.id, boxId, { intervalWeeks: 6, paymentMethod: 'BANK_TRANSFER' });
    expect(view?.items).toHaveLength(3);
    const members = await prisma.subscription.findMany({ where: { boxId } });
    expect(members.every((m) => m.intervalWeeks === 6 && m.paymentMethod === 'BANK_TRANSFER')).toBe(true);
    const after = await boxes.removeItem(u.id, boxId, members[0]!.id);
    expect(after?.items).toHaveLength(2);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: members[0]!.id } })).status).toBe('CANCELLED');
  });

  it('chủ khác không đụng được hộp: 404', async () => {
    const { boxId } = await dueBox();
    const other = await customer();
    await expect(boxes.setStatus(other.u.id, boxId, 'PAUSED')).rejects.toBeInstanceOf(NotFoundException);
    await expect(boxes.runNow(other.u.id, boxId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('cờ tắt: mọi tuyến 404 và cron hộp không ra đơn', async () => {
    const { u } = await dueBox();
    const config = moduleRef.get(SystemConfigService);
    const realGet = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, fallback: unknown) =>
      key === 'subscriptions.box_enabled' ? Promise.resolve(false) : realGet(key, fallback as never)) as never);
    await boxes.processDueBoxes();
    await expect(boxes.list(u.id)).rejects.toBeInstanceOf(NotFoundException);
    expect(await ordersOf(u.id)).toHaveLength(0);
  });

  it('"Đặt kỳ này ngay" dời lịch: kỳ đã hẹn không ra thêm đơn khi cron chạy sau đó', async () => {
    const { u, addr } = await customer({ wallet: 2_000_000 });
    const a = await product();
    const b = await product();
    const res = await boxes.create(u.id, {
      items: [{ variationId: a.v.id, quantity: 1 }, { variationId: b.v.id, quantity: 1 }],
      intervalWeeks: 4,
      addressId: addr.id,
      startDate: vnDate(1),
      paymentMethod: 'WALLET',
    });
    await boxes.runNow(u.id, res.boxId);
    expect(await ordersOf(u.id)).toHaveLength(1);
    const members = await prisma.subscription.findMany({ where: { boxId: res.boxId } });
    expect(members.every((m) => m.nextRunAt.getTime() > Date.now() + 20 * 864e5)).toBe(true);
    // Lịch đã dời một chu kỳ: cron đêm sau không claim hộp này, vẫn một đơn.
    await boxes.processDueBoxes();
    expect(await ordersOf(u.id)).toHaveLength(1);
  });

  it('chu kỳ 6 tuần: cron đầu vẫn tính bậc giảm theo cả hộp (15%), như ba gói lẻ', async () => {
    const { u, addr } = await customer();
    const items = [await product(), await product(), await product()];
    const res = await boxes.create(u.id, {
      items: items.map((it) => ({ variationId: it.v.id, quantity: 1 })),
      intervalWeeks: 6,
      addressId: addr.id,
      startDate: vnDate(3),
    });
    await prisma.subscription.updateMany({ where: { boxId: res.boxId }, data: { nextRunAt: new Date(Date.now() - 60_000) } });
    await boxes.processDueBoxes();
    const o = (await ordersOf(u.id))[0]!;
    expect(o.subtotal).toBe(300_000);
    expect(o.discount).toBe(45_000);
  });

  it('một món không còn do kho Tubu giao (mất pancakeId): tách món đó, các món còn lại vẫn ra đơn', async () => {
    const { u, items, boxId } = await dueBox();
    await prisma.variation.update({ where: { id: items[1]!.v.id }, data: { pancakeId: null } });
    await boxes.processDueBoxes();
    const orders = await ordersOf(u.id);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.items).toHaveLength(2);
    const detached = await prisma.subscription.findFirstOrThrow({ where: { userId: u.id, variationId: items[1]!.v.id } });
    expect(detached).toMatchObject({ boxId: null, status: 'PAUSED' });
    expect(await prisma.subscription.count({ where: { boxId, status: 'ACTIVE' } })).toBe(2);
  });

  it('món vừa thêm vào hộp đang đến hạn (không có trong bản quét): đi chung đơn của hộp, không mất kỳ', async () => {
    const { u, items, boxId } = await dueBox();
    const extra = await product();
    await boxes.addItem(u.id, boxId, { variationId: extra.v.id, quantity: 1 });
    await boxes.processDueBoxes();
    const orders = await ordersOf(u.id);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.items.map((i) => i.variationId)).toContain(extra.v.id);
    expect(orders[0]!.items).toHaveLength(items.length + 1);
  });
});
