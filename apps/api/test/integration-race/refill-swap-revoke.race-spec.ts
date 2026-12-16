import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { RefillSwapRewardService } from '../../src/modules/loyalty/refill-swap-reward.service';
import { createOrder, createRealUser, deleteItData, pinConfig, randCode, sleep, uniquePhone, warmPool } from './helpers';

const pairs = new Map<string, string>();
jest.mock('../../src/modules/catalog/refill/refill-pair-table', () => ({ loadRefillPairTable: jest.fn(async () => new Map(pairs)) }));

const DAY = 864e5;

/**
 * Q-T57 (Postgres thật): SQL chọn đơn thưởng Refill (so số lượng đã trả với số lượng dòng) và SQL quét thu hồi thưởng khi khách trả chai sau đó.
 * Gọi thẳng `runOnce` (bỏ cờ, khoá cron, TrackCron): chỉ kiểm SQL và sổ điểm, không kiểm lịch.
 */
describe('Thưởng Refill: chọn đơn và thu hồi khi trả chai (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: RefillSwapRewardService;
  const userIds: string[] = [];
  const productIds: string[] = [];
  const NOW = () => new Date();
  let restoreWindow: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule], providers: [SystemConfigService] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    restoreWindow = await pinConfig(prisma, 'returns.window_days', 7);
    svc = new RefillSwapRewardService(prisma, moduleRef.get(SystemConfigService));
  });

  afterAll(async () => {
    await restoreWindow?.();
    await deleteItData(prisma, { userIds, productIds });
    await moduleRef?.close();
  });

  const run = () => (svc as unknown as { runOnce(now: Date, points: number): Promise<{ rewarded: number; skipped_orders: number; failed: number; revoked: number }> }).runOnce(NOW(), 1000);

  async function product(kind: 'bottle' | 'refill') {
    const tag = randCode(6);
    const p = await prisma.product.create({
      data: {
        brand: 'IT',
        slug: `itrf-${kind}-${tag.toLowerCase()}`,
        name: `Refill ${kind} ${tag}`,
        description: 'IT',
        basePrice: 100_000,
        variations: { create: [{ sku: `ITRF-${kind}-${tag}`, name: 'Loại', attributes: {}, retailPrice: 100_000, stock: 50 }] },
      },
      include: { variations: true },
    });
    productIds.push(p.id);
    return { productId: p.id, variationId: p.variations[0]!.id };
  }

  /** Khách có chai (đơn O0, `bottleQty` chai, giao đã lâu) và đơn Refill O1 giao 8 ngày trước (đủ hạn giữ 7 ngày, trong cửa sổ xét). */
  async function scenario(bottleQty = 1, refillQty = 1) {
    const bottle = await product('bottle');
    const refill = await product('refill');
    pairs.clear();
    pairs.set(bottle.productId, refill.productId);
    const user = await createRealUser(prisma, { phone: uniquePhone(), pointsBalance: 0 });
    userIds.push(user.id);
    const item = (variationId: string, quantity: number, name: string) => ({ variationId, productName: name, variationName: 'Loại', unitPrice: 100_000, quantity, total: 100_000 * quantity });
    const o0 = await createOrder(prisma, { userId: user.id, status: 'DELIVERED', createdAt: new Date(Date.now() - 40 * DAY), deliveredAt: new Date(Date.now() - 38 * DAY) });
    const bottleItem = await prisma.orderItem.create({ data: { orderId: o0.id, ...item(bottle.variationId, bottleQty, 'chai') } });
    const o1 = await createOrder(prisma, { userId: user.id, status: 'DELIVERED', createdAt: new Date(Date.now() - 9 * DAY), deliveredAt: new Date(Date.now() - 8 * DAY) });
    const refillItem = await prisma.orderItem.create({ data: { orderId: o1.id, ...item(refill.variationId, refillQty, 'refill') } });
    return { user, o0, o1, bottleItem, refillItem };
  }

  const returnFor = (userId: string, orderId: string, orderItemId: string, quantity: number, status: 'REQUESTED' | 'APPROVED' | 'REJECTED') =>
    prisma.returnRequest.create({ data: { orderId, userId, reason: 'IT', status, items: { create: [{ orderItemId, quantity }] } } });
  const ledger = (userId: string, refType: string) => prisma.pointsTransaction.findMany({ where: { userId, refType }, orderBy: { createdAt: 'asc' } });
  const balance = async (userId: string) => (await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { pointsBalance: true } })).pointsBalance;

  it('đơn đủ điều kiện được thưởng đúng một lần; chạy lại không thưởng thêm', async () => {
    const s = await scenario();
    expect(await run()).toMatchObject({ rewarded: 1, failed: 0 });
    expect(await ledger(s.user.id, 'REFILL_SWAP')).toHaveLength(1);
    expect(await balance(s.user.id)).toBe(1000);
    expect(await run()).toMatchObject({ rewarded: 0 });
    expect(await balance(s.user.id)).toBe(1000);
  });

  it('chai mua 2 mà trả 1 (đã duyệt, trước khi thưởng): còn 1 chai, vẫn thưởng; trả đủ 2: không thưởng', async () => {
    const half = await scenario(2);
    await returnFor(half.user.id, half.o0.id, half.bottleItem.id, 1, 'APPROVED');
    expect(await run()).toMatchObject({ rewarded: 1 });
    expect(await balance(half.user.id)).toBe(1000);

    const all = await scenario(2);
    await returnFor(all.user.id, all.o0.id, all.bottleItem.id, 2, 'APPROVED');
    await run();
    expect(await ledger(all.user.id, 'REFILL_SWAP')).toHaveLength(0);
  });

  it('trả đủ chai SAU khi đã thưởng (đã duyệt): thu hồi đúng 1000, số dư về 0, chạy lại không thu hai lần', async () => {
    const s = await scenario(2);
    await run();
    expect(await balance(s.user.id)).toBe(1000);
    await sleep(10);
    await returnFor(s.user.id, s.o0.id, s.bottleItem.id, 2, 'APPROVED');
    expect(await run()).toMatchObject({ revoked: 1, failed: 0 });
    const rev = await ledger(s.user.id, 'REFILL_SWAP_REVERSED');
    expect(rev).toHaveLength(1);
    expect(rev[0]).toMatchObject({ delta: -1000, refId: s.o1.id });
    expect(rev[0]!.reason).toBe(`REFILL_SWAP_REVERSED:${s.o1.code}`);
    expect(await balance(s.user.id)).toBe(0);
    expect(await run()).toMatchObject({ revoked: 0 });
    expect(await ledger(s.user.id, 'REFILL_SWAP_REVERSED')).toHaveLength(1);
  });

  it('trả cả đơn chai (đơn chai chuyển RETURNED) sau khi thưởng: vẫn thu hồi', async () => {
    const s = await scenario(1);
    await run();
    await sleep(10);
    await returnFor(s.user.id, s.o0.id, s.bottleItem.id, 1, 'APPROVED');
    await prisma.order.update({ where: { id: s.o0.id }, data: { status: 'RETURNED', reversalEffectsAt: new Date() } });
    expect(await run()).toMatchObject({ revoked: 1 });
    expect(await balance(s.user.id)).toBe(0);
  });

  const markReturned = (orderId: string, withHistory: boolean) =>
    prisma.$transaction([
      prisma.order.update({ where: { id: orderId }, data: { status: 'RETURNED', reversalEffectsAt: new Date() } }),
      ...(withHistory ? [prisma.orderStatusHistory.create({ data: { orderId, fromStatus: 'DELIVERED', toStatus: 'RETURNED', actorType: 'PANCAKE', note: 'Pancake: hàng đã hoàn về kho' } })] : []),
    ]);

  it('Q-T58: đơn chai chuyển RETURNED KHÔNG qua yêu cầu trả (Pancake "Đã hoàn", admin đổi tay) sau khi thưởng: thu hồi đúng một lần', async () => {
    const s = await scenario(1);
    await run();
    expect(await balance(s.user.id)).toBe(1000);
    await sleep(10);
    await markReturned(s.o0.id, true);
    expect(await run()).toMatchObject({ revoked: 1, failed: 0 });
    expect(await ledger(s.user.id, 'REFILL_SWAP_REVERSED')).toHaveLength(1);
    expect(await balance(s.user.id)).toBe(0);
    expect(await run()).toMatchObject({ revoked: 0 });
    expect(await ledger(s.user.id, 'REFILL_SWAP_REVERSED')).toHaveLength(1);
  });

  it('Q-T58: chính đơn Refill chuyển RETURNED sau khi thưởng (không qua yêu cầu trả): thu hồi', async () => {
    const s = await scenario(1);
    await run();
    await sleep(10);
    await markReturned(s.o1.id, true);
    expect(await run()).toMatchObject({ revoked: 1 });
    expect(await balance(s.user.id)).toBe(0);
  });

  it('Q-T58: đơn chai RETURNED nhưng không có dòng lịch sử trạng thái (không chứng minh được trả sau thưởng): giữ thưởng', async () => {
    const s = await scenario(1);
    await run();
    await sleep(10);
    await markReturned(s.o0.id, false);
    expect(await run()).toMatchObject({ revoked: 0 });
    expect(await balance(s.user.id)).toBe(1000);
  });

  it('Q-T58: đơn chai khác của khách chuyển RETURNED (không phải chai làm căn cứ thưởng) sau thưởng: giữ thưởng khi khách còn chai', async () => {
    const s = await scenario(1);
    const other = await createOrder(prisma, { userId: s.user.id, status: 'DELIVERED', createdAt: new Date(Date.now() - 20 * DAY), deliveredAt: new Date(Date.now() - 19 * DAY) });
    const bottleVar = (await prisma.orderItem.findUniqueOrThrow({ where: { id: s.bottleItem.id } })).variationId;
    await prisma.orderItem.create({ data: { orderId: other.id, variationId: bottleVar, productName: 'chai', variationName: 'Loại', unitPrice: 100_000, quantity: 1, total: 100_000 } });
    await run();
    await sleep(10);
    await markReturned(other.id, true);
    expect(await run()).toMatchObject({ revoked: 0 });
    expect(await balance(s.user.id)).toBe(1000);
  });

  const rewardedAt = async (userId: string) => (await ledger(userId, 'REFILL_SWAP'))[0]!.createdAt;
  const historyAt = (orderId: string, at: Date) =>
    prisma.$transaction([
      prisma.order.update({ where: { id: orderId }, data: { status: 'RETURNED', reversalEffectsAt: new Date() } }),
      prisma.orderStatusHistory.create({ data: { orderId, fromStatus: 'DELIVERED', toStatus: 'RETURNED', actorType: 'PANCAKE', createdAt: at } }),
    ]);

  it('Q-T59 lệch commit: dòng lịch sử RETURNED mang giờ SỚM hơn dòng thưởng vài chục giây (lượt thưởng đã đọc dữ liệu cũ): vẫn thu hồi', async () => {
    const s = await scenario(1);
    await run();
    await historyAt(s.o0.id, new Date((await rewardedAt(s.user.id)).getTime() - 30_000));
    expect(await run()).toMatchObject({ revoked: 1 });
    expect(await balance(s.user.id)).toBe(0);
  });

  it('Q-T59 lệch commit: yêu cầu trả đã duyệt tạo sớm hơn dòng thưởng vài chục giây: vẫn thu hồi', async () => {
    const s = await scenario(1);
    await run();
    const at = new Date((await rewardedAt(s.user.id)).getTime() - 30_000);
    await prisma.returnRequest.create({ data: { orderId: s.o0.id, userId: s.user.id, reason: 'IT', status: 'APPROVED', createdAt: at, items: { create: [{ orderItemId: s.bottleItem.id, quantity: 1 }] } } });
    expect(await run()).toMatchObject({ revoked: 1 });
    expect(await balance(s.user.id)).toBe(0);
  });

  it('Q-T59: khách có hai đơn chai, một đơn RETURNED sát trước lúc thưởng (trong đệm) nhưng thưởng dựa trên chai còn lại: giữ thưởng, không thu nhầm', async () => {
    const s = await scenario(1);
    const other = await createOrder(prisma, { userId: s.user.id, status: 'DELIVERED', createdAt: new Date(Date.now() - 20 * DAY), deliveredAt: new Date(Date.now() - 19 * DAY) });
    const bottleVar = (await prisma.orderItem.findUniqueOrThrow({ where: { id: s.bottleItem.id } })).variationId;
    await prisma.orderItem.create({ data: { orderId: other.id, variationId: bottleVar, productName: 'chai', variationName: 'Loại', unitPrice: 100_000, quantity: 1, total: 100_000 } });
    await run();
    await historyAt(other.id, new Date((await rewardedAt(s.user.id)).getTime() - 30_000));
    expect(await run()).toMatchObject({ revoked: 0 });
    expect(await balance(s.user.id)).toBe(1000);
  });

  it('Q-T59: sự kiện trả hàng cách dòng thưởng quá đệm (30 phút trước) không phải đọc dữ liệu cũ: giữ thưởng', async () => {
    const s = await scenario(1);
    await run();
    await historyAt(s.o0.id, new Date((await rewardedAt(s.user.id)).getTime() - 30 * 60_000));
    expect(await run()).toMatchObject({ revoked: 0 });
    expect(await balance(s.user.id)).toBe(1000);
  });

  it('Q-T62: thưởng ghi căn cứ: một dòng cho chai làm căn cứ, trỏ vào dòng điểm và đơn Refill', async () => {
    const s = await scenario(1);
    await run();
    const [pt] = await ledger(s.user.id, 'REFILL_SWAP');
    const rows = await prisma.refillSwapBasis.findMany({ where: { refillOrderId: s.o1.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ pointsTransactionId: pt!.id, bottleOrderId: s.o0.id, bottleOrderItemId: s.bottleItem.id });
  });

  async function twoBottles() {
    const s = await scenario(1);
    const b1 = [...pairs.keys()][0]!;
    const refillId = pairs.get(b1)!;
    const b2 = await product('bottle');
    pairs.set(b2.productId, refillId);
    const o2 = await createOrder(prisma, { userId: s.user.id, status: 'DELIVERED', createdAt: new Date(Date.now() - 30 * DAY), deliveredAt: new Date(Date.now() - 28 * DAY) });
    const item2 = await prisma.orderItem.create({ data: { orderId: o2.id, variationId: b2.variationId, productName: 'chai 2', variationName: 'Loại', unitPrice: 100_000, quantity: 1, total: 100_000 } });
    await run();
    expect(await balance(s.user.id)).toBe(1000);
    expect(await prisma.refillSwapBasis.count({ where: { refillOrderId: s.o1.id } })).toBe(2);
    await sleep(10);
    return { ...s, b1, b2, o2, item2 };
  }

  it('Q-T62: ẩn chai căn cứ B1 khỏi bảng ghép cặp rồi khách trả B2: giữ thưởng (B1 chưa trả; cả hai chai đều là căn cứ, chỉ thu khi trả hết)', async () => {
    const s = await twoBottles();
    pairs.delete(s.b1);
    await returnFor(s.user.id, s.o2.id, s.item2.id, 1, 'APPROVED');
    expect(await run()).toMatchObject({ revoked: 0 });
    expect(await balance(s.user.id)).toBe(1000);
  });

  it('Q-T62: ẩn B1 rồi trả cả B1 và B2 (mọi chai căn cứ): thu hồi một lần, kể cả khi bảng ghép cặp rỗng', async () => {
    const s = await twoBottles();
    pairs.clear();
    await returnFor(s.user.id, s.o0.id, s.bottleItem.id, 1, 'APPROVED');
    await returnFor(s.user.id, s.o2.id, s.item2.id, 1, 'APPROVED');
    expect(await run()).toMatchObject({ revoked: 1, failed: 0 });
    expect(await balance(s.user.id)).toBe(0);
    expect(await run()).toMatchObject({ revoked: 0 });
    expect(await ledger(s.user.id, 'REFILL_SWAP_REVERSED')).toHaveLength(1);
  });

  it('Q-T62: chai căn cứ duy nhất bị ẩn khỏi bảng ghép cặp rồi khách trả chính chai đó: vẫn thu hồi (bản cũ bỏ sót)', async () => {
    const s = await scenario(1);
    await run();
    expect(await balance(s.user.id)).toBe(1000);
    await sleep(10);
    pairs.clear();
    await returnFor(s.user.id, s.o0.id, s.bottleItem.id, 1, 'APPROVED');
    expect(await run()).toMatchObject({ revoked: 1 });
    expect(await balance(s.user.id)).toBe(0);
  });

  it('Q-T62: căn cứ không gồm chai có yêu cầu trả đang chờ phủ hết số lượng (chỉ chai còn giữ)', async () => {
    const s = await scenario(1);
    const b2 = await product('bottle');
    pairs.set(b2.productId, [...pairs.values()][0]!);
    const o2 = await createOrder(prisma, { userId: s.user.id, status: 'DELIVERED', createdAt: new Date(Date.now() - 30 * DAY), deliveredAt: new Date(Date.now() - 28 * DAY) });
    const item2 = await prisma.orderItem.create({ data: { orderId: o2.id, variationId: b2.variationId, productName: 'chai 2', variationName: 'Loại', unitPrice: 100_000, quantity: 1, total: 100_000 } });
    await returnFor(s.user.id, o2.id, item2.id, 1, 'REQUESTED');
    await run();
    const rows = await prisma.refillSwapBasis.findMany({ where: { refillOrderId: s.o1.id } });
    expect(rows.map((r) => r.bottleOrderItemId)).toEqual([s.bottleItem.id]);
  });

  it('Q-T62: hai cặp (R1-B1, R2-B2) trong cùng đơn Refill: trả R1 và B2 không còn cặp nào thì thu; trả R1 và B1 thì còn cặp R2-B2, giữ', async () => {
    for (const [returnBottle, expectRevoked] of [['b2', 1], ['b1', 0]] as const) {
      const bottle1 = await product('bottle');
      const bottle2 = await product('bottle');
      const refill1 = await product('refill');
      const refill2 = await product('refill');
      pairs.clear();
      pairs.set(bottle1.productId, refill1.productId);
      pairs.set(bottle2.productId, refill2.productId);
      const user = await createRealUser(prisma, { phone: uniquePhone(), pointsBalance: 0 });
      userIds.push(user.id);
      const line = (variationId: string, name: string) => ({ variationId, productName: name, variationName: 'Loại', unitPrice: 100_000, quantity: 1, total: 100_000 });
      const o0 = await createOrder(prisma, { userId: user.id, status: 'DELIVERED', createdAt: new Date(Date.now() - 40 * DAY), deliveredAt: new Date(Date.now() - 38 * DAY) });
      const i1 = await prisma.orderItem.create({ data: { orderId: o0.id, ...line(bottle1.variationId, 'chai 1') } });
      const i2 = await prisma.orderItem.create({ data: { orderId: o0.id, ...line(bottle2.variationId, 'chai 2') } });
      const o1 = await createOrder(prisma, { userId: user.id, status: 'DELIVERED', createdAt: new Date(Date.now() - 9 * DAY), deliveredAt: new Date(Date.now() - 8 * DAY) });
      const r1 = await prisma.orderItem.create({ data: { orderId: o1.id, ...line(refill1.variationId, 'refill 1') } });
      await prisma.orderItem.create({ data: { orderId: o1.id, ...line(refill2.variationId, 'refill 2') } });
      await run();
      expect(await prisma.refillSwapBasis.count({ where: { refillOrderId: o1.id } })).toBe(2);
      await sleep(10);
      await returnFor(user.id, o1.id, r1.id, 1, 'APPROVED');
      await returnFor(user.id, o0.id, returnBottle === 'b2' ? i2.id : i1.id, 1, 'APPROVED');
      expect(await run()).toMatchObject({ revoked: expectRevoked });
      expect(await balance(user.id)).toBe(expectRevoked ? 0 : 1000);
    }
  });

  it('Q-T62: thưởng cũ không có căn cứ (phát trước bản này): quét dùng đường cũ và vẫn thu hồi', async () => {
    const s = await scenario(1);
    await run();
    await prisma.refillSwapBasis.deleteMany({ where: { refillOrderId: s.o1.id } });
    await sleep(10);
    await returnFor(s.user.id, s.o0.id, s.bottleItem.id, 1, 'APPROVED');
    expect(await run()).toMatchObject({ revoked: 1 });
    expect(await balance(s.user.id)).toBe(0);
  });

  it('yêu cầu trả mới gửi (REQUESTED) hoặc bị từ chối (REJECTED) sau khi thưởng: không thu hồi; sau đó duyệt thì thu', async () => {
    const s = await scenario(1);
    await run();
    await sleep(10);
    const rr = await returnFor(s.user.id, s.o0.id, s.bottleItem.id, 1, 'REQUESTED');
    expect(await run()).toMatchObject({ revoked: 0 });
    await prisma.returnRequest.update({ where: { id: rr.id }, data: { status: 'REJECTED' } });
    expect(await run()).toMatchObject({ revoked: 0 });
    expect(await balance(s.user.id)).toBe(1000);
    await prisma.returnRequest.update({ where: { id: rr.id }, data: { status: 'APPROVED' } });
    expect(await run()).toMatchObject({ revoked: 1 });
    expect(await balance(s.user.id)).toBe(0);
  });

  it('trả 1 trong 2 chai sau khi thưởng: còn chai, giữ thưởng', async () => {
    const s = await scenario(2);
    await run();
    await sleep(10);
    await returnFor(s.user.id, s.o0.id, s.bottleItem.id, 1, 'APPROVED');
    expect(await run()).toMatchObject({ revoked: 0 });
    expect(await balance(s.user.id)).toBe(1000);
  });

  it('khách đã tiêu gần hết điểm: chỉ thu theo số dư, không để âm; hết sạch lúc quét thì chưa ghi dòng thu hồi (thưởng vẫn được xét lại các ngày sau)', async () => {
    const partial = await scenario(1);
    await run();
    await prisma.user.update({ where: { id: partial.user.id }, data: { pointsBalance: 400 } });
    await sleep(10);
    await returnFor(partial.user.id, partial.o0.id, partial.bottleItem.id, 1, 'APPROVED');
    await run();
    expect((await ledger(partial.user.id, 'REFILL_SWAP_REVERSED'))[0]).toMatchObject({ delta: -400 });
    expect(await balance(partial.user.id)).toBe(0);

    const none = await scenario(1);
    await run();
    await prisma.user.update({ where: { id: none.user.id }, data: { pointsBalance: 0 } });
    await sleep(10);
    await returnFor(none.user.id, none.o0.id, none.bottleItem.id, 1, 'APPROVED');
    expect(await run()).toMatchObject({ revoked: 0, failed: 0 });
    expect(await ledger(none.user.id, 'REFILL_SWAP_REVERSED')).toHaveLength(0);
    expect(await balance(none.user.id)).toBe(0);
  });

  it('hai lượt chạy cùng lúc cho một thưởng cần thu hồi: chỉ một dòng thu hồi', async () => {
    const s = await scenario(1);
    await run();
    await sleep(10);
    await returnFor(s.user.id, s.o0.id, s.bottleItem.id, 1, 'APPROVED');
    await Promise.all([run(), run(), run()]);
    expect(await ledger(s.user.id, 'REFILL_SWAP_REVERSED')).toHaveLength(1);
    expect(await balance(s.user.id)).toBe(0);
  });
});
