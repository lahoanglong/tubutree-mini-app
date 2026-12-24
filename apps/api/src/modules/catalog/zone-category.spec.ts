import { ZONE_CATEGORY_TREE, zoneCategoryId, zoneGroupOf } from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import { CatalogService } from './catalog.service';
import { CategoryAdminService } from './category-admin.service';
import { CategorySuggestionService } from './category-suggestion.service';
import { CATEGORY_MAX_CHILDREN, CATEGORY_MSG } from './category-tree';
import type { HomeService } from './home.service';
import { assertZoneCategoryPlan, assignedToUndo } from './zone-category-plan';

const GIA_VI = zoneCategoryId('food', 'gia-vi');
const RAU = zoneCategoryId('food', 'rau-cu');

const card = (id: string, over: Record<string, unknown> = {}) => ({
  id, slug: id, brand: 'Chợ Deli', name: id, thumbnail: '/x.jpg', basePrice: 9000, salePrice: null, isFeatured: false, ratingAvg: 0, reviewCount: 0,
  soldExternal: 0, soldApp: 0, createdAt: new Date('2026-12-01T00:00:00Z'), fulfilment: 'TUBU', storefrontId: null, categoryIds: [],
  variations: [{ id: `${id}-v`, sku: `${id}-s`, retailPrice: 9000, salePrice: null, stock: 3 }],
  ...over,
});
const base = { flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) }, $queryRaw: jest.fn().mockResolvedValue([]) };

describe('cây danh mục khu', () => {
  it('hai tầng, mỗi khu tối đa 8 nhóm, id và slug không trùng nhau', () => {
    const rows = Object.values(ZONE_CATEGORY_TREE).flatMap((z) => [z.id, ...z.groups.map((g) => g.id)]);
    expect(new Set(rows).size).toBe(rows.length);
    const slugs = Object.values(ZONE_CATEGORY_TREE).flatMap((z) => [z.slug, ...z.groups.map((g) => g.slug)]);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const z of Object.values(ZONE_CATEGORY_TREE)) expect(z.groups.length).toBeLessThanOrEqual(CATEGORY_MAX_CHILDREN);
  });
  it('zoneGroupOf đọc khoá nhóm; danh mục Tubu, danh mục gốc khu và rỗng thì không có', () => {
    expect(zoneGroupOf(['cat-food', GIA_VI])).toBe('gia-vi');
    expect(zoneGroupOf(['cat-food'])).toBeUndefined();
    expect(zoneGroupOf([ZONE_CATEGORY_TREE.food.id])).toBeUndefined();
    expect(zoneGroupOf([])).toBeUndefined();
    expect(zoneGroupOf(undefined)).toBeUndefined();
  });
});

describe('CatalogService với danh mục khu', () => {
  it('thẻ mang `zoneGroup` khi món đã phân loại; món chưa phân loại không thêm khoá, không lộ categoryIds', async () => {
    const prisma = { ...base, product: { findMany: jest.fn().mockResolvedValue([card('a', { categoryIds: [GIA_VI] }), card('b'), card('c', { categoryIds: ['cat-food'] })]) } } as unknown as PrismaService;
    const out = await new CatalogService(prisma).cardsByIds(['a', 'b', 'c']);
    expect(out[0]).toHaveProperty('zoneGroup', 'gia-vi');
    for (const c of out.slice(1)) expect(c).not.toHaveProperty('zoneGroup');
    for (const c of out) expect(c).not.toHaveProperty('categoryIds');
  });

  it('/categories (cây và phẳng) không có danh mục khu: menu, trang nhóm hàng và sitemap chung không có món khu', async () => {
    const row = (id: string, parentId: string | null = null) => ({ id, parentId, name: id, slug: id, image: null, sortOrder: 0 });
    const prisma = {
      category: { findMany: jest.fn().mockResolvedValue([row('cat-food'), row(ZONE_CATEGORY_TREE.food.id), row(GIA_VI, ZONE_CATEGORY_TREE.food.id), row('admin-tu-tao', ZONE_CATEGORY_TREE.food.id)]) },
      product: { findMany: jest.fn().mockResolvedValue([{ categoryIds: [GIA_VI] }, { categoryIds: ['cat-food'] }]) },
    } as unknown as PrismaService;
    const svc = new CatalogService(prisma);
    expect((await svc.categories()).map((c) => [c.id, c.productCount])).toEqual([['cat-food', 1]]);
    expect((await svc.categoriesFlat()).map((c) => c.id)).toEqual(['cat-food']);
  });

  it('vệt nhóm hàng của trang món: danh mục khu không có trang riêng nên không ra link, kể cả khi cờ khu tắt; danh mục Tubu giữ nguyên', async () => {
    const rows = [{ id: 'cat-food', parentId: null, slug: 'thuc-pham-tubu', name: 'Thực phẩm' }, { id: ZONE_CATEGORY_TREE.food.id, parentId: null, slug: 'khu-thuc-pham', name: 'Khu Thực phẩm' }, { id: GIA_VI, parentId: ZONE_CATEGORY_TREE.food.id, slug: 'khu-thuc-pham-gia-vi', name: 'Gia vị & dầu ăn' }];
    const svc = new CatalogService({ category: { findMany: jest.fn().mockResolvedValue(rows) } } as unknown as PrismaService);
    const trail = (ids: string[]) => (svc as unknown as { categoryTrailOf(ids: string[], sf?: string): Promise<{ id: string }[]> }).categoryTrailOf(ids, undefined);
    expect(await trail([GIA_VI])).toEqual([]);
    expect((await trail(['cat-food'])).map((c) => c.id)).toEqual(['cat-food']);
  });

  it('related: món đã phân loại thì cùng nhóm lên trước, rồi mới theo đã bán', async () => {
    const siblings = [
      { id: 'rau-ban-chay', soldApp: 90, soldExternal: 0, categoryIds: [RAU] },
      { id: 'mam-1', soldApp: 1, soldExternal: 0, categoryIds: [GIA_VI] },
      { id: 'mam-2', soldApp: 5, soldExternal: 0, categoryIds: [GIA_VI] },
      { id: 'la', soldApp: 50, soldExternal: 0, categoryIds: [] },
    ];
    const findMany = jest.fn().mockResolvedValueOnce(siblings).mockImplementationOnce(async (a: { where: { AND: [unknown, { id: { in: string[] } }] } }) => a.where.AND[1].id.in.map((id) => card(id)));
    const prisma = { ...base, product: { findUnique: jest.fn().mockResolvedValue({ id: 'self', brand: 'Chợ Deli', categoryIds: [GIA_VI] }), findMany } } as unknown as PrismaService;
    expect((await new CatalogService(prisma).related('self')).map((c) => c.id)).toEqual(['mam-2', 'mam-1', 'rau-ban-chay', 'la']);
  });
});

describe('màn quản trị danh mục', () => {
  const admin = (roots: string[]) => {
    const rows = roots.map((id, i) => ({ id, name: id, slug: id, parentId: null, sortOrder: i }));
    const create = jest.fn(async ({ data }: { data: object }) => { const r = { id: 'moi', sortOrder: 99, ...data }; rows.push(r as never); return r; });
    const tx = { $executeRaw: jest.fn(), category: { findMany: jest.fn(async () => rows), create }, product: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) } };
    const prisma = { ...tx, $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)) };
    return { svc: new CategoryAdminService(prisma as never, { invalidateCategoryCache: jest.fn() } as never, { invalidateStatic: jest.fn() } as never), create };
  };
  const ZONES = Object.values(ZONE_CATEGORY_TREE).map((z) => z.id);
  const tubu = (n: number) => Array.from({ length: n }, (_, i) => `r${i}`);

  it('hai gốc của khu không chiếm chỗ trong trần 8 gốc của Tubu', async () => {
    const a = admin([...tubu(7), ...ZONES]);
    expect((await a.svc.list()).limits.maxRoots).toBe(10);
    await a.svc.create('x', { name: 'Mới' });
    expect(a.create).toHaveBeenCalledTimes(1);
    await expect(admin([...tubu(8), ...ZONES]).svc.create('x', { name: 'Mới' })).rejects.toThrow(CATEGORY_MSG.rootsFull());
  });

  it('gợi ý danh mục Tubu không đọc hàng gian đối tác (1.300 món chiếm hết trần 500 dòng, và "Muối", "Đường" bị gợi ý vào nhóm của Tubu)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { category: { findMany: jest.fn().mockResolvedValue([{ id: 'cat-food', name: 'Thực phẩm', parentId: null }, { id: GIA_VI, name: 'Gia vị', parentId: ZONE_CATEGORY_TREE.food.id }]) }, product: { findMany } } as unknown as PrismaService;
    const r = await new CategorySuggestionService(prisma, {} as CatalogService, {} as HomeService).list();
    expect(findMany.mock.calls[0][0].where).toEqual({ categoryIds: { isEmpty: true }, NOT: { fulfilment: 'MERCHANT', storefront: { is: { isPartner: true } } } });
    // Bộ chọn tay ở màn này cũng chỉ có danh mục của Tubu.
    expect(r.categories.map((c) => c.id)).toEqual(['cat-food']);
  });
});

describe('assertZoneCategoryPlan', () => {
  const row = { zone: 'food', slug: 'cdl-a', name: 'Muối', group: 'gia-vi' };
  it('nhận tệp đúng khuôn, bỏ qua các trường chỉ để người đọc', () => {
    expect(assertZoneCategoryPlan({ version: 1, assign: [{ ...row, label: 'Gia vị & dầu ăn', basis: 'x' }], aside: [] })).toEqual([row]);
  });
  it.each([
    ['không phải tệp kế hoạch', {}],
    ['khu lạ', { version: 1, assign: [{ ...row, zone: 'gifts' }] }],
    ['nhóm của khu khác', { version: 1, assign: [{ ...row, group: 'bo-hoa' }] }],
    ['thiếu tên', { version: 1, assign: [{ ...row, name: '' }] }],
    ['món lặp', { version: 1, assign: [row, row] }],
  ])('từ chối: %s', (_n, file) => expect(() => assertZoneCategoryPlan(file)).toThrow());
});

describe('assignedToUndo', () => {
  it('nhận tệp kết quả của --apply, và cả tệp kế hoạch (khi mất kết nối đúng lúc ghi xong nên không có tệp kết quả)', () => {
    expect(assignedToUndo({ assigned: { [GIA_VI]: ['cdl-a'] }, skipped: [] })).toEqual({ [GIA_VI]: ['cdl-a'] });
    expect(assignedToUndo({ version: 1, assign: [{ zone: 'food', slug: 'cdl-a', name: 'Muối', group: 'gia-vi' }, { zone: 'food', slug: 'cdl-b', name: 'Đường', group: 'gia-vi' }] })).toEqual({ [GIA_VI]: ['cdl-a', 'cdl-b'] });
  });
  it.each([
    ['danh mục Tubu: gỡ sẽ xoá danh mục của hàng Tubu', { assigned: { 'cat-food': ['kem-duong'] } }],
    ['id khu không có trong cây', { assigned: { 'cat-zone-food-la': ['cdl-a'] } }],
    ['danh sách không phải slug', { assigned: { [GIA_VI]: [1] } }],
    ['tệp lạ', {}],
  ])('từ chối: %s', (_n, file) => expect(() => assignedToUndo(file)).toThrow());
});
