import { CatalogService } from './catalog.service';
import { CARD_PRODUCT_SELECT } from './card-select';
import { HOME_PERSONAL_FEED_ENABLED_KEY, VIEWED_PICKS_POOL } from './viewed-picks';
import { ZONE_PUBLIC_FLAG_KEY, closedZones, closedZonesExclusionWhere } from './zone-internal-preview';
import { ZONES_ENABLED_KEY, ZONE_STOREFRONTS_KEY } from './zone-storefronts';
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

function setup(
  flag: unknown,
  rows: { viewed: ReturnType<typeof product>[]; pool: ReturnType<typeof product>[] },
  opts: { foodOpen?: boolean; flowerOpen?: boolean; zonesLive?: boolean } = {},
) {
  const calls: Record<string, unknown>[] = [];
  const findMany = jest.fn(async (args: Record<string, unknown>) => {
    calls.push(args);
    const json = JSON.stringify(args.where);
    if (json.includes('"slug":{"in"')) return rows.viewed;
    if (json.includes('"hasSome"')) return rows.pool;
    const ids = (/"id":\{"in":(\[[^\]]*\])/.exec(json)?.[1] ?? '[]') as string;
    return rows.pool.filter((p) => (JSON.parse(ids) as string[]).includes(p.id));
  });
  const prisma = {
    product: { findMany },
    flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
    storefront: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
  } as unknown as PrismaService;
  const values: Record<string, unknown> = {
    [HOME_PERSONAL_FEED_ENABLED_KEY]: flag,
    [ZONE_PUBLIC_FLAG_KEY.flower]: opts.flowerOpen ?? true,
    [ZONE_PUBLIC_FLAG_KEY.food]: opts.foodOpen ?? true,
    // Như PROD sau khi mở khu: kệ chung (Bán chạy, danh sách...) ẩn mọi gian khu vì khu có trang riêng.
    ...(opts.zonesLive ? { [ZONES_ENABLED_KEY]: true, [ZONE_STOREFRONTS_KEY]: { food: 'sf-food', flower: 'sf-flower', gifts: 'sf-gifts' } } : {}),
  };
  const config = { get: jest.fn(async (key: string, fb?: unknown) => (key in values ? values[key] : fb)) } as unknown as SystemConfigService;
  return { svc: new CatalogService(prisma, config), calls, findMany, config };
}
const whereJson = (q: Record<string, unknown>) => JSON.stringify(q.where);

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

  it('ứng viên chỉ lấy món còn hàng, mỗi món đã xem một câu riêng theo danh mục của nó (danh mục nhỏ của món mới nhất không bị danh mục lớn chiếm hết)', async () => {
    const { svc, calls } = setup(true, {
      viewed: [product('hoa-1', { categoryIds: ['hoa'] }), product('giat-1', { categoryIds: ['giat', 'nha'] })],
      pool: [product('x')],
    });
    await svc.viewedPicks('hoa-1,giat-1');
    const poolQs = calls.filter((q) => whereJson(q).includes('"hasSome"')) as { where: Record<string, unknown>; take?: number }[];
    expect(poolQs.map((q) => /"hasSome":(\[[^\]]*\])/.exec(whereJson(q))![1])).toEqual(['["hoa"]', '["giat","nha"]']);
    for (const q of poolQs) {
      expect(q.take).toBe(VIEWED_PICKS_POOL / 2);
      expect(whereJson(q)).toContain('"stock":{"gt":0}');
      expect(whereJson(q)).toContain('"notIn":["hoa-1","giat-1"]');
    }
  });

  it('khu Thực phẩm đóng (zones.food_enabled tắt): cả ba câu đều loại hàng khu đóng, như các khối gợi ý khác', async () => {
    const { svc, calls, config } = setup(true, { viewed: [product('a')], pool: [product('b')] }, { foodOpen: false });
    await svc.viewedPicks('a');
    const hide = JSON.stringify(closedZonesExclusionWhere(await closedZones(config)));
    expect(hide).toContain('storefront');
    expect(calls).toHaveLength(3);
    for (const q of calls) expect(whereJson(q)).toContain(hide);
  });

  it('khu đã mở (zones.enabled bật, Thực phẩm + Hoa công khai): món khu vẫn là món đã xem và ứng viên, không bị ẩn như kệ chung Homecare', async () => {
    const { svc, calls } = setup(true, { viewed: [product('a')], pool: [product('b')] }, { zonesLive: true });
    await svc.viewedPicks('a');
    expect(calls).toHaveLength(3);
    for (const q of calls) {
      expect(whereJson(q)).not.toContain('sf-food');
      expect(whereJson(q)).not.toContain('sf-flower');
    }
  });

  it('khu đã mở: gian khu Quà (không có cờ mở công khai, không thuộc ba khu chia chỗ) vẫn bị ẩn như trước', async () => {
    const { svc, calls } = setup(true, { viewed: [product('a')], pool: [product('b')] }, { zonesLive: true });
    await svc.viewedPicks('a');
    expect(calls).toHaveLength(3);
    for (const q of calls) expect(whereJson(q)).toContain('sf-gifts');
    // zones.enabled tắt: bộ lọc catalog chung không ẩn gian nào, gợi ý cũng vậy.
    const off = setup(true, { viewed: [product('a')], pool: [product('b')] });
    await off.svc.viewedPicks('a');
    for (const q of off.calls) expect(whereJson(q)).not.toContain('sf-gifts');
  });

  it('khu đã mở nhưng Hoa đóng: chỉ loại hàng khu Hoa, hàng khu Thực phẩm vẫn gợi ý được', async () => {
    const { svc, calls } = setup(true, { viewed: [product('a')], pool: [product('b')] }, { zonesLive: true, flowerOpen: false });
    await svc.viewedPicks('a');
    expect(calls).toHaveLength(3);
    for (const q of calls) {
      expect(whereJson(q)).toContain('sf-flower');
      expect(whereJson(q)).not.toContain('sf-food');
    }
  });

  it('chỉ hỏi tối đa 8 slug đầu (mới nhất), bỏ lặp', async () => {
    const { svc, calls } = setup(true, { viewed: [], pool: [] });
    await svc.viewedPicks(['a', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].join(','));
    expect((calls[0]!.where as { slug: { in: string[] } }).slug.in).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });
});
