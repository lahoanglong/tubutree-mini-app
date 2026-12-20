import { legacyChodeliSuffix, planPartnerSync, validPrice, type ExistingItem, type FeedItem, type PartnerFeed, type PlanOptions } from './partner-sync.plan';

const ID = (n: number) => `cm5prod${String(n).padStart(4, '0')}abcd${String(n).padStart(8, '0')}`;

const item = (n: number, over: Partial<FeedItem> = {}): FeedItem => ({
  key: ID(n),
  sku: `CDL-${ID(n)}`,
  name: `Món ${n}`,
  unit: 'kg',
  price: 50_000,
  inStock: true,
  images: [`https://erp.example.vn/img/${n}.webp`],
  description: `Mô tả ${n}`,
  tags: ['thuc-pham-hcm'],
  slugBase: `cdl-${ID(n).toLowerCase()}`,
  ...over,
});

const row = (n: number, over: Partial<ExistingItem> = {}): ExistingItem => ({
  productId: `p${n}`,
  variationId: `v${n}`,
  sku: `CDL-${ID(n)}`,
  approvalStatus: 'APPROVED',
  productActive: true,
  variationActive: true,
  productUpdatedAt: '2026-12-20T01:00:00.000Z',
  retailPrice: 50_000,
  variationSalePrice: null,
  productSalePrice: null,
  stock: 50,
  mark: { source: 'chodeli', key: ID(n), unit: 'kg' },
  multiVariation: false,
  ...over,
});

const feed = (items: FeedItem[], over: Partial<PartnerFeed> = {}): PartnerFeed => ({ items, complete: true, rejected: [], unreadable: [], ...over });
const opts = (over: Partial<PlanOptions> = {}): PlanOptions => ({ source: 'chodeli', stockLevel: 50, takenSkus: new Set(), ...over });
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('planPartnerSync', () => {
  it('nguồn và Tubu đã khớp: không có việc gì (chạy lại là không ghi gì)', () => {
    const p = planPartnerSync(feed(range(5).map((n) => item(n))), range(5).map((n) => row(n)), opts());
    expect(p.ops).toEqual([]);
    expect(p.create).toEqual([]);
    expect(p.halted).toEqual([]);
  });

  it('đổi giá trong biên: ghi giá mới, nhớ giá cũ để ghi có điều kiện', () => {
    const p = planPartnerSync(feed([item(1, { price: 55_000 }), item(2), item(3), item(4)]), range(4).map((n) => row(n)), opts());
    expect(p.ops).toEqual([expect.objectContaining({ sku: `CDL-${ID(1)}`, price: { from: 50_000, to: 55_000 } })]);
    expect(p.counts.price).toBe(1);
  });

  it('giá lệch quá 5 lần (nghi đổi đơn vị): không ghi giá, báo PRICE_JUMP, món vẫn bán', () => {
    const p = planPartnerSync(feed([item(1, { price: 260_000 }), item(2), item(3), item(4)]), range(4).map((n) => row(n)), opts());
    expect(p.ops.some((o) => o.price)).toBe(false);
    expect(p.reject).toEqual([expect.objectContaining({ sku: `CDL-${ID(1)}`, reason: 'PRICE_JUMP' })]);
    expect(p.ops.some((o) => o.hide)).toBe(false);
  });

  it('ERP đổi đơn vị so với lần trước: không đụng giá/tồn, báo UNIT_CHANGED', () => {
    const p = planPartnerSync(feed([item(1, { unit: '500g', price: 30_000 })]), [row(1, { stock: 0 })], opts());
    expect(p.ops).toEqual([]);
    expect(p.reject[0]).toEqual(expect.objectContaining({ reason: 'UNIT_CHANGED' }));
  });

  it('món cũ chưa ghi đơn vị: lượt đầu ghi nhận đơn vị', () => {
    const p = planPartnerSync(feed([item(1)]), [row(1, { mark: null })], opts());
    expect(p.ops).toEqual([expect.objectContaining({ unit: 'kg' })]);
  });

  it('giá khuyến mãi không còn thấp hơn giá mới thì bỏ (khách không trả cao hơn giá niêm yết)', () => {
    const p = planPartnerSync(feed([item(1, { price: 40_000 })]), [row(1, { variationSalePrice: 45_000 })], opts());
    expect(p.ops[0]).toEqual(expect.objectContaining({ price: { from: 50_000, to: 40_000 }, clearSale: true }));
    const keep = planPartnerSync(feed([item(1, { price: 55_000 })]), [row(1, { variationSalePrice: 45_000 })], opts());
    expect(keep.ops[0]!.clearSale).toBeUndefined();
  });

  it('tồn: còn hàng thì nâng lên mức, hết hàng về 0, tồn cao hơn mức giữ nguyên', () => {
    const p = planPartnerSync(
      feed([item(1), item(2, { inStock: false }), item(3), item(4)]),
      [row(1, { stock: 3 }), row(2, { stock: 7 }), row(3, { stock: 200 }), row(4, { stock: 50 })],
      opts(),
    );
    expect(p.ops.find((o) => o.variationId === 'v1')!.stock).toEqual({ from: 3, to: 50 });
    expect(p.ops.find((o) => o.variationId === 'v2')!.stock).toEqual({ from: 7, to: 0 });
    expect(p.ops.find((o) => o.variationId === 'v3')).toBeUndefined();
    expect(p.counts).toEqual(expect.objectContaining({ stockUp: 1, stockOut: 1 }));
  });

  it('món mới: tạo với tồn theo mức; món mới đang hết hàng thì chưa tạo; thiếu ảnh thì bỏ', () => {
    const p = planPartnerSync(feed([item(1), item(2), item(3, { inStock: false }), item(4, { images: [] })]), [row(1)], opts());
    expect(p.create.map((c) => c.item.key)).toEqual([ID(2)]);
    expect(p.create[0]!.stock).toBe(50);
    expect(p.newOutOfStock).toBe(1);
    expect(p.reject).toEqual([expect.objectContaining({ reason: 'NO_IMAGE' })]);
  });

  it('SKU của feed đang thuộc gian hàng khác: không tạo trùng', () => {
    const p = planPartnerSync(feed([item(2)]), [], opts({ takenSkus: new Set([`CDL-${ID(2)}`]) }));
    expect(p.create).toEqual([]);
    expect(p.reject[0]).toEqual(expect.objectContaining({ reason: 'SKU_TAKEN' }));
  });

  it('món vắng ở nguồn: ẩn kèm dấu; dưới ngưỡng thì ẩn được', () => {
    const p = planPartnerSync(feed(range(9).map((n) => item(n))), range(10).map((n) => row(n)), opts());
    expect(p.ops.filter((o) => o.hide).map((o) => o.sku)).toEqual([`CDL-${ID(10)}`]);
    expect(p.halted).toEqual([]);
  });

  it('ẩn hàng loạt vượt ngưỡng (max 3, 30%): không ẩn món nào; người đã xem đúng số thì được ẩn', () => {
    const rows = range(20).map((n) => row(n));
    const f = feed(range(13).map((n) => item(n)));
    const p = planPartnerSync(f, rows, opts());
    expect(p.halted).toEqual(['TOO_MANY_HIDES']);
    expect(p.hideBlocked).toBe(7);
    expect(p.ops.some((o) => o.hide)).toBe(false);
    expect(planPartnerSync(f, rows, opts({ confirmed: { hide: 7, create: 0 } })).counts.hide).toBe(7);
    // Xem thử thấy 6 mà lúc ghi thành 7: vẫn dừng.
    expect(planPartnerSync(f, rows, opts({ confirmed: { hide: 6, create: 0 } })).halted).toEqual(['TOO_MANY_HIDES']);
  });

  it('nguồn trống hoặc đọc không trọn: không ẩn món nào, kể cả khi người xác nhận', () => {
    expect(planPartnerSync(feed([]), [row(1)], opts({ confirmed: { hide: 99, create: 0 } })).halted).toEqual(['EMPTY_FEED']);
    expect(planPartnerSync(feed([item(1)], { complete: false }), [row(1), row(2)], opts({ confirmed: { hide: 99, create: 0 } })).halted).toEqual(['FEED_INCOMPLETE']);
  });

  it('có ở nguồn nhưng dòng hỏng (unreadable): không ẩn, không đụng', () => {
    const p = planPartnerSync(feed([item(1)], { unreadable: [`CDL-${ID(2)}`] }), [row(1), row(2, { retailPrice: 1 })], opts());
    expect(p.ops).toEqual([]);
  });

  it('hiện lại món chính bộ này đã ẩn, khi chưa ai đụng từ lúc ẩn', () => {
    const stamp = '2026-12-19T12:50:00.000Z';
    const hidden = row(1, { productActive: false, variationActive: false, productUpdatedAt: stamp, mark: { source: 'chodeli', key: ID(1), unit: 'kg', hold: 'MISSING', holdStamp: stamp } });
    expect(planPartnerSync(feed([item(1)]), [hidden], opts()).ops[0]).toEqual(expect.objectContaining({ unhide: true }));
  });

  it('món người tắt tay (không dấu, hoặc dấu đã cũ vì sửa sau khi ẩn): giữ tắt, xoá dấu cũ', () => {
    const manual = row(1, { productActive: false });
    const p1 = planPartnerSync(feed([item(1)]), [manual], opts());
    expect(p1.ops).toEqual([]);
    expect(p1.keptOff).toBe(1);
    const touched = row(1, { productActive: false, productUpdatedAt: '2026-12-20T03:00:00.000Z', mark: { unit: 'kg', hold: 'MISSING', holdStamp: '2026-12-19T12:50:00.000Z' } });
    const p2 = planPartnerSync(feed([item(1)]), [touched], opts());
    expect(p2.ops).toEqual([expect.objectContaining({ clearHold: true })]);
    expect(p2.ops[0]!.unhide).toBeUndefined();
  });

  it('món bị từ chối duyệt trên Tubu: không đụng, không ẩn', () => {
    const p = planPartnerSync(feed([item(1, { price: 60_000 })]), [row(1, { approvalStatus: 'REJECTED' }), row(2, { approvalStatus: 'REJECTED' })], opts());
    expect(p.ops).toEqual([]);
    expect(p.reject).toEqual([expect.objectContaining({ reason: 'REJECTED_ON_TUBU' })]);
  });

  it('món nhiều biến thể: không quản (không ẩn, không sửa)', () => {
    const p = planPartnerSync(feed([item(1)]), [row(1), row(2, { multiVariation: true })], opts());
    expect(p.ops).toEqual([]);
    expect(p.reject).toEqual([expect.objectContaining({ sku: `CDL-${ID(2)}`, reason: 'MULTI_VARIATION' })]);
  });

  describe('SKU cũ CDL-<8 ký tự cuối> (script nạp 16/12)', () => {
    const legacy = (n: number, over: Partial<ExistingItem> = {}) => row(n, { sku: `CDL-${ID(n).slice(-8).toUpperCase()}`, mark: null, ...over });

    it('nhận về CDL-<Product.id> đầy đủ và đồng bộ giá/tồn luôn', () => {
      const p = planPartnerSync(feed([item(1, { price: 52_000 })]), [legacy(1, { stock: 10 })], opts());
      expect(p.ops).toEqual([expect.objectContaining({ newSku: `CDL-${ID(1)}`, price: { from: 50_000, to: 52_000 }, stock: { from: 10, to: 50 }, unit: 'kg' })]);
      expect(p.create).toEqual([]);
      expect(p.counts.adopt).toBe(1);
    });

    it('hai dòng feed cùng 8 ký tự cuối: không đoán, không ẩn', () => {
      const twin = item(2, { key: `zz${ID(1).slice(-8)}`, sku: `CDL-zz${ID(1).slice(-8)}` });
      const p = planPartnerSync(feed([item(1), twin]), [legacy(1)], opts());
      expect(p.ops).toEqual([]);
      expect(p.reject).toEqual([expect.objectContaining({ reason: 'LEGACY_AMBIGUOUS' })]);
      // Không tạo món mới trùng với món cũ chưa nhận về được.
      expect(p.create).toEqual([]);
    });

    it('SKU đích đã có người giữ: không nhận về', () => {
      const p = planPartnerSync(feed([item(1)]), [legacy(1)], opts({ takenSkus: new Set([`CDL-${ID(1)}`]) }));
      expect(p.ops.some((o) => o.newSku)).toBe(false);
      expect(p.reject.map((r) => r.reason)).toContain('LEGACY_AMBIGUOUS');
    });

    it('nguồn LVEB không nhận SKU kiểu Chợ Deli', () => {
      expect(planPartnerSync(feed([item(1)]), [legacy(1)], opts({ source: 'lveb' })).ops.some((o) => o.newSku)).toBe(false);
    });

    it('legacyChodeliSuffix chỉ nhận đúng khuôn 8 ký tự in hoa', () => {
      expect(legacyChodeliSuffix('CDL-ABCD1234')).toBe('ABCD1234');
      expect(legacyChodeliSuffix('CDL-abcd1234')).toBeNull();
      expect(legacyChodeliSuffix('CDL-MH-ABCD1234')).toBeNull();
      expect(legacyChodeliSuffix(`CDL-${ID(1)}`)).toBeNull();
    });
  });

  it('tạo hàng loạt vượt ngưỡng (max 20, 50% món đang quản): dừng phần tạo', () => {
    const rows = range(10).map((n) => row(n));
    const f = feed(range(40).map((n) => item(n)));
    const p = planPartnerSync(f, rows, opts());
    expect(p.halted).toContain('TOO_MANY_CREATES');
    expect(p.create).toEqual([]);
    expect(p.createBlocked).toBe(30);
    expect(planPartnerSync(f, rows, opts({ confirmed: { hide: 0, create: 30 } })).create).toHaveLength(30);
    // Gian hàng trống (lần nạp đầu): không có mốc so sánh, cho tạo.
    expect(planPartnerSync(f, [], opts()).create).toHaveLength(40);
  });

  it('validPrice: chỉ số nguyên đồng trong khoảng bán được', () => {
    expect(validPrice(50_000)).toBe(50_000);
    for (const bad of [1000, 12_499.5, -1, 0, '50000', null, 100_000_001, Number.NaN]) expect(validPrice(bad)).toBeNull();
  });
});
