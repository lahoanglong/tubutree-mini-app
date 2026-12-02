import { runInClientChannel } from '../../common/client-channel';
import { MINIAPP_RESTRICTED_PRODUCT_WHERE } from '../catalog/miniapp-restricted';
import { GiftAiComboService } from './gift-ai-combo.service';

const card = (id: string, price: number, over: Record<string, unknown> = {}) => ({
  id,
  slug: `slug-${id}`,
  brand: 'Tubu',
  name: `Món ${id}`,
  thumbnail: null,
  basePrice: price,
  salePrice: null,
  repVariationId: `v-${id}`,
  inStock: true,
  ...over,
});

const PRODUCTS = [
  { id: 'tra', categoryIds: ['cat-coffee'], shortDesc: 'Trà xanh Thái Nguyên' },
  { id: 'mat', categoryIds: ['cat-food'], shortDesc: null },
  { id: 'hat', categoryIds: ['cat-food'], shortDesc: null },
  { id: 'giat', categoryIds: ['cat-cleaning'], shortDesc: null },
];
const CARDS = [card('tra', 245_000), card('mat', 320_000), card('hat', 210_000), card('giat', 189_000)];

function setup(env: Record<string, string> = { ANTHROPIC_API_KEY: 'k-test' }) {
  const prisma = {
    product: { findMany: jest.fn().mockResolvedValue(PRODUCTS) },
    flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
    variation: { findMany: jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] } } }) => Promise.resolve(where.id.in.map((id) => ({ id, stock: 20 })))) },
    category: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'cat-coffee', name: 'Trà & Cà phê' },
        { id: 'cat-food', name: 'Nông sản & Thực phẩm' },
        { id: 'cat-cleaning', name: 'Tẩy rửa' },
      ]),
    },
    coupon: {
      findMany: jest.fn().mockResolvedValue([
        { code: 'WELCOME30', type: 'AMOUNT', value: 30_000, minOrder: 199_000, maxDiscount: null, applyTo: null, usageLimit: null, usedCount: 0 },
        { code: 'XANH10', type: 'PERCENT', value: 10, minOrder: 250_000, maxDiscount: 50_000, applyTo: null, usageLimit: null, usedCount: 0 },
        { code: 'CHI_MAT', type: 'PERCENT', value: 30, minOrder: null, maxDiscount: null, applyTo: { productIds: ['mat'] }, usageLimit: null, usedCount: 0 },
      ]),
    },
  };
  const catalog = { cardsByIds: jest.fn().mockImplementation((ids: string[]) => Promise.resolve(CARDS.filter((c) => ids.includes(c.id)))) };
  const config = { get: (k: string) => env[k] };
  return { prisma, catalog, svc: new GiftAiComboService(prisma as never, catalog as never, config as never) };
}

const fetchMock = jest.fn();
const claudeSays = (combos: unknown) =>
  Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ content: [{ type: 'text', text: JSON.stringify({ combos }) }], stop_reason: 'end_turn' }) });
const sentBody = (call = 0) => JSON.parse((fetchMock.mock.calls[call] as [string, RequestInit])[1].body as string) as Record<string, unknown>;
const MINI = { miniapp: true, hideRestricted: true };

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('GiftAiComboService', () => {
  it('Claude lắp combo theo mã: giá thật, tổng, mã giảm công khai tốt nhất (bỏ mã gắn sản phẩm), structured output + effort low', async () => {
    const { svc } = setup();
    fetchMock.mockReturnValueOnce(claudeSays([{ title: 'Combo Tết thanh tao', reason: 'Trà và mật ong ấm áp.', items: [{ code: 'm1', qty: 1 }, { code: 'm2', qty: 1 }] }]));
    const out = await svc.suggest('partner', '500k-1m', 1_000);
    expect(out.source).toBe('ai');
    expect(out.combos).toHaveLength(1);
    expect(out.combos[0]).toMatchObject({
      id: 'partner-500k-1m-1',
      title: 'Combo Tết thanh tao',
      reason: 'Trà và mật ong ấm áp.',
      total: 565_000,
      coupon: { code: 'XANH10', discount: 50_000 },
    });
    expect(out.combos[0]!.items.map((i) => [i.productId, i.variationId, i.quantity, i.product.slug])).toEqual([
      ['tra', 'v-tra', 1, 'slug-tra'],
      ['mat', 'v-mat', 1, 'slug-mat'],
    ]);
    const body = sentBody();
    expect(body.model).toBe('claude-sonnet-5-5');
    expect(body.output_config).toMatchObject({ effort: 'low', format: { type: 'json_schema' } });
    expect(JSON.stringify(body)).not.toContain('k-test');
  });

  it('bộ đệm 15 phút theo (kênh, người nhận, ngân sách): lần sau không gọi Claude; combo hết hàng thì gọi lại', async () => {
    const { svc, prisma } = setup();
    const combo = { title: 'Combo A', reason: 'Ấm áp.', items: [{ code: 'm1', qty: 1 }, { code: 'm2', qty: 1 }] };
    fetchMock.mockReturnValue(claudeSays([combo]));
    await svc.suggest('family', '500k-1m', 1_000);
    await svc.suggest('family', '500k-1m', 2_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Kho đọc lại sau 30 giây; món "mat" hết hàng thì combo cũ không còn hợp lệ.
    prisma.variation.findMany.mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
      Promise.resolve(where.id.in.filter((id) => id !== 'v-mat').map((id) => ({ id, stock: 20 }))),
    );
    const again = await svc.suggest('family', '500k-1m', 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(again.combos.flatMap((c) => c.items.map((i) => i.productId))).not.toContain('mat');
  });

  it('Claude lỗi hay trả combo sai luật thì dùng bộ chọn dự phòng, combo vẫn trong ngân sách', async () => {
    const { svc } = setup();
    fetchMock.mockReturnValueOnce(Promise.resolve({ ok: false, status: 529, json: () => Promise.resolve({ error: { type: 'overloaded_error' } }) }));
    const out = await svc.suggest('colleague', '500k-1m', 1_000);
    expect(out.source).toBe('pick');
    expect(out.combos.length).toBeGreaterThan(0);
    for (const c of out.combos) {
      expect(c.total).toBeGreaterThanOrEqual(500_000);
      expect(c.total).toBeLessThanOrEqual(1_000_000);
      expect(c.reason).toBeNull();
    }
    const { svc: svc2 } = setup();
    fetchMock.mockReturnValueOnce(claudeSays([{ title: 'Combo', reason: 'x', items: [{ code: 'm1', qty: 1 }, { code: 'm9', qty: 1 }] }]));
    expect((await svc2.suggest('colleague', '500k-1m', 1_000)).source).toBe('pick');
  });

  it('không có khoá hoặc AI_ADVISOR_ENABLED=false: không gọi Claude', async () => {
    for (const env of [{}, { ANTHROPIC_API_KEY: 'k-test', AI_ADVISOR_ENABLED: 'false' }] as Record<string, string>[]) {
      const { svc } = setup(env);
      const out = await svc.suggest('partner', '500k-1m', 1_000);
      expect(out.source).toBe('pick');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('W83-02: Mini App đang ẩn hàng hạn chế thì câu quét kho có NOT nhóm hạn chế, kho và bộ đệm tách khỏi web', async () => {
    const { svc, prisma } = setup();
    fetchMock.mockReturnValue(claudeSays([{ title: 'Combo A', reason: 'Ấm áp.', items: [{ code: 'm1', qty: 1 }, { code: 'm2', qty: 1 }] }]));
    await runInClientChannel(MINI, () => svc.suggest('partner', '500k-1m', 1_000));
    const miniWhere = prisma.product.findMany.mock.calls[0]![0].where;
    expect(miniWhere).toEqual({ AND: [expect.objectContaining({ fulfilment: 'TUBU', isActive: true }), { NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE }] });
    await svc.suggest('partner', '500k-1m', 2_000);
    const webWhere = prisma.product.findMany.mock.calls[1]![0].where;
    expect(webWhere).not.toHaveProperty('AND');
    expect(webWhere).toMatchObject({ fulfilment: 'TUBU', storefrontId: null });
    // Kênh web không dùng lại combo đã lắp cho Mini App (khoá đệm khác nhau).
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('món đang Giờ vàng không vào kho ứng viên (giá thẻ khác giá giỏ)', async () => {
    const { svc, prisma, catalog } = setup();
    prisma.flashSaleItem.findMany.mockResolvedValue([{ variationId: 'v-mat', soldCount: 0, quota: 10, variation: { productId: 'mat' } }]);
    fetchMock.mockReturnValue(claudeSays([]));
    await svc.suggest('partner', '500k-1m', 1_000);
    expect(catalog.cardsByIds.mock.calls[0]![0]).not.toContain('mat');
    expect(JSON.stringify(sentBody())).not.toContain('Món mat');
  });
});
