import { DISCOVER_SEARCH_FLAG, FLOWER_STOREFRONT_SLUG } from '@tubutree/shared-types';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { CatalogService } from './catalog.service';
import { foldVietnamese } from './search-text';
import { ZONES_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY, ZONE_FOOD_ENABLED_KEY, ZONE_STOREFRONTS_KEY } from './zone-storefronts';

type Row = { id: string; storefrontId: string | null; name: string; stock: number };

/** Hàng giả: tên quyết định từ khoá nào khớp (khớp chứa, không dấu), gian hàng quyết định khu. */
const ROWS: Row[] = [
  { id: 'f1', storefrontId: 'sf_flower', name: 'Bó hoa sinh nhật hồng', stock: 0 },
  { id: 'f2', storefrontId: 'sf_flower', name: 'Hộp hoa sinh nhật', stock: 3 },
  { id: 'f3', storefrontId: 'sf_flower', name: 'Bó hoa hồng đỏ', stock: 2 },
  { id: 'd1', storefrontId: 'sf_food', name: 'Thịt heo ba rọi', stock: 5 },
  { id: 'd2', storefrontId: 'sf_food', name: 'Cá basa phi lê', stock: 5 },
  { id: 'd3', storefrontId: 'sf_food', name: 'Rau muống', stock: 5 },
  { id: 'd4', storefrontId: 'sf_food', name: 'Hoa hồng ăn được', stock: 5 },
  { id: 't1', storefrontId: null, name: 'Hộp quà xanh Tubu', stock: 4 },
  { id: 'g1', storefrontId: 'sf_gifts', name: 'Hộp quà khu quà', stock: 4 },
];

const BASE_CFG = {
  [DISCOVER_SEARCH_FLAG]: true,
  [ZONES_ENABLED_KEY]: true,
  [ZONE_FLOWER_ENABLED_KEY]: true,
  [ZONE_FOOD_ENABLED_KEY]: true,
  [ZONE_STOREFRONTS_KEY]: { food: 'sf_food', gifts: 'sf_gifts' },
};

function build(cfg: Record<string, unknown>, opts: { failTerm?: string } = {}) {
  const queryRaw = jest.fn(async (sql: Prisma.Sql) => {
    // textMatchSql: mỗi từ đã gấp dấu là một mẫu LIKE `%từ%` (nối AND); mẫu xếp hạng cả cụm nối từ bằng `_` nên bỏ qua.
    const words = [...new Set(sql.values.filter((v): v is string => typeof v === 'string' && /^%[^%_]+%$/.test(v)).map((v) => v.replace(/%/g, '')))];
    if (opts.failTerm && words.join(' ') === foldVietnamese(opts.failTerm)) throw new Error('db down');
    return ROWS.filter((r) => words.every((w) => foldVietnamese(r.name).includes(w))).map((r) => ({ id: r.id }));
  });
  const findMany = jest.fn(async (args: { where: unknown }) => {
    const ids = JSON.stringify(args.where).match(/"in":\[([^\]]*)\]/)?.[1]?.replace(/"/g, '').split(',') ?? [];
    return ROWS.filter((r) => ids.includes(r.id)).map((r) => ({ id: r.id, storefrontId: r.storefrontId }));
  });
  const prisma = {
    product: { findMany },
    storefront: {
      // Gian hàng Thực phẩm khai trong cấu hình đã bị gỡ: vẫn là hàng của khu, nhưng không có slug "Xem tất cả".
      findMany: jest.fn(async () => [
        { id: 'sf_flower', slug: FLOWER_STOREFRONT_SLUG, isPublished: true, takenDownAt: null },
        { id: 'sf_food', slug: 'food-old', isPublished: true, takenDownAt: new Date('2026-12-01T00:00:00Z') },
      ]),
      findFirst: jest.fn(async () => ({ id: 'sf_flower' })),
    },
    $queryRaw: queryRaw,
  } as unknown as PrismaService;
  const get = jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb));
  const svc = new CatalogService(prisma, { get } as unknown as SystemConfigService);
  // Thẻ giả cùng thứ tự đầu vào: `toCards` thật đọc nhiều bảng phụ (ảnh, gian hàng, nhãn) đã có spec riêng.
  const toCards = jest
    .spyOn(svc as unknown as { toCards: (rows: { id: string }[]) => Promise<unknown[]> }, 'toCards')
    .mockImplementation(async (rows) => rows.map((r) => ({ id: r.id, inStock: (ROWS.find((x) => x.id === r.id)?.stock ?? 0) > 0 })));
  return { svc, queryRaw, findMany, toCards };
}

const railIds = (out: { rails: { zone: string; items: unknown[] }[] }) => out.rails.map((r) => [r.zone, (r.items as { id: string }[]).map((c) => c.id)]);

describe('CatalogService.discover: tìm theo nhu cầu liên khu', () => {
  it('cờ catalog.discover_search_enabled chưa là boolean true: rỗng, không đọc DB', async () => {
    for (const flag of [undefined, false, 'true', 1]) {
      const t = build({ ...BASE_CFG, [DISCOVER_SEARCH_FLAG]: flag });
      await expect(t.svc.discover('quà sinh nhật')).resolves.toEqual({ intent: null, rails: [] });
      expect(t.queryRaw).not.toHaveBeenCalled();
      expect(t.findMany).not.toHaveBeenCalled();
    }
  });

  it('"quà sinh nhật": kệ Hoa (còn hàng trước) rồi Hộp quà xanh; hàng khu quà đang ẩn và hàng thực phẩm không lọt', async () => {
    const out = await build(BASE_CFG).svc.discover('quà sinh nhật');
    expect(out.intent).toBe('birthday');
    expect(railIds(out)).toEqual([
      // Xen kẽ từ khoá: f1 ("hoa sinh nhật"), f3 ("bó hoa"), f2 ("hộp hoa"); rồi đẩy f1 hết hàng xuống cuối.
      ['flower', ['f3', 'f2', 'f1']],
      ['gift', ['t1']],
    ]);
    // "Xem tất cả" của Mini: gian hàng Hoa theo slug cố định; kệ Hộp quà xanh không có gian hàng.
    expect(out.rails.map((r) => r.storefrontSlug)).toEqual([FLOWER_STOREFRONT_SLUG, null]);
  });

  it('"bữa tối nhanh": một kệ Thực phẩm xen kẽ thịt, cá, rau', async () => {
    const out = await build(BASE_CFG).svc.discover('bữa tối nhanh');
    expect(out.intent).toBe('quick_dinner');
    expect(railIds(out)).toEqual([['food', ['d1', 'd2', 'd3']]]);
    expect(out.rails[0]!.storefrontSlug).toBeNull();
  });

  it('khu Hoa nhận ra theo slug cố định khi chưa khai trong catalog.zone_storefronts; tên món không có nhu cầu ra kệ từng khu', async () => {
    const out = await build(BASE_CFG).svc.discover('hoa hồng');
    expect(out.intent).toBeNull();
    expect(railIds(out)).toEqual([
      ['flower', ['f3', 'f1']],
      ['food', ['d4']],
    ]);
  });

  it('khu đóng công khai (cờ khu tắt): không có kệ của khu đó', async () => {
    const out = await build({ ...BASE_CFG, [ZONE_FLOWER_ENABLED_KEY]: false }).svc.discover('quà sinh nhật');
    expect(railIds(out)).toEqual([['gift', ['t1']]]);
    const food = await build({ ...BASE_CFG, [ZONE_FOOD_ENABLED_KEY]: false }).svc.discover('bữa tối nhanh');
    expect(food.rails).toEqual([]);
  });

  it('một từ khoá lỗi chỉ làm kệ thiếu món, không ném lỗi ra trang tìm', async () => {
    const out = await build(BASE_CFG, { failTerm: 'thịt' }).svc.discover('bữa tối nhanh');
    expect(railIds(out)).toEqual([['food', ['d2', 'd3']]]);
  });

  it('đệm 30 giây theo từ khoá đã gấp dấu: gõ có dấu và không dấu dùng chung, không truy vấn lại', async () => {
    const t = build(BASE_CFG);
    const a = await t.svc.discover('bữa tối nhanh');
    const calls = t.queryRaw.mock.calls.length;
    const b = await t.svc.discover('BUA TOI NHANH');
    expect(b).toBe(a);
    expect(t.queryRaw.mock.calls.length).toBe(calls);
  });

  it('không có món nào khớp: rails rỗng, không dựng thẻ', async () => {
    const t = build(BASE_CFG);
    const out = await t.svc.discover('xyzxyz');
    expect(out.rails).toEqual([]);
    expect(t.toCards).not.toHaveBeenCalled();
  });
});
