import { FOOD_WEEKLY_CADENCE, REPURCHASE_DUE_REPEAT_ONLY_KEY } from './repurchase-due.rules';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { RepurchaseDueService } from './repurchase-due.service';

jest.mock('../catalog/refill/refill-pair-table', () => ({ loadRefillPairTable: jest.fn(async () => new Map([['p1', 'pR'], ['p2', 'pR2']])) }));
jest.mock('./repurchase-due.rules', () => {
  const actual = jest.requireActual('./repurchase-due.rules');
  return { ...actual, cadenceFor: () => ({ minDays: 1, maxDays: 99 }), pickRepurchaseDue: jest.fn(), newerScanResetsCycle: () => false };
});
import { pickRepurchaseDue } from './repurchase-due.rules';

const line = (productId: string, variationId: string) => ({
  orderId: `o-${productId}`, orderCreatedAt: new Date(), deliveredAt: new Date(), variationId, productId, productName: `SP ${productId}`, quantity: 1, returnedQty: 0, partnerOwned: false,
});
const row = (productId: string, variationId: string) => ({
  orderId: `o-${productId}`, orderCreatedAt: new Date().toISOString(), deliveredAt: new Date().toISOString(), variationId, productId, productName: `SP ${productId}`, storefrontId: null, quantity: 1, returnedQty: 0,
});
const offerVar = (id: string, productId: string, price = 100) => ({
  id, productId, name: id, retailPrice: price, salePrice: null, product: { id: productId, slug: productId, name: `Tên ${productId}`, thumbnail: null },
});

function setup(o: { picks: { productId: string; variationId: string }[]; variations: ReturnType<typeof offerVar>[]; inCart?: string[]; repeat?: { productId: string; orderId: string }[] }) {
  (pickRepurchaseDue as jest.Mock).mockReturnValue(o.picks.map((p) => ({ line: line(p.productId, p.variationId), days: 20 })));
  const variationFindMany = jest.fn().mockResolvedValue(o.variations);
  const variationFindFirst = jest.fn();
  const cartFindMany = jest.fn().mockResolvedValue((o.inCart ?? []).map((variationId) => ({ variationId })));
  const cartFindFirst = jest.fn();
  const prisma = {
    $queryRaw: jest.fn()
      .mockResolvedValueOnce(o.picks.map((p) => row(p.productId, p.variationId)))
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(o.repeat ?? [])
      .mockResolvedValue([]),
    subscription: { findMany: jest.fn().mockResolvedValue([]) },
    variation: { findMany: variationFindMany, findFirst: variationFindFirst },
    cartItem: { findMany: cartFindMany, findFirst: cartFindFirst },
    externalPointsClaim: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    product: { findMany: jest.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
  const config = { get: jest.fn(async (k: string) => (k === REPURCHASE_DUE_REPEAT_ONLY_KEY ? o.repeat !== undefined : true)) } as unknown as SystemConfigService;
  return { svc: new RepurchaseDueService(prisma, config), variationFindMany, variationFindFirst, cartFindMany, cartFindFirst };
}

describe('RepurchaseDueService.forUser: gom truy vấn ứng viên (P-T-282, hết N+1)', () => {
  it('LIMIT 100 không cắt nhịp tuần Thực phẩm: truy vấn ứng viên lọc SKU CDL- theo cửa sổ 6-10 ngày NGAY TRONG SQL (trước LIMIT), hàng khác giữ cửa sổ cũ', async () => {
    const { svc } = setup({ picks: [{ productId: 'p1', variationId: 'v1' }], variations: [offerVar('v1', 'p1')] });
    const queryRaw = (svc as unknown as { prisma: { $queryRaw: jest.Mock } }).prisma.$queryRaw;
    await svc.forUser('u1');
    const [strings, ...values] = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join('?');
    expect(sql).toContain("v.sku NOT LIKE 'CDL-%'");
    expect(sql.indexOf("v.sku NOT LIKE 'CDL-%'")).toBeLessThan(sql.indexOf('LIMIT'));
    const dates = values.filter((v): v is Date => v instanceof Date).map((d) => d.getTime());
    // Hai cặp mốc giao hàng: cửa sổ chung (6-40 ngày) và cửa sổ Thực phẩm (6-10 ngày, hẹp hơn).
    const spans = dates.map((t) => Math.round((Date.now() - t) / 864e5));
    expect(spans).toEqual(expect.arrayContaining([FOOD_WEEKLY_CADENCE.maxDays + 1]));
  });

  it('nhiều ứng viên: đọc biến thể ĐÚNG MỘT lần và giỏ ĐÚNG MỘT lần, không còn findFirst trong vòng', async () => {
    const { svc, variationFindMany, variationFindFirst, cartFindMany, cartFindFirst } = setup({
      picks: [{ productId: 'p1', variationId: 'v1' }, { productId: 'p2', variationId: 'v2' }, { productId: 'p3', variationId: 'v3' }],
      variations: [offerVar('vR', 'pR'), offerVar('v1', 'p1')],
      inCart: ['vR'],
    });
    await svc.forUser('u1');
    expect(variationFindMany).toHaveBeenCalledTimes(1);
    expect(cartFindMany).toHaveBeenCalledTimes(1);
    expect(variationFindFirst).not.toHaveBeenCalled();
    expect(cartFindFirst).not.toHaveBeenCalled();
  });

  it('truy vấn gộp: chỉ biến thể bán được (OFFERABLE) của sản phẩm cặp Refill hoặc biến thể đã mua; giỏ lọc đúng khách', async () => {
    const { svc, variationFindMany, cartFindMany } = setup({ picks: [{ productId: 'p1', variationId: 'v1' }], variations: [offerVar('vR', 'pR')] });
    await svc.forUser('u1');
    const where = variationFindMany.mock.calls[0]![0].where as { AND: [Record<string, unknown>, { OR: unknown[] }] };
    expect(where.AND[0]).toMatchObject({ isActive: true, stock: { gt: 0 }, product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null } });
    expect(where.AND[1].OR).toEqual([{ productId: { in: ['pR'] } }, { id: { in: ['v1'] } }]);
    expect(variationFindMany.mock.calls[0]![0].orderBy).toEqual([{ retailPrice: 'asc' }, { id: 'asc' }]);
    expect(cartFindMany.mock.calls[0]![0].where).toEqual({ cart: { userId: 'u1' }, variationId: { in: ['vR'] } });
  });

  it('giữ hành vi: có biến thể Refill thì mời Refill (rẻ nhất), kind refill', async () => {
    const { svc } = setup({
      picks: [{ productId: 'p1', variationId: 'v1' }],
      variations: [offerVar('vR-rẻ', 'pR', 50), offerVar('vR-đắt', 'pR', 90), offerVar('v1', 'p1')],
    });
    const r = await svc.forUser('u1');
    expect(r.item).toMatchObject({ variationId: 'vR-rẻ', kind: 'refill' });
  });

  it('giữ hành vi: không có Refill còn hàng thì mời chính món đã mua (same)', async () => {
    const { svc } = setup({ picks: [{ productId: 'p1', variationId: 'v1' }], variations: [offerVar('v1', 'p1')] });
    expect((await svc.forUser('u1')).item).toMatchObject({ variationId: 'v1', kind: 'same' });
  });

  it('giữ hành vi: món mời đã nằm trong giỏ thì bỏ qua, thử ứng viên kế', async () => {
    const { svc } = setup({
      picks: [{ productId: 'p1', variationId: 'v1' }, { productId: 'p3', variationId: 'v3' }],
      variations: [offerVar('vR', 'pR'), offerVar('v3', 'p3')],
      inCart: ['vR'],
    });
    expect((await svc.forUser('u1')).item).toMatchObject({ variationId: 'v3', kind: 'same' });
  });

  it('giữ hành vi: không biến thể nào bán được thì không có thẻ (item null) và không lỗi', async () => {
    const { svc } = setup({ picks: [{ productId: 'p1', variationId: 'v1' }], variations: [] });
    expect((await svc.forUser('u1')).item).toBeNull();
  });
});

describe('RepurchaseDueService: chế độ chỉ khách mua lặp', () => {
  const one = { picks: [{ productId: 'p1', variationId: 'v1' }], variations: [offerVar('v1', 'p1')] };
  it('cờ tắt: không truy vấn đếm đơn, thẻ như cũ và không có buyCount', async () => {
    const { svc } = setup(one);
    const r = await svc.forUser('u1');
    expect(r.item).not.toBeNull();
    expect(r.item).not.toHaveProperty('buyCount');
  });
  it('cờ bật, khách mới mua 1 đơn: không có thẻ', async () => {
    const { svc } = setup({ ...one, repeat: [{ productId: 'p1', orderId: 'o1' }] });
    expect((await svc.forUser('u1')).item).toBeNull();
  });
  it('cờ bật, mua 2 đơn khác nhau: có thẻ kèm buyCount 2', async () => {
    const { svc } = setup({ ...one, repeat: [{ productId: 'p1', orderId: 'o1' }, { productId: 'p1', orderId: 'o2' }] });
    expect((await svc.forUser('u1')).item).toMatchObject({ variationId: 'v1', buyCount: 2 });
  });
  it('cờ bật, chai một đơn + gói Refill ghép cặp ở đơn khác: tính là mua lặp', async () => {
    const { svc } = setup({ ...one, repeat: [{ productId: 'p1', orderId: 'o1' }, { productId: 'pR', orderId: 'o2' }] });
    expect((await svc.forUser('u1')).item).toMatchObject({ buyCount: 2 });
  });
  it('cờ bật, sản phẩm lặp nhưng hết hàng: không có thẻ (vẫn kiểm tồn)', async () => {
    const { svc } = setup({ ...one, variations: [], repeat: [{ productId: 'p1', orderId: 'o1' }, { productId: 'p1', orderId: 'o2' }] });
    expect((await svc.forUser('u1')).item).toBeNull();
  });
});
