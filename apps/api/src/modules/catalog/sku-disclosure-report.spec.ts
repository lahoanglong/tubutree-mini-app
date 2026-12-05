import { auditProducts } from '../../../scripts/report-sku-disclosure';
import { PRODUCTS, type SeedProduct } from '../../../prisma/seed';

const p = (over: Partial<SeedProduct>): SeedProduct => ({
  id: 'p1',
  brand: 'Thử',
  slug: 'thu',
  name: 'Sản phẩm thử',
  shortDesc: 'Mô tả ngắn.',
  basePrice: 100000,
  categoryIds: ['cat-skincare'],
  forSegment: [],
  certifications: [],
  variations: [{ sku: 'A', name: 'a', attributes: {}, retailPrice: 100000, stock: 1, weight: 100 }],
  ...over,
});

describe('báo cáo SKU: số công bố / ATTP (TB-39)', () => {
  it('chứng nhận chung (USDA Organic, Vegan) không phải số công bố', () => {
    const [r] = auditProducts([p({ certifications: ['USDA Organic', 'Vegan'] })]);
    expect(r!.hasDisclosure).toBe(false);
  });

  it.each([['Số công bố 123/2024/ĐKSP'], ['Tự công bố sản phẩm'], ['Giấy ATTP'], ['CBMP 45/2025'], ['Vệ sinh an toàn thực phẩm']])(
    'nhận dạng dấu hiệu "%s" trong chứng nhận',
    (cert) => {
      const [r] = auditProducts([p({ certifications: [cert] })]);
      expect(r!.hasDisclosure).toBe(true);
      expect(r!.evidence).toContain(cert);
    },
  );

  it('"chưa công bố" / "không công bố" không tính là có số công bố', () => {
    expect(auditProducts([p({ shortDesc: 'Sản phẩm chưa công bố tại Sở Y tế.' })])[0]!.hasDisclosure).toBe(false);
    expect(auditProducts([p({ certifications: ['không công bố'] })])[0]!.hasDisclosure).toBe(false);
    for (const t of ['chưa có số công bố', 'chưa tự công bố', 'chưa được công bố', 'không có giấy ATTP']) expect(auditProducts([p({ certifications: [t] })])[0]!.hasDisclosure).toBe(false);
  });

  it('nhận dấu hiệu nằm trong mô tả ngắn', () => {
    const [r] = auditProducts([p({ shortDesc: 'Đã tự công bố tại Sở Y tế.' })]);
    expect(r!.hasDisclosure).toBe(true);
  });

  it('nhóm hồ sơ cần theo danh mục; nhiều nhóm khác nhau hoặc danh mục lạ → chưa rõ', () => {
    const need = (ids: string[]) => auditProducts([p({ categoryIds: ids })])[0]!.need;
    expect(need(['cat-skincare'])).toBe('MY_PHAM');
    expect(need(['cat-personal'])).toBe('MY_PHAM');
    expect(need(['cat-coffee'])).toBe('THUC_PHAM');
    expect(need(['cat-food'])).toBe('THUC_PHAM');
    expect(need(['cat-cleaning'])).toBe('HOA_CHAT_GIA_DUNG');
    expect(need(['cat-baby'])).toBe('CHUA_RO');
    expect(need(['cat-skincare', 'cat-food'])).toBe('CHUA_RO');
    expect(need(['cat-la'])).toBe('CHUA_RO');
  });

  it('đếm SKU theo số phân loại', () => {
    const two = p({ variations: [...p({}).variations, ...p({}).variations] });
    expect(auditProducts([two])[0]!.skuCount).toBe(2);
  });

  it('catalog mẫu của seed: mỗi sản phẩm một dòng, mọi dòng đều có nhóm', () => {
    const rows = auditProducts(PRODUCTS);
    expect(rows).toHaveLength(PRODUCTS.length);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(['MY_PHAM', 'THUC_PHAM', 'HOA_CHAT_GIA_DUNG', 'CHUA_RO']).toContain(r.need);
  });
});
