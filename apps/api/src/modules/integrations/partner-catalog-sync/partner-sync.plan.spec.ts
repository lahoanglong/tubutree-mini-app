import { legacyChodeliSuffix, planPartnerSync, unitInName, validPrice, type ExistingItem, type FeedItem, type PartnerFeed, type PlanOptions } from './partner-sync.plan';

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
  productName: `Món ${n} (kg)`,
  variationName: 'Mặc định',
  stateStamp: `state-${n}`,
  hiddenStamp: `hidden-${n}`,
  retailPrice: 50_000,
  variationSalePrice: null,
  productSalePrice: null,
  stock: 50,
  images: [`https://mmpro.vn/media/${n}.webp`],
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

  it('món cũ chưa ghi đơn vị: lượt đầu ghi nhận đơn vị khi tên món (script nạp ghi "Tên (đơn vị)") khớp', () => {
    const p = planPartnerSync(feed([item(1)]), [row(1, { mark: null })], opts());
    expect(p.ops).toEqual([expect.objectContaining({ unit: 'kg' })]);
    const inName = planPartnerSync(feed([item(1, { unit: 'Bó' })]), [row(1, { mark: null, productName: 'Rau muống bó' })], opts());
    expect(inName.ops).toEqual([expect.objectContaining({ unit: 'Bó' })]);
    // Món do bộ đồng bộ thực đơn DAILY tạo: tên sản phẩm không có đơn vị, biến thể tên "1 kg".
    const daily = planPartnerSync(feed([item(1, { price: 52_000 })]), [row(1, { mark: null, productName: 'Cải ngọt', variationName: '1 kg' })], opts());
    expect(daily.ops).toEqual([expect.objectContaining({ unit: 'kg', price: { from: 50_000, to: 52_000 } })]);
  });

  it('món cũ chưa ghi đơn vị mà tên món ghi đơn vị khác nguồn: không đụng giá/tồn, báo UNIT_CHANGED', () => {
    const p = planPartnerSync(feed([item(1, { unit: '100g', price: 35_000 })]), [row(1, { mark: null, productName: 'Cá basa (kg)', stock: 3 })], opts());
    expect(p.ops).toEqual([]);
    expect(p.reject).toEqual([expect.objectContaining({ reason: 'UNIT_CHANGED' })]);
    const unknown = planPartnerSync(feed([item(1, { unit: '100g' })]), [row(1, { mark: null, productName: 'Cá basa' })], opts());
    expect(unknown.ops).toEqual([]);
    expect(unknown.reject).toEqual([expect.objectContaining({ reason: 'UNIT_CHANGED' })]);
  });

  it('giá khuyến mãi không còn thấp hơn giá mới thì bỏ, chỉ đúng chỗ (biến thể hoặc sản phẩm)', () => {
    const p = planPartnerSync(feed([item(1, { price: 40_000 })]), [row(1, { variationSalePrice: 45_000, productSalePrice: 35_000 })], opts());
    expect(p.ops[0]).toEqual(expect.objectContaining({ price: { from: 50_000, to: 40_000 }, clearVariationSale: { from: 45_000 } }));
    expect(p.ops[0]!.clearProductSale).toBeUndefined();
    const keep = planPartnerSync(feed([item(1, { price: 55_000 })]), [row(1, { variationSalePrice: 45_000 })], opts());
    expect(keep.ops[0]!.clearVariationSale).toBeUndefined();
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

  it('món vắng ở nguồn: ẩn kèm dấu vân tay trạng thái sau khi ẩn; dưới ngưỡng thì ẩn được', () => {
    const p = planPartnerSync(feed(range(9).map((n) => item(n))), range(10).map((n) => row(n)), opts());
    expect(p.ops.filter((o) => o.hide)).toEqual([expect.objectContaining({ sku: `CDL-${ID(10)}`, holdStamp: 'hidden-10' })]);
    expect(p.halted).toEqual([]);
  });

  const confirm = (over: { hide?: string[]; create?: string[]; price?: string[] } = {}) => ({ hide: new Set(over.hide ?? []), create: new Set(over.create ?? []), price: new Set(over.price ?? []) });

  it('ẩn hàng loạt vượt ngưỡng (max 3, 30%): không ẩn món nào; chỉ ẩn được khi mọi món nằm trong lượt xem thử đã xác nhận', () => {
    const rows = range(20).map((n) => row(n));
    const f = feed(range(13).map((n) => item(n)));
    const p = planPartnerSync(f, rows, opts());
    expect(p.halted).toEqual(['TOO_MANY_HIDES']);
    expect(p.hideBlocked).toBe(7);
    expect(p.ops.some((o) => o.hide)).toBe(false);
    expect(p.confirmable.hide).toEqual(range(7).map((i) => `CDL-${ID(13 + i)}`));
    expect(planPartnerSync(f, rows, opts({ confirmed: confirm({ hide: p.confirmable.hide }) })).counts.hide).toBe(7);
    // Lúc ghi tập món đổi (một món ngoài lượt đã xem): vẫn dừng, dù số món không tăng.
    const other = feed([...range(12).map((n) => item(n)), item(14)]);
    expect(planPartnerSync(other, rows, opts({ confirmed: confirm({ hide: p.confirmable.hide }) })).halted).toEqual(['TOO_MANY_HIDES']);
  });

  it('nguồn trống hoặc đọc không trọn: không ẩn món nào, kể cả khi người xác nhận', () => {
    const all = confirm({ hide: range(2).map((n) => `CDL-${ID(n)}`) });
    expect(planPartnerSync(feed([]), [row(1)], opts({ confirmed: all })).halted).toEqual(['EMPTY_FEED']);
    expect(planPartnerSync(feed([item(1)], { complete: false }), [row(1), row(2)], opts({ confirmed: all })).halted).toEqual(['FEED_INCOMPLETE']);
  });

  it('có ở nguồn nhưng dòng hỏng (unreadable): không ẩn, không đụng', () => {
    const p = planPartnerSync(feed([item(1)], { unreadable: [`CDL-${ID(2)}`] }), [row(1), row(2, { retailPrice: 1 })], opts());
    expect(p.ops).toEqual([]);
  });

  const ownHidden = (n: number, over: Partial<ExistingItem> = {}) =>
    row(n, { productActive: false, variationActive: false, stateStamp: `held-${n}`, mark: { source: 'chodeli', key: ID(n), unit: 'kg', hold: 'MISSING', holdStamp: `held-${n}` }, ...over });

  it('hiện lại món chính bộ này đã ẩn khi trạng thái người sửa được chưa đổi, kể cả khi việc nền (đếm đã bán) đã đổi updatedAt', () => {
    const p = planPartnerSync(feed([item(1)]), [ownHidden(1, { productUpdatedAt: '2026-12-21T03:00:00.000Z' })], opts());
    expect(p.ops[0]).toEqual(expect.objectContaining({ unhide: true }));
  });

  it('món người tắt tay (không dấu, hoặc dấu đã cũ vì người sửa sau khi ẩn): giữ tắt, xoá dấu cũ', () => {
    const manual = row(1, { productActive: false });
    const p1 = planPartnerSync(feed([item(1)]), [manual], opts());
    expect(p1.ops).toEqual([]);
    expect(p1.keptOff).toBe(1);
    const p2 = planPartnerSync(feed([item(1)]), [ownHidden(1, { stateStamp: 'người-sửa' })], opts());
    expect(p2.ops).toEqual([expect.objectContaining({ clearHold: true })]);
    expect(p2.ops[0]!.unhide).toBeUndefined();
    expect(p2.keptOff).toBe(1);
  });

  it('món đã ẩn quay lại nguồn với đơn vị khác hoặc giá nhảy quá 5 lần: giữ ẩn, không đổi giá/tồn/khuyến mãi, báo', () => {
    const unit = planPartnerSync(feed([item(1, { unit: '100g', price: 35_000 })]), [ownHidden(1, { retailPrice: 350_000, stock: 0 })], opts());
    expect(unit.ops).toEqual([]);
    expect(unit.reject).toEqual([expect.objectContaining({ reason: 'UNIT_CHANGED' })]);
    const jump = planPartnerSync(feed([item(1, { price: 35_000 })]), [ownHidden(1, { retailPrice: 350_000, stock: 0, variationSalePrice: 300_000 })], opts());
    expect(jump.ops).toEqual([]);
    expect(jump.reject).toEqual([expect.objectContaining({ reason: 'PRICE_JUMP' })]);
  });

  it('món đang bán mà giá nhảy quá 5 lần: không nâng tồn (chỉ được về 0 khi hết hàng)', () => {
    const up = planPartnerSync(feed([item(1, { price: 300_000 })]), [row(1, { stock: 2 })], opts());
    expect(up.ops).toEqual([]);
    const out = planPartnerSync(feed([item(1, { price: 300_000, inStock: false })]), [row(1, { stock: 2 })], opts());
    expect(out.ops).toEqual([expect.objectContaining({ stock: { from: 2, to: 0 } })]);
  });

  it('LVEB: đổi giá hàng loạt (quá max 5 món, 20%) thì dừng phần giá; ghi được khi đúng các món đã xem thử', () => {
    const rows = range(20).map((n) => row(n, { mark: null }));
    const f = feed(range(20).map((n) => item(n, { unit: null, price: n <= 6 ? 60_000 : 50_000 })));
    const p = planPartnerSync(f, rows, opts({ source: 'lveb' }));
    expect(p.halted).toEqual(['TOO_MANY_PRICES']);
    expect(p.counts.price).toBe(0);
    expect(p.priceBlocked).toBe(6);
    expect(p.confirmable.price).toHaveLength(6);
    expect(planPartnerSync(f, rows, opts({ source: 'lveb', confirmed: confirm({ price: p.confirmable.price }) })).counts.price).toBe(6);
    // Món đã ẩn có giá bị dừng: giữ ẩn, không bán lại với giá cũ.
    const withHidden = [...rows.slice(1), ownHidden(1, { mark: { source: 'lveb', key: ID(1), hold: 'MISSING', holdStamp: 'held-1' } })];
    const ph = planPartnerSync(f, withHidden, opts({ source: 'lveb' }));
    expect(ph.halted).toEqual(['TOO_MANY_PRICES']);
    expect(ph.ops.find((o) => o.variationId === 'v1')?.unhide).toBeUndefined();
    // Chợ Deli: giá STANDARD đã qua rào giá DAILY phía ERP, không dừng.
    expect(planPartnerSync(feed(range(20).map((n) => item(n, { price: n <= 6 ? 60_000 : 50_000 }))), range(20).map((n) => row(n)), opts()).counts.price).toBe(6);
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

    it('món cũ khác quy cách với ERP (gói 500g, ERP bán theo kg): giữ mã cũ và không tạo món thứ hai', () => {
      const p = planPartnerSync(feed([item(1)]), [legacy(1, { productName: 'Tôm sú 500g', variationName: 'Tôm sú 500g' })], opts());
      expect(p.reject).toEqual([expect.objectContaining({ reason: 'UNIT_CHANGED' })]);
      expect(p.ops.some((o) => o.newSku)).toBe(false);
      expect(p.create).toEqual([]);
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
    expect(p.confirmable.create).toHaveLength(30);
    expect(planPartnerSync(f, rows, opts({ confirmed: confirm({ create: p.confirmable.create }) })).create).toHaveLength(30);
    // Gian hàng trống (lần nạp đầu): không có mốc so sánh, cho tạo.
    expect(planPartnerSync(f, [], opts()).create).toHaveLength(40);
  });

  it('đuôi SKU cũ trùng cả dòng STANDARD lẫn dòng Mua hộ: không chắc món nào, không đổi giá', () => {
    const tail = ID(1).slice(-8);
    const f = feed([item(1, { price: 55_000 })], { unreadable: [`CDL-cmmuaho0000${tail}`] });
    const p = planPartnerSync(f, [row(1, { sku: `CDL-${tail.toUpperCase()}`, mark: null })], opts());
    expect(p.ops).toEqual([]);
    expect(p.reject).toEqual([expect.objectContaining({ reason: 'LEGACY_AMBIGUOUS' })]);
  });

  describe('chỉ khớp giá (priceOnly)', () => {
    const priceOnly = (over: Partial<PlanOptions> = {}) => opts({ priceOnly: true, ...over });
    const legacy = (n: number) => `CDL-${ID(n).slice(-8).toUpperCase()}`;

    it('SKU cũ: khớp giá mà giữ nguyên SKU; tồn 0 và nguồn hết hàng đều không đụng tồn', () => {
      const p = planPartnerSync(feed([item(1, { price: 55_000 }), item(2, { inStock: false })]), [row(1, { sku: legacy(1), mark: null, stock: 0 }), row(2)], priceOnly());
      expect(p.ops).toEqual([
        { productId: 'p1', variationId: 'v1', sku: legacy(1), key: ID(1), productUpdatedAt: '2026-12-20T01:00:00.000Z', price: { from: 50_000, to: 55_000 }, unit: 'kg' },
      ]);
    });

    it('món vắng ở nguồn và món mới: chỉ đếm món vắng, không ẩn, không thêm, không dừng lượt', () => {
      const p = planPartnerSync(feed([item(1), item(9)]), range(8).map((n) => row(n)), priceOnly());
      expect(p.ops).toEqual([]);
      expect(p.create).toEqual([]);
      expect(p.halted).toEqual([]);
      expect(p.missing).toBe(7);
    });

    it('giá lệch quá 5 lần: giữ giá cũ và báo', () => {
      const p = planPartnerSync(feed([item(1, { price: 260_000 })]), [row(1)], priceOnly());
      expect(p.ops).toEqual([]);
      expect(p.reject).toEqual([expect.objectContaining({ sku: `CDL-${ID(1)}`, reason: 'PRICE_JUMP' })]);
    });

    it('món chính bộ này đã ẩn: để nguyên, dấu ẩn còn hiệu lực cho lần đồng bộ đầy đủ', () => {
      const held = row(1, { productActive: false, variationActive: false, mark: { source: 'chodeli', key: ID(1), unit: 'kg', hold: 'MISSING', holdStamp: 'state-1' } });
      expect(planPartnerSync(feed([item(1, { price: 55_000 })]), [held], priceOnly()).ops).toEqual([]);
    });

    it('món có dấu ẩn cũ nhưng người đã bật bán lại: vẫn khớp giá', () => {
      const back = row(1, { mark: { source: 'chodeli', key: ID(1), unit: 'kg', hold: 'MISSING', holdStamp: 'cũ' } });
      const p = planPartnerSync(feed([item(1, { price: 55_000 })]), [back], priceOnly());
      // Dấu ẩn cũ phải gỡ: để lại thì món người tắt tay sau này có thể bị bộ này tự bật.
      expect(p.ops).toEqual([expect.objectContaining({ price: { from: 50_000, to: 55_000 }, clearHold: true })]);
      expect(planPartnerSync(feed([item(1)]), [back], priceOnly()).ops).toEqual([expect.objectContaining({ clearHold: true })]);
    });

    it('nguồn đọc chưa trọn: dừng FEED_INCOMPLETE để báo, giá đọc được vẫn khớp', () => {
      const p = planPartnerSync(feed([item(1, { price: 55_000 })], { complete: false }), [row(1), row(2)], priceOnly());
      expect(p.halted).toEqual(['FEED_INCOMPLETE']);
      expect(p.counts.price).toBe(1);
    });

    it('giá khuyến mãi không còn thấp hơn giá mới: bỏ, để khách không trả cao hơn giá ERP', () => {
      const p = planPartnerSync(feed([item(1, { price: 40_000 })]), [row(1, { variationSalePrice: 45_000 })], priceOnly());
      expect(p.ops).toEqual([expect.objectContaining({ price: { from: 50_000, to: 40_000 }, clearVariationSale: { from: 45_000 } })]);
    });

    it('nguồn trống: dừng và báo', () => {
      expect(planPartnerSync(feed([]), [row(1)], priceOnly()).halted).toEqual(['EMPTY_FEED']);
    });

    describe('nguồn hụt so với lượt trước', () => {
      const rows10 = range(10).map((n) => row(n, { variationSalePrice: 70_000 }));
      const changed = (n: number) => feed(range(n).map((i) => item(i, { price: 60_000 })));
      const baseline = { items: 10, priced: 10 };

      it('mất hơn 10%: dừng SOURCE_SHORT, không đổi giá, không bỏ khuyến mãi món nào', () => {
        const p = planPartnerSync(changed(8), rows10, priceOnly({ baseline }));
        expect(p.halted).toEqual(['SOURCE_SHORT']);
        expect(p.ops).toEqual([]);
        expect([p.short, p.priceBlocked, p.missing]).toEqual([{ now: 8, before: 10 }, 8, 2]);
      });

      it('mất đúng 10%, hoặc chưa có lượt trước: vẫn khớp giá', () => {
        expect(planPartnerSync(changed(9), rows10, priceOnly({ baseline })).counts.price).toBe(9);
        const first = planPartnerSync(changed(3), rows10, priceOnly());
        expect([first.halted, first.counts.price, first.missing]).toEqual([[], 3, 7]);
      });

      it('tổng dòng nguồn không giảm nhưng món đang bán mất giá: vẫn dừng', () => {
        const f = feed([...range(3), ...range(7).map((n) => n + 20)].map((n) => item(n, { price: 60_000 })));
        const p = planPartnerSync(f, rows10, priceOnly({ baseline }));
        expect([p.halted, p.short]).toEqual([['SOURCE_SHORT'], { now: 3, before: 10 }]);
      });

      it('lượt cũ chưa ghi số món khớp: so theo tổng dòng nguồn', () => {
        expect(planPartnerSync(changed(8), rows10, priceOnly({ baseline: { items: 10, priced: null } })).short).toEqual({ now: 8, before: 10 });
      });

      it('người đã xem số hụt rồi bấm Ghi: ghi được; nguồn hụt thêm sau lúc xem thì lại dừng', () => {
        const none = { hide: new Set<string>(), create: new Set<string>(), price: new Set<string>() };
        const seen = { ...none, short: { items: 8, priced: 8 } };
        expect(planPartnerSync(changed(8), rows10, priceOnly({ baseline, confirmed: seen })).counts.price).toBe(8);
        expect(planPartnerSync(changed(7), rows10, priceOnly({ baseline, confirmed: seen })).halted).toEqual(['SOURCE_SHORT']);
        expect(planPartnerSync(changed(8), rows10, priceOnly({ baseline, confirmed: none })).halted).toEqual(['SOURCE_SHORT']);
      });

      it('đếm giá khuyến mãi sẽ bỏ, kể cả khi lượt dừng vì hụt, để hộp xác nhận nói đủ', () => {
        const same = (n: number) => feed(range(n).map((i) => item(i)));
        const full = planPartnerSync(same(10), rows10, priceOnly({ baseline }));
        expect([full.clearSale, full.ops.length, full.counts.price]).toEqual([10, 10, 0]);
        const cut = planPartnerSync(same(3), rows10, priceOnly({ baseline }));
        expect([cut.clearSale, cut.ops.length]).toEqual([3, 0]);
      });

      it('từ chối duyệt món trên Tubu không phải nguồn hụt', () => {
        const rows = rows10.map((r, i) => (i < 5 ? { ...r, approvalStatus: 'REJECTED' as const } : r));
        expect(planPartnerSync(changed(10), rows, priceOnly({ baseline })).halted).toEqual([]);
      });

      it('chế độ đầy đủ: không ghi giá, luật ẩn món giữ nguyên', () => {
        const p = planPartnerSync(changed(8), rows10, opts({ baseline }));
        expect(p.halted).toEqual(['SOURCE_SHORT']);
        expect(p.ops.filter((o) => o.price || o.clearVariationSale || o.clearProductSale)).toEqual([]);
        expect(p.counts.hide).toBe(2);
      });
    });

    it('dòng nguồn có món nhưng giá hỏng: tính là không có giá; món Mua hộ còn mã cũ thì không', () => {
      const f = feed([item(1)], { rejected: [{ key: ID(2), reason: 'PRICE_INVALID' }], unreadable: [`CDL-${ID(2)}`, `CDL-${ID(3)}`] });
      expect(planPartnerSync(f, [row(1), row(2), row(3, { sku: legacy(3), mark: null })], priceOnly()).missing).toBe(1);
      expect(planPartnerSync(f, [row(1), row(2, { sku: legacy(2), mark: null })], priceOnly()).missing).toBe(1);
    });

    it('LVEB đổi giá hàng loạt: vẫn dừng', () => {
      const items = range(10).map((n) => item(n, { sku: `LVEB-${n}`, unit: null, price: 60_000 }));
      const p = planPartnerSync(feed(items), range(10).map((n) => row(n, { sku: `LVEB-${n}`, mark: null })), priceOnly({ source: 'lveb' }));
      expect(p.halted).toEqual(['TOO_MANY_PRICES']);
      expect(p.ops).toEqual([]);
    });
  });

  describe('ảnh ERP rút lại', () => {
    const MM = 'https://mmpro.vn/media/bia-ho-so.webp';
    const OK = 'https://erp.chodeli.com/api/products/image/k1';
    const photos = (p: ReturnType<typeof planPartnerSync>) => p.ops.filter((o) => o.photo).map((o) => [o.sku, o.photo!.from, o.photo!.to]);
    const four = (images: string[]) => feed([item(1, { images }), item(2), item(3), item(4)]);
    const rows = (over: Partial<ExistingItem>) => [row(1, over), row(2), row(3), row(4)];

    const ok = (...ns: number[]) => ({ hide: new Set<string>(), create: new Set<string>(), price: new Set<string>(), photo: new Set(ns.map((n) => `CDL-${ID(n)}`)) });

    it.each([true, false])('ERP trả ảnh rỗng, người đã đồng ý: thôi hiện ảnh cũ lấy từ nguồn (priceOnly=%s)', (priceOnly) => {
      const p = planPartnerSync(four([]), rows({ images: [MM] }), opts({ priceOnly, confirmed: ok(1) }));
      expect(photos(p)).toEqual([[`CDL-${ID(1)}`, [MM], []]]);
      expect(p).toMatchObject({ photoClear: 1, photoFill: 0, photoPending: [] });
    });

    it('lịch tự chạy không bao giờ gỡ, dù chỉ một món: để người xem tên món', () => {
      const p = planPartnerSync(four([]), rows({ images: [MM] }), opts({ priceOnly: true }));
      expect([photos(p), p.halted, p.photoPending, p.confirmable.photo]).toEqual([[], [], ['Món 1 (kg)'], [`CDL-${ID(1)}`]]);
    });

    it('lúc xem thử nguồn hụt nên chưa hỏi về ảnh: đồng ý ghi giá không thành đồng ý gỡ ảnh', () => {
      const baseline = { items: 40, priced: 40 };
      const dry = planPartnerSync(four([]), rows({ images: [MM] }), opts({ priceOnly: true, baseline }));
      expect(dry.halted).toContain('SOURCE_SHORT');
      const confirmed = { ...ok(), photo: new Set(dry.confirmable.photo), short: { items: 4, priced: 4 } };
      expect(photos(planPartnerSync(four([]), rows({ images: [MM] }), opts({ priceOnly: true, baseline, confirmed })))).toEqual([]);
    });

    it('người vừa xoá đúng ảnh bộ này đã gắn: không gắn lại; ERP đổi ảnh khác thì gắn', () => {
      const mine = row(1, { images: [], mark: { source: 'chodeli', key: ID(1), unit: 'kg', photo: OK } });
      expect(photos(planPartnerSync(feed([item(1, { images: [OK] })]), [mine], opts({ priceOnly: true })))).toEqual([]);
      expect(planPartnerSync(feed([item(1, { images: [`${OK}?v=2`] })]), [mine], opts({ priceOnly: true })).photoFill).toBe(1);
    });

    it('ERP đổi đơn vị bán: không gắn ảnh của gói khác', () => {
      expect(photos(planPartnerSync(feed([item(1, { unit: 'thùng', images: [OK] })]), [row(1, { images: [] })], opts({ priceOnly: true })))).toEqual([]);
    });

    it.each<[string, Partial<ExistingItem>]>([
      ['ảnh người đăng trên Tubu', { images: ['data:image/webp;base64,AAAA'] }],
      ['ảnh nguồn lẫn ảnh người đăng', { images: [MM, 'https://res.cloudinary.com/x.webp'] }],
      ['tên miền giả giống nguồn', { images: ['https://mmpro.vn.evil.example/x.webp'] }],
      ['ảnh đại diện do người đặt riêng', { images: [MM], thumbnail: 'https://res.cloudinary.com/x.webp' }],
      ['món đang tắt (dấu ẩn tính cả ảnh)', { images: [MM], productActive: false }],
      ['món bị từ chối duyệt', { images: [MM], approvalStatus: 'REJECTED' }],
    ])('ERP trả ảnh rỗng nhưng giữ nguyên: %s', (_name, over) => {
      const p = planPartnerSync(four([]), rows(over), opts({ priceOnly: true, confirmed: ok(1) }));
      expect([photos(p), p.photoPending]).toEqual([[], []]);
    });

    it('món đang trống ảnh, ERP có ảnh đạt: lấy ảnh ERP; món đang có ảnh thì không thay', () => {
      const f = feed([item(1, { images: [OK], illustrative: true }), item(2, { images: [OK] })]);
      const p = planPartnerSync(f, [row(1, { images: [] }), row(2)], opts({ priceOnly: true }));
      expect(p.ops).toEqual([expect.objectContaining({ sku: `CDL-${ID(1)}`, photo: { from: [], to: [OK], illustrative: true } })]);
      expect(p.photoFill).toBe(1);
    });

    it('nguồn hụt hoặc đọc không trọn: không gỡ ảnh', () => {
      expect(photos(planPartnerSync({ ...four([]), complete: false }, rows({ images: [MM] }), opts({ priceOnly: true, confirmed: ok(1) })))).toEqual([]);
      for (const priceOnly of [true, false])
        expect(photos(planPartnerSync(four([]), rows({ images: [MM] }), opts({ priceOnly, confirmed: ok(1), baseline: { items: 40, priced: 40 } })))).toEqual([]);
    });

    it('LVEB: trang không đọc được ảnh thì giữ ảnh cũ', () => {
      const p = planPartnerSync(feed([item(1, { sku: 'LVEB-1', unit: null, images: [] })]), [row(1, { sku: 'LVEB-1', mark: null, images: [MM] })], opts({ source: 'lveb', priceOnly: true }));
      expect(photos(p)).toEqual([]);
    });

    it('chờ gỡ ảnh không chặn đổi giá; chỉ gỡ món người đã thấy tên, món mới thêm sau đó thì để lại', () => {
      const f = feed(range(20).map((n) => item(n, { images: n <= 6 ? [] : [OK], price: n === 20 ? 55_000 : 50_000 })));
      const all = range(20).map((n) => row(n));
      const p = planPartnerSync(f, all, opts({ priceOnly: true }));
      expect([p.photoClear, p.photoPending.length, p.confirmable.photo.length, p.counts.price]).toEqual([0, 6, 6, 1]);
      const some = planPartnerSync(f, all, opts({ priceOnly: true, confirmed: ok(1, 2, 3, 4, 5) }));
      expect([some.photoClear, some.photoPending]).toEqual([5, ['Món 6 (kg)']]);
    });
  });

  it.each([
    ['Cà chua đỏ 1kg', 'kg', true],
    ['Tỏi lột tép, túi hút 1 kg', 'kg', true],
    ['Trứng gà, 10 trứng/vĩ', 'vĩ', true],
    ['Cà chua (kg)', 'kg', true],
    ['Gạo thơm 5 kg', 'kg', false],
    ['Gạo thơm 5kg', 'kg', false],
    ['Muối 0,1 kg', 'kg', false],
    ['Gạo thơm 5  kg', 'kg', false],
    ['Combo 2 túi 1kg', 'kg', false],
    ['Thùng 10 x 1kg', 'kg', false],
    ['Rau muống cọng non 500g', 'kg', false],
  ])('đơn vị trong tên: "%s" bán theo %s = %s', (name, unit, ok) => {
    expect(unitInName(name, unit)).toBe(ok);
  });

  it('validPrice: chỉ số nguyên đồng trong khoảng bán được', () => {
    expect(validPrice(50_000)).toBe(50_000);
    for (const bad of [1000, 12_499.5, -1, 0, '50000', null, 100_000_001, Number.NaN]) expect(validPrice(bad)).toBeNull();
  });
});
