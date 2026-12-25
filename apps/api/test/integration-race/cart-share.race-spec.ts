import { CART_SHARE_ENABLED_KEY, CART_SHARE_KEEP_DAYS } from '@tubutree/shared-types';
import {
  CART_SHARE_DEVICE_DAILY_CAP,
  CART_SHARE_IP_DAILY_CAP,
  CART_SHARE_LIMIT,
  CART_SHARE_MISS_CAP,
  CartShareService,
} from '../../src/modules/cart-share/cart-share.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createUser, deleteItData, warmPool } from './helpers';

const DAY = 86_400_000;

/** "Gửi giỏ này" trên Postgres THẬT: link không giữ gì về người gửi, bấm lặp ra một link, trần theo máy và IP, hết hạn, đưa vào giỏ không gấp đôi. */
describe('cart share (real Postgres)', () => {
  let prisma: PrismaService;
  let svc: CartShareService;
  const flags: Record<string, unknown> = {};
  const userIds: string[] = [];
  const productIds: string[] = [];
  const config = { get: async (k: string, fb: unknown) => (k in flags ? flags[k] : fb) } as never;
  const env = { get: () => 'it-secret-it-secret-it-secret-it-secret' } as never;
  const analytics = { record: jest.fn(), recordMany: jest.fn() };

  let seq = 0;
  const meta = () => ({ deviceId: `it-share-device-${Date.now()}-${++seq}`, ip: `it-share-ip-${Date.now()}-${seq}` });
  const tagOf = () => Array.from({ length: 8 }, () => 'abcdefghjkmnpqrstuvwyz'[Math.floor(Math.random() * 22)]).join('');

  async function variation(stock: number, over: { sale?: number; isActive?: boolean } = {}) {
    const tag = tagOf();
    const p = await prisma.product.create({
      data: {
        brand: 'IT',
        slug: `itcs-${tag}`,
        name: `Món ${tag}`,
        description: 'IT',
        basePrice: 100_000,
        thumbnail: `https://res.cloudinary.com/it/${tag}.jpg`,
        isActive: over.isActive ?? true,
        variations: { create: [{ sku: `ITCS-${tag}`, name: 'Chai 500ml', attributes: {}, retailPrice: 100_000, salePrice: over.sale ?? null, stock }] },
      },
      include: { variations: true },
    });
    productIds.push(p.id);
    return { ...p.variations[0]!, slug: p.slug, productId: p.id };
  }
  const user = async () => {
    const u = await createUser(prisma);
    userIds.push(u.id);
    return u;
  };
  const cartOf = async (userId: string) =>
    Object.fromEntries((await prisma.cartItem.findMany({ where: { cart: { userId } } })).map((i) => [i.variationId, i.quantity]));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const cart = new CartService(prisma, {} as never, config, {} as never, analytics as never, {} as never);
    jest.spyOn(cart as never as { runAfterAdd: () => Promise<void> }, 'runAfterAdd').mockResolvedValue(undefined);
    svc = new CartShareService(prisma, config, env, cart);
  });
  beforeEach(() => {
    flags[CART_SHARE_ENABLED_KEY] = true;
    analytics.recordMany.mockClear();
  });
  afterAll(async () => {
    await prisma.cartShare.deleteMany({});
    await prisma.cartShareCounter.deleteMany({});
    await deleteItData(prisma, { userIds, productIds });
    await prisma.$disconnect();
  });

  it('dòng lưu chỉ có mã phân loại và số lượng; hạn đúng 14 ngày', async () => {
    const v = await variation(5);
    const m = meta();
    const now = new Date();
    const out = await svc.create(m, [{ variationId: v.id, quantity: 2 }], now);
    expect(Date.parse(out.expiresAt) - now.getTime()).toBe(CART_SHARE_KEEP_DAYS * DAY);
    const row = await prisma.cartShare.findUniqueOrThrow({ where: { code: out.code } });
    expect(Object.keys(row).sort()).toEqual(['code', 'createdAt', 'dedupeKey', 'expiresAt', 'items']);
    expect(row.items).toEqual([{ variationId: v.id, quantity: 2 }]);
    expect(JSON.stringify(row)).not.toContain(m.deviceId);
    expect(JSON.stringify(row)).not.toContain(m.ip);
  });

  it('8 lần bấm cùng lúc với cùng giỏ (khác thứ tự dòng) ra một link và tốn một lượt; máy khác ra link khác', async () => {
    const [a, b] = [await variation(5), await variation(5)];
    const m = meta();
    const lines = [
      { variationId: a.id, quantity: 1 },
      { variationId: b.id, quantity: 2 },
    ];
    await prisma.cartShareCounter.deleteMany({});
    const outs = await Promise.all(Array.from({ length: 8 }, (_, i) => svc.create(m, i % 2 ? lines : [...lines].reverse())));
    expect(new Set(outs.map((o) => o.code)).size).toBe(1);
    expect((await prisma.cartShareCounter.findMany({})).map((c) => c.count)).toEqual([1, 1]);
    expect((await svc.create(meta(), lines)).code).not.toBe(outs[0]!.code);
  });

  it.each([
    ['máy', CART_SHARE_DEVICE_DAILY_CAP, (m: ReturnType<typeof meta>) => ({ ...meta(), deviceId: m.deviceId })],
    ['IP', CART_SHARE_IP_DAILY_CAP, (m: ReturnType<typeof meta>) => ({ ...meta(), ip: m.ip })],
  ])('trần theo %s: đúng %i link mỗi ngày kể cả khi bấm cùng lúc, hôm sau mở lại', async (_n, cap, same) => {
    const v = await variation(200);
    const base = meta();
    const now = new Date();
    const lines = (i: number) => [{ variationId: v.id, quantity: (i % 99) + 1 }];
    const res = await Promise.allSettled(Array.from({ length: cap + 4 }, (_, i) => svc.create(same(base), lines(i), now)));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(cap);
    for (const r of res) if (r.status === 'rejected') expect(r.reason.getResponse()).toMatchObject({ code: CART_SHARE_LIMIT });
    await expect(svc.create(same(base), lines(0), new Date(now.getTime() + DAY))).resolves.toBeTruthy();
  });

  it('không có món nào bán được thì từ chối; món đã ngừng bán không vào link', async () => {
    const [ok, off] = [await variation(5), await variation(5, { isActive: false })];
    await expect(svc.create(meta(), [{ variationId: off.id, quantity: 1 }])).rejects.toMatchObject({ status: 400 });
    const out = await svc.create(meta(), [
      { variationId: off.id, quantity: 1 },
      { variationId: ok.id, quantity: 1 },
    ]);
    expect((await svc.view(out.code, 'k'))!.items.map((i) => i.variationId)).toEqual([ok.id]);
  });

  it('người nhận thấy giá công khai lúc mở, không phải lúc gửi; món hết, còn ít, ngừng bán ghi rõ', async () => {
    const [ok, low, out, off] = [await variation(50, { sale: 80_000 }), await variation(9), await variation(3), await variation(3)];
    const { code } = await svc.create(
      meta(),
      [ok, low, out, off].map((v) => ({ variationId: v.id, quantity: 3 })),
    );
    await prisma.variation.update({ where: { id: ok.id }, data: { retailPrice: 120_000, salePrice: 90_000 } });
    await prisma.variation.update({ where: { id: low.id }, data: { stock: 2 } });
    await prisma.variation.update({ where: { id: out.id }, data: { stock: 0 } });
    await prisma.product.update({ where: { id: off.productId }, data: { isActive: false } });
    const dto = (await svc.view(code.toLowerCase(), 'k'))!;
    expect(dto.items.map((i) => [i.variationId, i.status, i.available])).toEqual([
      [ok.id, 'OK', 3],
      [low.id, 'LOW', 2],
      [out.id, 'OUT_OF_STOCK', 0],
      [off.id, 'UNAVAILABLE', 0],
    ]);
    expect(dto.items[0]).toEqual({
      variationId: ok.id,
      slug: ok.slug,
      productName: expect.any(String),
      variationName: 'Chai 500ml',
      thumbnail: expect.stringContaining('https://'),
      quantity: 3,
      available: 3,
      price: 90_000,
      listPrice: 120_000,
      status: 'OK',
    });
  });

  it('hết hạn hoặc cờ tắt thì không mở, không tạo, không thêm giỏ; dọn xoá đúng link quá hạn', async () => {
    const v = await variation(5);
    const old = await svc.create(meta(), [{ variationId: v.id, quantity: 1 }], new Date(Date.now() - CART_SHARE_KEEP_DAYS * DAY - 1000));
    const live = await svc.create(meta(), [{ variationId: v.id, quantity: 1 }]);
    expect(await svc.view(old.code, 'k')).toBeNull();
    await svc.purgeExpired();
    expect(await prisma.cartShare.findUnique({ where: { code: old.code } })).toBeNull();
    expect(await svc.view(live.code, 'k')).not.toBeNull();
    const u = await user();
    flags[CART_SHARE_ENABLED_KEY] = 'true';
    expect(await svc.view(live.code, 'k')).toBeNull();
    await expect(svc.create(meta(), [{ variationId: v.id, quantity: 1 }])).rejects.toMatchObject({ status: 404 });
    await expect(svc.addToCart(u.id, live.code, 'k')).rejects.toMatchObject({ status: 404 });
    expect(await cartOf(u.id)).toEqual({});
  });

  it('dò mã sai quá trần thì bị chặn kể cả mã đúng; khách khác không bị ảnh hưởng', async () => {
    const v = await variation(5);
    const { code } = await svc.create(meta(), [{ variationId: v.id, quantity: 1 }]);
    for (let i = 0; i < CART_SHARE_MISS_CAP; i++) expect(await svc.view(`ABCDEFGH${22 + (i % 70)}`.replace(/[01]/g, '9'), 'ke-do')).toBeNull();
    await expect(svc.view(code, 'ke-do')).rejects.toMatchObject({ status: 429 });
    expect(await svc.view(code, 'khach')).not.toBeNull();
  });

  it('đưa vào giỏ: bỏ món hết, lấy phần còn lại, bù cho đủ chứ không cộng dồn, bấm cùng lúc không gấp đôi', async () => {
    const [a, low, out] = [await variation(50), await variation(9), await variation(3)];
    const { code } = await svc.create(
      meta(),
      [a, low, out].map((v) => ({ variationId: v.id, quantity: 3 })),
    );
    await prisma.variation.update({ where: { id: low.id }, data: { stock: 2 } });
    await prisma.variation.update({ where: { id: out.id }, data: { stock: 0 } });
    const u = await user();
    await prisma.cart.create({ data: { userId: u.id, items: { create: { variationId: a.id, quantity: 1 } } } });
    const outs = await Promise.all(Array.from({ length: 6 }, () => svc.addToCart(u.id, code, 'k')));
    for (const o of outs) expect(o).toEqual({ inCart: 2, skipped: 1 });
    expect(await cartOf(u.id)).toEqual({ [a.id]: 3, [low.id]: 2 });
    const events = analytics.recordMany.mock.calls.flatMap(([, rows]) => rows as { props: unknown }[]).map((r) => r.props);
    expect(events).toHaveLength(2);
    expect(events).toEqual(
      expect.arrayContaining([
        { variationId: a.id, quantity: 2, addSource: 'cart_share' },
        { variationId: low.id, quantity: 2, addSource: 'cart_share' },
      ]),
    );
  });

  it('giỏ người nhận đã nhiều hơn thì giữ nguyên', async () => {
    const a = await variation(50);
    const { code } = await svc.create(meta(), [{ variationId: a.id, quantity: 2 }]);
    const u = await user();
    await prisma.cart.create({ data: { userId: u.id, items: { create: { variationId: a.id, quantity: 7 } } } });
    expect(await svc.addToCart(u.id, code, 'k')).toEqual({ inCart: 1, skipped: 0 });
    expect(await cartOf(u.id)).toEqual({ [a.id]: 7 });
  });

  it('khách vừa thêm món đó ở tab khác (chưa commit lúc đọc giỏ) thì không ghi đè số lớn hơn', async () => {
    const [had, fresh] = [await variation(50), await variation(50)];
    const { code } = await svc.create(
      meta(),
      [had, fresh].map((v) => ({ variationId: v.id, quantity: 3 })),
    );
    const u = await user();
    const cart = await prisma.cart.create({ data: { userId: u.id, items: { create: { variationId: had.id, quantity: 1 } } } });
    let adding!: Promise<unknown>;
    await prisma.$transaction(async (tx) => {
      await tx.cartItem.updateMany({ where: { cartId: cart.id, variationId: had.id }, data: { quantity: { increment: 5 } } });
      await tx.cartItem.create({ data: { cartId: cart.id, variationId: fresh.id, quantity: 8 } });
      adding = svc.addToCart(u.id, code, 'k');
      await new Promise((r) => setTimeout(r, 500));
    });
    await expect(adding).resolves.toEqual({ inCart: 2, skipped: 0 });
    expect(await cartOf(u.id)).toEqual({ [had.id]: 6, [fresh.id]: 8 });
  });

  it('mở dồn link đã hết hạn không bị tính là dò mã', async () => {
    const v = await variation(5);
    const old = await svc.create(meta(), [{ variationId: v.id, quantity: 1 }], new Date(Date.now() - CART_SHARE_KEEP_DAYS * DAY - 1000));
    for (let i = 0; i < CART_SHARE_MISS_CAP + 5; i++) expect(await svc.view(old.code, 'nhom-zalo')).toBeNull();
  });
});
