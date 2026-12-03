import { ServiceUnavailableException } from '@nestjs/common';
import { buildCatalogDiffReport, diffCatalog, seenVariationsOf, type PancakeSeenVariation, type WebVariationForDiff } from './pancake-catalog-diff';
import { catalogDiffCsvChunks } from './pancake-catalog-diff-csv';
import { CATALOG_DIFF_CACHE_MS, CATALOG_DIFF_MAX_PAGES, PancakeCatalogDiffService } from './pancake-catalog-diff.service';

const web = (o: Partial<WebVariationForDiff> = {}): WebVariationForDiff => ({
  id: 'v1', sku: 'S1', name: 'Chai 500ml', pancakeId: 'p1', retailPrice: 100_000, salePrice: null, stock: 10, reservedStock: 0, isActive: true, pancakeHold: null,
  product: { id: 'pr1', name: 'Nước rửa chén', isActive: true }, ...o,
});
const pan = (o: Partial<PancakeSeenVariation> = {}): PancakeSeenVariation => ({
  id: 'p1', productId: 'pr1', productName: 'Nước rửa chén', sku: 'S1', removed: false, hidden: false, retail: 100_000, sale: undefined, remain: 10, ...o,
});
const flagsOf = (p: PancakeSeenVariation[], w: WebVariationForDiff[], d = 2) => diffCatalog(p, w, d).map((r) => `${r.sku}:${r.flags.join(',')}`);

describe('diffCatalog', () => {
  it('khớp hết: không dòng nào', () => {
    expect(diffCatalog([pan()], [web()])).toEqual([]);
  });
  it('lệch giá lẻ và lệch giá khuyến mãi', () => {
    expect(flagsOf([pan({ retail: 120_000 })], [web()])).toEqual(['S1:PRICE_DIFF']);
    expect(flagsOf([pan({ sale: 80_000 })], [web()])).toEqual(['S1:PRICE_DIFF']);
    expect(flagsOf([pan({ sale: 80_000 })], [web({ salePrice: 80_000 })])).toEqual([]);
    expect(flagsOf([pan({ sale: null })], [web({ salePrice: 80_000 })])).toEqual(['S1:PRICE_DIFF']);
  });
  it('Pancake không gửi giá KM thì không tính lệch KM; giá KM web ≥ giá lẻ coi như không có', () => {
    expect(flagsOf([pan({ sale: undefined })], [web({ salePrice: 80_000 })])).toEqual([]);
    expect(flagsOf([pan({ sale: null })], [web({ salePrice: 100_000 })])).toEqual([]);
  });
  it('Pancake không có giá dùng được thì không báo lệch giá', () => {
    expect(flagsOf([pan({ retail: null })], [web()])).toEqual([]);
  });
  it('Pancake đã xoá mà web còn bán: nặng nhất; web đã tắt thì im', () => {
    expect(flagsOf([pan({ removed: true })], [web()])).toEqual(['S1:REMOVED_ON_PANCAKE']);
    expect(flagsOf([pan({ removed: true })], [web({ isActive: false })])).toEqual([]);
  });
  it('web còn bán mà Pancake không có mã: MISSING_ON_PANCAKE; sản phẩm đang ẩn thì không báo', () => {
    expect(flagsOf([], [web()])).toEqual(['S1:MISSING_ON_PANCAKE']);
    expect(flagsOf([], [web({ product: { id: 'pr1', name: 'x', isActive: false } })])).toEqual([]);
  });
  it('Pancake còn bán nhưng web tắt: OFF_ON_WEB kèm lý do tắt; không so giá/tồn khi web không bán', () => {
    const rows = diffCatalog([pan({ retail: 1_000_000, remain: 99 })], [web({ isActive: false, pancakeHold: 'NO_PRICE' })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ flags: ['OFF_ON_WEB'], webHold: 'NO_PRICE', drift: null });
  });
  it('món có trên Pancake chưa có trên web; món đã xoá hoặc không giá thì bỏ qua', () => {
    expect(flagsOf([pan({ id: 'p9', sku: 'N9' })], [])).toEqual(['N9:MISSING_ON_WEB']);
    expect(flagsOf([pan({ id: 'p9', removed: true }), pan({ id: 'p8', retail: null })], [])).toEqual([]);
  });
  it('tồn: tính theo Pancake trừ phần giữ chỗ, chỉ báo khi lệch quá ngưỡng', () => {
    expect(flagsOf([pan({ remain: 20 })], [web({ stock: 10 })])).toEqual(['S1:STOCK_DIFF']);
    expect(flagsOf([pan({ remain: 12 })], [web({ stock: 10 })])).toEqual([]);
    expect(flagsOf([pan({ remain: 15 })], [web({ stock: 10, reservedStock: 5 })])).toEqual([]);
    const r = diffCatalog([pan({ remain: 20 })], [web({ stock: 10 })])[0]!;
    expect(r).toMatchObject({ expectedStock: 20, drift: -10 });
  });
  it('tồn: đơn đã đẩy Pancake mà web chưa đồng bộ (Pancake giảm bằng phần giữ chỗ) không phải lệch', () => {
    expect(flagsOf([pan({ remain: 10 })], [web({ stock: 10, reservedStock: 3, pancakeStock: 13 })])).toEqual([]);
    expect(flagsOf([pan({ remain: 10 })], [web({ stock: 10, reservedStock: 3, pancakeStock: null })])).toEqual(['S1:STOCK_DIFF']);
  });
  it('cặp giá gạch ngang đồng bộ cố ý giữ (Pancake không gửi giá KM) không phải lệch giá', () => {
    expect(flagsOf([pan({ retail: 120_000, sale: undefined })], [web({ retailPrice: 150_000, salePrice: 120_000 })])).toEqual([]);
    expect(flagsOf([pan({ retail: 120_000, sale: null })], [web({ retailPrice: 150_000, salePrice: 120_000 })])).toEqual(['S1:PRICE_DIFF']);
  });
  it('web tắt vì đồng bộ giữ thiếu giá (Pancake không có giá dùng được): không báo "Pancake còn bán"', () => {
    expect(flagsOf([pan({ retail: null })], [web({ isActive: false, pancakeHold: 'NO_PRICE' })])).toEqual([]);
  });
  it('ẩn StoreCake: chỉ ghi chú nhẹ nhất, đi kèm cờ khác thì cờ nặng đứng trước', () => {
    expect(flagsOf([pan({ hidden: true })], [web()])).toEqual(['S1:HIDDEN_ON_PANCAKE']);
    expect(flagsOf([pan({ hidden: true, retail: 5_000 })], [web()])).toEqual(['S1:PRICE_DIFF,HIDDEN_ON_PANCAKE']);
  });
  it('sắp nặng trước rồi theo SKU; biến thể web chưa gắn Pancake bị bỏ qua', () => {
    const rows = diffCatalog(
      [pan({ id: 'a', removed: true }), pan({ id: 'b', retail: 1 + 5_000 })],
      [web({ id: 'w1', sku: 'B', pancakeId: 'b' }), web({ id: 'w2', sku: 'A', pancakeId: 'a' }), web({ id: 'w3', sku: 'C', pancakeId: null })],
    );
    expect(rows.map((r) => r.sku)).toEqual(['A', 'B']);
  });
});

describe('seenVariationsOf', () => {
  it('đọc cờ xoá/ẩn, giá và tồn theo luật của đồng bộ; phần tử hỏng bị bỏ', () => {
    const seen = seenVariationsOf([
      null,
      'x',
      { id: 'P1', name: 'SP', is_removed: false, variations: [{ id: 'V1', sku: 'K1', retail_price: 100_000, sale_price: 900, remain_quantity: 7, is_hidden: true }, { id: 'V2', retail_price: 100_000, sale_price: 120_000 }, { retail_price: 5 }] },
      { id: 'P2', name: 'Đã xoá', is_removed: true, variations: [{ id: 'V3', retail_price: 100_000 }] },
    ]);
    expect(seen.map((s) => s.id)).toEqual(['V1', 'V2', 'V3']);
    expect(seen[0]).toMatchObject({ retail: 100_000, sale: null, remain: 7, hidden: true, removed: false });
    expect(seen[1]!.sale).toBeNull();
    expect(seen[2]).toMatchObject({ removed: true, sale: undefined, remain: null });
  });
});

describe('buildCatalogDiffReport', () => {
  it('đếm theo cờ trên mọi dòng, lọc theo flag chỉ ảnh hưởng dòng hiện, cắt ở trần', () => {
    const rows = diffCatalog([pan({ retail: 1 + 5_000 }), pan({ id: 'p2', remain: 50 })], [web(), web({ id: 'v2', sku: 'S2', pancakeId: 'p2' })]);
    const meta = { pancakeVariations: 2, webLinked: 2, minDrift: 2, now: new Date('2026-12-04T00:00:00Z') };
    const all = buildCatalogDiffReport(rows, meta);
    expect(all.counts).toMatchObject({ withIssues: 2, PRICE_DIFF: 1, STOCK_DIFF: 1, REMOVED_ON_PANCAKE: 0 });
    const only = buildCatalogDiffReport(rows, { ...meta, flag: 'STOCK_DIFF' });
    expect(only.rows.map((r) => r.sku)).toEqual(['S2']);
    expect(only.counts.withIssues).toBe(2);
  });
});

describe('catalogDiffCsvChunks', () => {
  it('có tiêu đề, giữ số 0 đầu của SKU, chặn công thức ở tên', async () => {
    const rows = diffCatalog([pan({ productName: '=HYPERLINK("x")', retail: 1 + 5_000 })], [web({ sku: '00123', product: { id: 'pr1', name: '=HYPERLINK("x")', isActive: true } })]);
    let out = '';
    for await (const c of catalogDiffCsvChunks(rows)) out += c;
    expect(out).toContain('Cách xử lý');
    expect(out).toContain('Lệch giá');
    expect(out).not.toMatch(/(^|,)=HYPERLINK/m);
  });
});

describe('PancakeCatalogDiffService', () => {
  const page = (n: number, ids: string[], extra: Record<string, unknown> = {}) => ({ data: ids.map((id) => ({ id: `P${id}`, name: id, variations: [{ id, sku: id, retail_price: 100_000, remain_quantity: 5 }] })), total_pages: n, ...extra });
  const mk = (fetchProducts: jest.Mock, webRows: unknown[] = []) => {
    const prisma = { variation: { findMany: jest.fn().mockResolvedValue(webRows) } };
    return { svc: new PancakeCatalogDiffService(prisma as never, { fetchProducts } as never), prisma };
  };

  it('đọc hết các trang, chỉ gọi đọc (fetchProducts), so với web', async () => {
    const fetchProducts = jest.fn().mockResolvedValueOnce(page(2, ['a'])).mockResolvedValueOnce(page(2, ['b']));
    const { svc, prisma } = mk(fetchProducts);
    const r = await svc.report(2);
    expect(fetchProducts).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ pancakeVariations: 2, webLinked: 0, counts: { MISSING_ON_WEB: 2 } });
    expect(prisma.variation.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { pancakeId: { not: null }, product: { fulfilment: 'TUBU' } } }));
  });
  it('giữ kết quả 5 phút, dùng chung một lần đọc khi bấm cùng lúc; hết hạn thì đọc lại', async () => {
    const fetchProducts = jest.fn().mockResolvedValue(page(1, ['a']));
    const { svc } = mk(fetchProducts);
    const t = new Date('2026-12-04T00:00:00Z');
    await Promise.all([svc.report(2, undefined, t), svc.report(2, undefined, t)]);
    expect(fetchProducts).toHaveBeenCalledTimes(1);
    await svc.report(2, undefined, new Date(t.getTime() + 1000));
    expect(fetchProducts).toHaveBeenCalledTimes(1);
    await svc.report(2, undefined, new Date(t.getTime() + CATALOG_DIFF_CACHE_MS + 1000));
    expect(fetchProducts).toHaveBeenCalledTimes(2);
  });
  it('đọc dở thì báo lỗi, không trả báo cáo thiếu: lỗi trang, ít hơn total_entries, chạm trần trang', async () => {
    const boom = mk(jest.fn().mockResolvedValueOnce(page(2, ['a'])).mockRejectedValueOnce(new Error('429')));
    await expect(boom.svc.report(2)).rejects.toThrow('429');
    const short = mk(jest.fn().mockResolvedValueOnce(page(1, ['a'], { total_entries: 5 })));
    await expect(short.svc.report(2)).rejects.toBeInstanceOf(ServiceUnavailableException);
    const endless = mk(jest.fn().mockImplementation(async () => ({ data: [{ id: 'P', name: 'x', variations: [] }] })));
    await expect(endless.svc.report(2)).rejects.toThrow(`quá ${CATALOG_DIFF_MAX_PAGES} trang`);
  });
  it('đọc dở: báo thiếu trang so với total_pages; trang bị đọc trùng không đủ số sản phẩm thì báo lỗi; danh mục rỗng thì báo lỗi', async () => {
    const pages = mk(jest.fn().mockResolvedValueOnce(page(3, ['a'])).mockResolvedValueOnce({ data: [] }));
    await expect(pages.svc.report(2)).rejects.toThrow('3 trang nhưng chỉ đọc được 1');
    const dup = mk(jest.fn().mockResolvedValueOnce(page(2, ['a'], { total_entries: 2 })).mockResolvedValueOnce(page(2, ['a'], { total_entries: 2 })));
    await expect(dup.svc.report(2)).rejects.toThrow('2 sản phẩm nhưng chỉ đọc được 1');
    const empty = mk(jest.fn().mockResolvedValue({ data: [], total_entries: 0 }));
    await expect(empty.svc.report(2)).rejects.toThrow('danh mục rỗng');
  });
  it('quá nửa món web đang bán "không thấy trên Pancake": nghi đọc thiếu, không trả báo cáo', async () => {
    const webRows = ['1', '2', '3'].map((n) => web({ id: n, sku: n, pancakeId: `m${n}` }));
    const { svc } = mk(jest.fn().mockResolvedValue(page(1, ['x'])), webRows);
    await expect(svc.report(2)).rejects.toThrow('nghi đọc thiếu');
  });
  it('báo cáo ghi giờ đọc Pancake thật (không phải giờ bấm); "đọc lại" bỏ qua đệm nhưng không quá 1 lần/30 giây', async () => {
    const f = jest.fn().mockResolvedValue({ data: [] });
    const f2 = jest.fn().mockResolvedValue(page(1, ['a']));
    const { svc } = mk(f2);
    const t = new Date('2026-12-04T00:00:00Z');
    const first = await svc.report(2, undefined, t);
    expect(first.generatedAt).toBe(t.toISOString());
    const later = await svc.report(2, undefined, new Date(t.getTime() + 60_000));
    expect(later.generatedAt).toBe(t.toISOString());
    expect(f2).toHaveBeenCalledTimes(1);
    await svc.report(2, undefined, new Date(t.getTime() + 10_000), true);
    expect(f2).toHaveBeenCalledTimes(1);
    const fresh = await svc.report(2, undefined, new Date(t.getTime() + 60_000), true);
    expect(f2).toHaveBeenCalledTimes(2);
    expect(fresh.generatedAt).toBe(new Date(t.getTime() + 60_000).toISOString());
    void f;
  });
  it('lần lỗi không làm hỏng lần sau (không giữ kết quả lỗi)', async () => {
    const f = jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(page(1, ['a']));
    const { svc } = mk(f);
    await expect(svc.report(2)).rejects.toThrow('x');
    await expect(svc.report(2)).resolves.toBeDefined();
  });
});
