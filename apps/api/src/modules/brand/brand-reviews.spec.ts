import { NotFoundException } from '@nestjs/common';
import { BRAND_REVIEWS_SHOWN, getBrandReviews } from './brand-reviews';

const rv = (id: string, rating: number, comment: string | null, over: Record<string, unknown> = {}) => ({
  id, rating, comment, imageVersions: [] as string[], source: 'APP', externalAuthorName: null,
  createdAt: new Date(`2026-12-0${(Number(id.slice(1)) % 9) + 1}T00:00:00Z`), user: { fullName: 'Nguyễn Văn An' }, product: { name: 'Nước rửa chén', slug: 'nuoc-rua-chen' }, ...over,
});

function make(opts: { brand?: unknown; products?: { id: string }[]; groups?: { rating: number; _count: { _all: number } }[]; rows?: unknown[] } = {}) {
  const brand = 'brand' in opts ? opts.brand : { id: 'b1', name: 'Fuwa3e' };
  const prisma = {
    brand: { findFirst: jest.fn().mockResolvedValue(brand) },
    product: { findMany: jest.fn().mockResolvedValue(opts.products ?? [{ id: 'p1' }, { id: 'p2' }]) },
    review: { groupBy: jest.fn().mockResolvedValue(opts.groups ?? []), findMany: jest.fn().mockResolvedValue(opts.rows ?? []) },
  };
  return prisma;
}

describe('getBrandReviews (tubu-w141)', () => {
  it('nhãn chưa đăng / không có: 404 như trang nhãn', async () => {
    await expect(getBrandReviews(make({ brand: null }) as never, 'x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('chỉ đọc đánh giá ĐANG HIỆN của sản phẩm công khai của nhãn; thống kê gộp mọi số sao (không chọn đánh giá tốt)', async () => {
    const prisma = make({ groups: [{ rating: 5, _count: { _all: 6 } }, { rating: 4, _count: { _all: 2 } }, { rating: 1, _count: { _all: 2 } }], rows: [] });
    const out = await getBrandReviews(prisma as never, 'fuwa3e');
    expect(out).toMatchObject({ count: 10, average: 4, distribution: { 5: 6, 4: 2, 3: 0, 2: 0, 1: 2 } });
    expect(prisma.review.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: { productId: { in: ['p1', 'p2'] }, isVisible: true } }));
    const listWhere = prisma.review.findMany.mock.calls[0]![0].where;
    expect(listWhere).toMatchObject({ isVisible: true, comment: { not: null } });
    expect(listWhere).not.toHaveProperty('rating');
  });

  it('mới nhất trước, bỏ nhận xét chỉ khoảng trắng, tối đa BRAND_REVIEWS_SHOWN; tên người viết rút gọn; có tên sản phẩm để dẫn tới', async () => {
    const rows = [rv('r1', 5, 'Dùng rất ổn'), rv('r2', 1, '   '), ...Array.from({ length: 8 }, (_, i) => rv(`r${i + 3}`, 3, `Nhận xét ${i}`))];
    const out = await getBrandReviews(make({ groups: [{ rating: 3, _count: { _all: 9 } }], rows }) as never, 'fuwa3e');
    expect(out.items).toHaveLength(BRAND_REVIEWS_SHOWN);
    expect(out.items.map((i) => i.id)).not.toContain('r2');
    expect(out.items[0]).toMatchObject({ id: 'r1', comment: 'Dùng rất ổn', product: { name: 'Nước rửa chén', slug: 'nuoc-rua-chen' } });
    expect(out.items[0]!.author).not.toContain('Nguyễn Văn An');
    expect(out.items[0]!.author.length).toBeGreaterThan(0);
  });

  it('ảnh đã bị loại (người loại hoặc AI chê) không hiện ở trang nhãn; đường dẫn ảnh còn lại giữ chỉ số gốc; cờ tắt thì không ẩn', async () => {
    const rows = [rv('r1', 5, 'Hàng tốt', { imageVersions: ['k0', 'k1', 'k2'] })];
    const prisma = { ...make({ groups: [{ rating: 5, _count: { _all: 1 } }], rows }), reviewImageAssessment: { findMany: jest.fn().mockResolvedValue([{ reviewId: 'r1', imageKey: 'k0' }]) } };
    const on = { get: jest.fn(async (k: string, fb?: unknown) => (k === 'reviews.ai_image_suggest_enabled' ? true : fb)) };
    const shown = await getBrandReviews(prisma as never, 'fuwa3e', on as never);
    const all = await getBrandReviews(prisma as never, 'fuwa3e');
    expect(all.items[0]!.images).toHaveLength(3);
    expect(shown.items[0]!.images).toEqual(all.items[0]!.images.slice(1));
  });

  it('không có sản phẩm công khai hoặc chưa có đánh giá: số 0, danh sách rỗng, không bịa', async () => {
    const none = await getBrandReviews(make({ products: [] }) as never, 'fuwa3e');
    expect(none).toEqual({ average: 0, count: 0, distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }, items: [] });
    const noReviews = make({ groups: [], rows: [] });
    expect(await getBrandReviews(noReviews as never, 'fuwa3e')).toMatchObject({ count: 0, average: 0, items: [] });
  });

  it('đánh giá nhập từ sàn dùng tên sàn đã che; ảnh chỉ là đường dẫn (không base64), tối đa 3', async () => {
    const rows = [rv('r1', 5, 'Hàng tốt', { source: 'SHOPEE', externalAuthorName: 'n***a', user: null, imageVersions: ['https://x/1.jpg', 'https://x/2.jpg', 'https://x/3.jpg', 'https://x/4.jpg'] })];
    const out = await getBrandReviews(make({ groups: [{ rating: 5, _count: { _all: 1 } }], rows }) as never, 'fuwa3e');
    expect(out.items[0]!.author).toBe('n***a');
    expect(out.items[0]!.images).toHaveLength(3);
    for (const u of out.items[0]!.images) expect(u).not.toMatch(/^data:/);
  });
});
