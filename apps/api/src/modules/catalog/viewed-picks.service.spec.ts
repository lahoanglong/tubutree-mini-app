import { CatalogService } from './catalog.service';
import { CARD_PRODUCT_SELECT } from './card-select';
import { HOME_PERSONAL_FEED_ENABLED_KEY, VIEWED_PICKS_POOL } from './viewed-picks';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const product = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  slug: id,
  brand: 'b',
  name: id,
  thumbnail: '/public-image/product/x/thumb?v=1',
  basePrice: 1000,
  salePrice: null,
  isFeatured: false,
  ratingAvg: 4,
  reviewCount: 2,
  soldExternal: 1,
  soldApp: 2,
  createdAt: new Date('2026-10-01T00:00:00.000Z'),
  fulfilment: 'TUBU',
  storefrontId: null,
  storefront: null,
  categoryIds: ['giat'],
  variations: [{ id: `${id}-v`, sku: `${id}-s`, retailPrice: 50_000, salePrice: null, stock: 3 }],
  ...over,
});

function setup(flag: unknown, rows: { viewed: ReturnType<typeof product>[]; pool: ReturnType<typeof product>[] }) {
  const calls: Record<string, unknown>[] = [];
  const findMany = jest.fn(async (args: Record<string, unknown>) => {
    calls.push(args);
    const json = JSON.stringify(args.where);
    if (json.includes('"slug":{"in"')) return rows.viewed;
    if (json.includes('"hasSome"')) return rows.pool;
    const ids = (JSON.parse(json).id?.in ?? []) as string[];
    return rows.pool.filter((p) => ids.includes(p.id));
  });
  const prisma = {
    product: { findMany },
    flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
    storefront: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
  } as unknown as PrismaService;
  const config = { get: jest.fn(async (key: string, fb?: unknown) => (key === HOME_PERSONAL_FEED_ENABLED_KEY ? flag : fb)) } as unknown as SystemConfigService;
  return { svc: new CatalogService(prisma, config), calls, findMany };
}

describe('CatalogService.viewedPicks (GET /products/viewed-picks)', () => {
  it('cờ tắt, cờ không phải boolean true, hay không slug: rỗng và không chạm DB', async () => {
    for (const flag of [false, 'true', 1, undefined]) {
      const { svc, findMany } = setup(flag, { viewed: [product('a')], pool: [product('b')] });
      await expect(svc.viewedPicks('a')).resolves.toEqual([]);
      expect(findMany).not.toHaveBeenCalled();
    }
    const { svc, findMany } = setup(true, { viewed: [], pool: [] });
    await expect(svc.viewedPicks(' , ')).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('món đã xem không còn công khai: rỗng, không tìm ứng viên', async () => {
    const { svc, calls } = setup(true, { viewed: [], pool: [product('b')] });
    await expect(svc.viewedPicks('a,b')).resolves.toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('ba câu: món đã xem chỉ công khai, ứng viên cùng danh mục bỏ chính món đã xem, rồi thẻ đúng thứ tự xếp', async () => {
    const { svc, calls } = setup(true, {
      viewed: [product('a', { categoryIds: ['giat'] })],
      pool: [product('it-ban', { soldApp: 1 }), product('ban-chay', { soldApp: 90 })],
    });
    const out = await svc.viewedPicks('a');
    expect(out.map((c) => c.id)).toEqual(['ban-chay', 'it-ban']);
    expect(calls).toHaveLength(3);

    const [viewedQ, poolQ, cardsQ] = calls as { where: Record<string, unknown>; select: Record<string, unknown>; take?: number }[];
    expect(viewedQ!.where).toMatchObject({ isActive: true, approvalStatus: 'APPROVED', slug: { in: ['a'] } });
    expect(poolQ!.where).toMatchObject({ isActive: true, approvalStatus: 'APPROVED', categoryIds: { hasSome: ['giat'] }, id: { notIn: ['a'] } });
    expect(poolQ!.take).toBe(VIEWED_PICKS_POOL);
    for (const q of [viewedQ!, poolQ!]) for (const col of ['description', 'ingredients', 'images', 'dealerPrices']) expect(q.select).not.toHaveProperty(col);
    expect(cardsQ!.select).toBe(CARD_PRODUCT_SELECT);
    expect(JSON.stringify(out)).not.toContain('"stock"');
  });

  it('chỉ hỏi tối đa 8 slug đầu (mới nhất), bỏ lặp', async () => {
    const { svc, calls } = setup(true, { viewed: [], pool: [] });
    await svc.viewedPicks(['a', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].join(','));
    expect((calls[0]!.where as { slug: { in: string[] } }).slug.in).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });
});
