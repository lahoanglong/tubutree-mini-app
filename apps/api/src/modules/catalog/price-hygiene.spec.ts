import { PRICE_ANOMALY_MAX_VND, isSanePrice, variationPriceAnomalies } from '@tubutree/shared-types';
import { PUBLIC_VARIATION_WHERE, SANE_PRICE_VARIATION_WHERE, priceHygieneCsv, priceHygieneReport, productPriceIssue, unpricedCheckoutLine, type PriceHygieneRow } from './price-hygiene';

describe('variationPriceAnomalies (luật chung API, admin, kiểm tra catalog)', () => {
  it.each([
    ['0đ', { retailPrice: 0, salePrice: null }, ['low_price']],
    ['880đ', { retailPrice: 880, salePrice: null }, ['low_price']],
    ['đúng 1.000đ', { retailPrice: 1_000, salePrice: null }, ['low_price']],
    ['thiếu giá', { retailPrice: null, salePrice: null }, ['low_price']],
    ['15.000đ', { retailPrice: 15_000, salePrice: null }, []],
    ['giảm thật 120.000 → 99.000', { retailPrice: 120_000, salePrice: 99_000 }, []],
    ['giá khuyến mãi 880đ', { retailPrice: 120_000, salePrice: 880 }, ['low_price']],
    ['giá khuyến mãi cao hơn giá gốc', { retailPrice: 100_000, salePrice: 130_000 }, ['invalid_discount']],
    ['giá khuyến mãi bằng giá gốc', { retailPrice: 100_000, salePrice: 100_000 }, ['invalid_discount']],
  ] as const)('%s', (_label, v, expected) => {
    expect(variationPriceAnomalies(v)).toEqual(expected);
  });

  it('ngưỡng là 1.000đ; NaN và vô cực không phải giá', () => {
    expect(PRICE_ANOMALY_MAX_VND).toBe(1_000);
    expect(isSanePrice(1_001)).toBe(true);
    expect(isSanePrice(Number.NaN)).toBe(false);
    expect(isSanePrice(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('PUBLIC_VARIATION_WHERE', () => {
  it('khách chỉ thấy phân loại đang bán có giá gốc và giá đang bán (nếu có) trên 1.000đ', () => {
    expect(SANE_PRICE_VARIATION_WHERE).toEqual({ retailPrice: { gt: 1_000 }, OR: [{ salePrice: null }, { salePrice: { gt: 1_000 } }] });
    expect(PUBLIC_VARIATION_WHERE).toEqual({ isActive: true, ...SANE_PRICE_VARIATION_WHERE });
  });
});

describe('unpricedCheckoutLine', () => {
  it('chặn 0đ, giá thường 880đ và dòng Giờ vàng có giá thường lỗi', () => {
    expect(unpricedCheckoutLine({ unitPrice: 0, listUnitPrice: 89_000, isFlash: false })).toBe(true);
    expect(unpricedCheckoutLine({ unitPrice: 880, listUnitPrice: 880, isFlash: false })).toBe(true);
    expect(unpricedCheckoutLine({ unitPrice: 880, listUnitPrice: 120_000, isFlash: false })).toBe(true);
    expect(unpricedCheckoutLine({ unitPrice: 500, listUnitPrice: 900, isFlash: true })).toBe(true);
  });

  it('cho qua giá thường 15.000đ và Giờ vàng 1.000đ trên giá thường thật', () => {
    expect(unpricedCheckoutLine({ unitPrice: 15_000, listUnitPrice: 15_000, isFlash: false })).toBe(false);
    expect(unpricedCheckoutLine({ unitPrice: 1_000, listUnitPrice: 89_000, isFlash: true })).toBe(false);
  });
});

describe('productPriceIssue (huy hiệu ở danh sách Sản phẩm của admin)', () => {
  it('giá thấp thắng giảm giá sai; sản phẩm sạch là null', () => {
    expect(
      productPriceIssue([
        { retailPrice: 100_000, salePrice: 130_000 },
        { retailPrice: 880, salePrice: null },
      ]),
    ).toBe('low_price');
    expect(productPriceIssue([{ retailPrice: 100_000, salePrice: 100_000 }])).toBe('invalid_discount');
    expect(productPriceIssue([{ retailPrice: 15_000, salePrice: null }])).toBeNull();
    expect(productPriceIssue([])).toBeNull();
  });
});

describe('priceHygieneReport (script kiểm chỉ đọc)', () => {
  const row = (sku: string, retailPrice: number, salePrice: number | null, over: Partial<PriceHygieneRow> = {}): PriceHygieneRow => ({
    sku,
    pancakeId: `pk-${sku}`,
    retailPrice,
    salePrice,
    isActive: true,
    product: { name: `SP ${sku}`, slug: sku.toLowerCase(), isActive: true, approvalStatus: 'APPROVED' },
    ...over,
  });

  it('đếm 0đ, 880đ và giảm giá sai; bỏ qua giá thường 15.000đ; khách thấy xếp trước', () => {
    const r = priceHygieneReport([
      row('OK', 15_000, null),
      row('HIDDEN0', 0, null, { isActive: false }),
      row('DISC', 100_000, 130_000),
      row('LOW880', 880, null),
      row('DRAFT', 500, null, { product: { name: 'SP DRAFT', slug: 'draft', isActive: true, approvalStatus: 'PENDING' } }),
    ]);
    expect(r).toMatchObject({ scanned: 5, flagged: 4, customerFacing: 2, byKind: { low_price: 3, invalid_discount: 1 } });
    expect(r.findings.map((f) => [f.sku, f.customerFacing, f.anomalies])).toEqual([
      ['LOW880', true, ['low_price']],
      ['DISC', true, ['invalid_discount']],
      ['DRAFT', false, ['low_price']],
      ['HIDDEN0', false, ['low_price']],
    ]);
  });
});

describe('SANE_PRICE_VARIATION_WHERE khớp luật variationPriceAnomalies (đường giữ giá lành)', () => {
  // Bộ chọn Prisma chạy trong DB; ở đây đánh giá lại đúng điều kiện trong bộ nhớ để hai luật không lệch nhau.
  const matches = (v: { retailPrice: number; salePrice: number | null }) => {
    const w = SANE_PRICE_VARIATION_WHERE;
    const okRetail = v.retailPrice > w.retailPrice.gt;
    const okSale = w.OR.some((c) => ('salePrice' in c && c.salePrice === null ? v.salePrice === null : v.salePrice !== null && v.salePrice > (c.salePrice as { gt: number }).gt));
    return okRetail && okSale;
  };
  it.each([
    [0, null], [880, null], [1_000, null], [1_001, null], [120_000, 880], [120_000, 1_000], [120_000, 1_001], [120_000, 99_000],
    [100_000, 100_000], [100_000, 130_000],
  ])('giá %s / bán %s: được thấy khi và chỉ khi không dính low_price', (retailPrice, salePrice) => {
    expect(matches({ retailPrice, salePrice })).toBe(!variationPriceAnomalies({ retailPrice, salePrice }).includes('low_price'));
  });
});

describe('priceHygieneCsv (tệp sửa giá gửi Pancake)', () => {
  const finding = (o: Partial<ReturnType<typeof priceHygieneReport>['findings'][number]> = {}) => ({
    sku: 'SKU1', pancakeId: 'pk-1', productName: 'Sữa tắm', productSlug: 'sua-tam', retailPrice: 880, salePrice: null,
    anomalies: ['low_price' as const], customerFacing: true, ...o,
  });
  it('có dòng tiêu đề, cột giá mới để TRỐNG (chủ quyết giá), BOM UTF-8 cho Excel', () => {
    const csv = priceHygieneCsv([finding()]);
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(lines[0]).toBe('pancake_id,sku,san_pham,slug,gia_goc_hien_tai,gia_ban_hien_tai,loi,dang_ban,gia_goc_moi,gia_ban_moi');
    expect(lines[1]).toBe('pk-1,SKU1,Sữa tắm,sua-tam,880,,low_price,co,,');
  });
  it('bọc dấu phẩy/ngoặc kép và vô hiệu ô bắt đầu bằng = + - @', () => {
    const csv = priceHygieneCsv([finding({ productName: 'Nước "xịt", loại 1', sku: '=CMD()', pancakeId: null, customerFacing: false, anomalies: ['low_price', 'invalid_discount'] })]);
    const row = csv.replace(/^\uFEFF/, '').split('\r\n')[1];
    expect(row).toBe(`,'=CMD(),"Nước ""xịt"", loại 1",sua-tam,880,,low_price|invalid_discount,khong,,`);
  });
  it('vô hiệu ô bắt đầu bằng TAB', () => {
    const csv = priceHygieneCsv([finding({ sku: '\t=1+1', pancakeId: null, customerFacing: false, anomalies: ['low_price'] })]);
    expect(csv).toContain("'\t=1+1");
  });
  it('không có lỗi thì chỉ còn dòng tiêu đề', () => {
    expect(priceHygieneCsv([]).replace(/^\uFEFF/, '').split('\r\n')).toHaveLength(1);
  });
});
