import { brandProductsWhere, publicBrandSlug } from './brand-link';

const BRAND = { id: 'b1', name: 'Fuwa3e' };

function db(logs: { targetIds: string[]; payload: unknown }[] = [], own: { id: string; slug: string } | null = { id: 'b1', slug: 'fuwa3e' }) {
  return {
    adminAuditLog: { findMany: jest.fn().mockResolvedValue(logs) },
    brand: { findFirst: jest.fn().mockResolvedValue(own) },
  } as any;
}
const detach = (brandId: string, ...targetIds: string[]) => ({ targetIds, payload: { brandId } });
const textBranch = async (d: any) => ((await brandProductsWhere(d, BRAND)).OR as any[])[1];

describe('brandProductsWhere', () => {
  it('nhánh khớp theo chữ không nhận hàng gian đối tác', async () => {
    expect(await textBranch(db())).toMatchObject({ storefrontId: null });
  });

  it('chỉ loại món đã gỡ khỏi đúng thương hiệu này, không lặp mã', async () => {
    const d = db([detach('b1', 'p1', 'p2'), detach('b1', 'p1'), detach('tubu', 'p3')]);
    expect((await textBranch(d)).id).toEqual({ notIn: ['p1', 'p2'] });
  });

  it('thương hiệu chung "Tubu Tree" chỉ lấy món gắn thẳng', async () => {
    expect(await brandProductsWhere(db(), { id: 't', name: 'Tubu Tree' })).toEqual({ brandId: 't' });
  });
});

describe('publicBrandSlug', () => {
  const product = { id: 'p1', brand: 'Fuwa3e' };
  const common = { name: 'Tubu Tree', slug: 'tubu-tree', isPublished: true };

  it('liên kết đúng thương hiệu: theo liên kết, chưa công khai thì null', async () => {
    expect(await publicBrandSlug(db(), product, { name: 'Fuwa3e', slug: 'fuwa3e', isPublished: true })).toBe('fuwa3e');
    expect(await publicBrandSlug(db(), product, { name: 'Fuwa3e', slug: 'fuwa3e', isPublished: false })).toBeNull();
  });

  it('chưa gắn hoặc còn gắn thương hiệu chung: tra theo chữ', async () => {
    expect(await publicBrandSlug(db(), product, null)).toBe('fuwa3e');
    expect(await publicBrandSlug(db(), product, common)).toBe('fuwa3e');
    expect(await publicBrandSlug(db([], null), product, null)).toBeNull();
  });

  it('hàng gian đối tác, chữ chung hay món đã gỡ: null', async () => {
    expect(await publicBrandSlug(db(), { ...product, storefrontId: 's1' }, null)).toBeNull();
    expect(await publicBrandSlug(db(), { id: 'p1', brand: 'Tubu Tree' }, null)).toBeNull();
    expect(await publicBrandSlug(db([detach('b1', 'p1')]), product, null)).toBeNull();
  });
});
