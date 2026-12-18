import { toPublicProductDetail, withoutStoryRightsNotes } from './catalog-public';
import { CatalogController } from './catalog.controller';
import type { CatalogService } from './catalog.service';

/** R2-BUYERMINI-11 / R2-BUYERWEB-12: GET /products/:slug là @Public — chỉ trả các trường khách cần. */
describe('GET /products/:slug — chỉ trả trường công khai', () => {
  const row = {
    id: 'p1',
    slug: 'xa-phong',
    name: 'Xà phòng',
    brand: 'Shop A',
    brandId: 'brand-1',
    brandSlug: 'shop-a',
    shortDesc: null,
    description: 'Mô tả',
    images: ['a.jpg'],
    thumbnail: 'a.jpg',
    basePrice: 90_000,
    salePrice: null,
    certifications: [],
    ingredients: null,
    ratingAvg: 4.5,
    reviewCount: 2,
    metaTitle: null,
    metaDesc: null,
    fulfilment: 'MERCHANT',
    fulfiller: { kind: 'MERCHANT', name: 'Shop A', shippingFee: 30_000, freeShipFrom: null },
    partnerOwned: true,
    sold: 3,
    variations: [{ id: 'v1' }],
    reviews: [],
    approvalStatus: 'APPROVED',
    rejectReason: 'cũ',
    pancakeHold: null,
    pancakeLinkCode: 'PK-SECRET',
    nameSearch: 'xa phong',
    affiliateBlocked: false,
    soldApp: 1,
    soldExternal: 2,
    storefrontId: 'sf-1',
    categoryIds: ['c1'],
    forSegment: ['eco'],
    isActive: true,
  };

  it('bỏ mọi cột nội bộ (Pancake, duyệt, số bán tách nguồn, gian hàng), giữ đủ trường trang chi tiết dùng', async () => {
    const catalog = { getBySlug: jest.fn().mockResolvedValue(row) } as unknown as CatalogService;
    const res = (await new CatalogController(catalog).detail('xa-phong')) as Record<string, unknown>;
    for (const k of [
      'approvalStatus',
      'rejectReason',
      'pancakeHold',
      'pancakeLinkCode',
      'nameSearch',
      'affiliateBlocked',
      'soldApp',
      'soldExternal',
      'storefrontId',
      'brandId',
      'categoryIds',
      'forSegment',
      'isActive',
    ]) {
      expect(res).not.toHaveProperty(k);
    }
    expect(JSON.stringify(res)).not.toContain('PK-SECRET');
    expect(res).toMatchObject({
      id: 'p1',
      slug: 'xa-phong',
      name: 'Xà phòng',
      brand: 'Shop A',
      brandSlug: 'shop-a',
      basePrice: 90_000,
      ratingAvg: 4.5,
      reviewCount: 2,
      fulfilment: 'MERCHANT',
      fulfiller: row.fulfiller,
      partnerOwned: true,
      sold: 3,
      variations: [{ id: 'v1' }],
      reviews: [],
    });
  });
});

describe('GET /products/:slug — storyConfig', () => {
  const story = { version: 1, enabled: true, scenes: [] };
  const base = { id: 'p1', slug: 's', name: 'n', brand: 'b', description: 'd', images: [], basePrice: 1, variations: [], reviews: [] };

  it('trả storyConfig của sản phẩm cho trang chi tiết', async () => {
    const catalog = { getBySlug: jest.fn().mockResolvedValue({ ...base, storyConfig: story }) } as unknown as CatalogService;
    const res = (await new CatalogController(catalog).detail('s')) as Record<string, unknown>;
    expect(res.storyConfig).toEqual(story);
  });

  it('thẻ danh sách không mang storyConfig', async () => {
    const { CARD_SELECT } = await import('./card-select');
    expect(CARD_SELECT).not.toHaveProperty('storyConfig');
  });
});

describe('GET /products/:slug — ecoFacts', () => {
  const base = { id: 'p1', slug: 's', name: 'n', brand: 'b', description: 'd', images: [], basePrice: 1, variations: [], reviews: [] };

  it('giữ ecoFacts khi service trả (cờ nhãn xanh bật), không có khoá khi service không trả (cờ tắt)', async () => {
    const facts = [{ kind: 'REFILL_PACK', variationId: null, valueGrams: null, baselineText: null, label: null, co2Grams: null, sourceUrl: 'https://pannature.org/a' }];
    const on = (await new CatalogController({ getBySlug: jest.fn().mockResolvedValue({ ...base, ecoFacts: facts }) } as unknown as CatalogService).detail('s')) as Record<string, unknown>;
    expect(on.ecoFacts).toEqual(facts);
    const off = (await new CatalogController({ getBySlug: jest.fn().mockResolvedValue(base) } as unknown as CatalogService).detail('s')) as Record<string, unknown>;
    expect(off).not.toHaveProperty('ecoFacts');
  });
});

describe('storyConfig công khai: ghi chú quyền dùng không ra khách', () => {
  const v2 = {
    version: 2,
    enabled: true,
    scenes: [
      { kind: 'process_timeline', steps: [{ title: 'Ép', body: '', source: { kind: 'document', url: 'https://x.vn/a.pdf', rightsNote: 'Hợp đồng số 12' } }] },
      { kind: 'usage_steps', steps: [{ title: 'Lắc', body: '', source: { kind: 'packaging_image', url: 'https://x.vn/b.jpg', rightsNote: 'Nhãn cho phép' } }] },
      { kind: 'brand_origin', show: ['story'] },
    ],
  };

  it('bỏ rightsNote ở mọi bước, giữ phần còn lại', () => {
    const out = withoutStoryRightsNotes(v2);
    expect(JSON.stringify(out)).not.toMatch(/rightsNote|Hợp đồng|Nhãn cho phép/);
    expect(out).toMatchObject({ version: 2, scenes: [{ steps: [{ title: 'Ép', source: { kind: 'document', url: 'https://x.vn/a.pdf' } }] }, { kind: 'usage_steps' }, { kind: 'brand_origin', show: ['story'] }] });
  });

  it('không sửa đối tượng gốc', () => {
    withoutStoryRightsNotes(v2);
    expect(JSON.stringify(v2)).toContain('Hợp đồng số 12');
  });

  it('v1, null và giá trị lạ đi qua nguyên vẹn (cùng tham chiếu)', () => {
    const v1 = { version: 1, enabled: true, scenes: [{ kind: 'variant_arc', items: [] }] };
    expect(withoutStoryRightsNotes(v1)).toBe(v1);
    expect(withoutStoryRightsNotes(null)).toBeNull();
    expect(withoutStoryRightsNotes('x')).toBe('x');
  });

  it('toPublicProductDetail áp bộ lọc; sản phẩm không có storyConfig không thêm khoá', () => {
    expect(JSON.stringify(toPublicProductDetail({ id: 'p', storyConfig: v2 }))).not.toContain('rightsNote');
    expect('storyConfig' in toPublicProductDetail({ id: 'p' })).toBe(false);
    const v1 = { version: 1, enabled: true, scenes: [] };
    expect(toPublicProductDetail({ id: 'p', storyConfig: v1 }).storyConfig).toBe(v1);
  });
});

describe('toPublicProductDetail: thông số nhanh (quickSpecs)', () => {
  it('trả khuôn sạch, bỏ dấu vết nhập liệu `source`, giữ cờ Hình minh hoạ', () => {
    const quickSpecs = {
      v: 1,
      kind: 'flower',
      mainFlowers: ['Hồng Ecuador', ' '],
      tones: ['Hồng pastel'],
      source: { channel: 'facebook', url: 'https://www.facebook.com/x/posts/1' },
      internal: 'x',
    };
    const out = toPublicProductDetail({ id: 'p', quickSpecs, imageIllustrative: true });
    expect(out.quickSpecs).toEqual({
      v: 1,
      kind: 'flower',
      mainFlowers: ['Hồng Ecuador'],
      tones: ['Hồng pastel'],
    });
    expect(JSON.stringify(out)).not.toContain('facebook.com');
    expect(out.imageIllustrative).toBe(true);
  });

  it('Json hỏng hay sai phiên bản ra null, không làm hỏng trang', () => {
    expect(
      toPublicProductDetail({ id: 'p', quickSpecs: { v: 9, kind: 'food', origin: 'x' } })
        .quickSpecs,
    ).toBeNull();
    expect(toPublicProductDetail({ id: 'p', quickSpecs: 'chuỗi' }).quickSpecs).toBeNull();
    expect(toPublicProductDetail({ id: 'p', quickSpecs: null }).quickSpecs).toBeNull();
    expect('quickSpecs' in toPublicProductDetail({ id: 'p' })).toBe(false);
  });
});
