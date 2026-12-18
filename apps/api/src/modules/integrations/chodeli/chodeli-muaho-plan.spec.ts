import { planMuaHoSync, muaHoSkuOf, type MuaHoExisting } from './chodeli-muaho-plan';

const IMG = 'https://erp.example/api/products/image/k1';
const REAL = 'https://erp.example/api/products/image/k2';

const item = (sku: string, over: Record<string, unknown> = {}) => ({
  sku,
  name: `Bánh phở ${sku}`,
  category: 'Khác',
  unit: 'kg',
  price: 52000,
  shortDescription: 'Bánh phở tươi',
  description: null,
  imageUrl: IMG,
  images: [IMG, REAL],
  realImageUrl: REAL,
  isIllustrativeImage: true,
  isBuyForMe: false,
  catalogType: 'MUA_HO',
  updatedAt: null,
  ...over,
});
const feed = (items: unknown[], branch = 'HCM') => ({ branch, items });
const opts = { branchCode: 'HCM', takenSkus: new Set<string>() };

const existing = (sku: string, over: Partial<MuaHoExisting> = {}): MuaHoExisting => ({
  productId: `p-${sku}`,
  variationId: `v-${sku}`,
  sku,
  isActive: true,
  variationActive: true,
  name: 'Bánh phở X1',
  description: 'Bánh phở tươi',
  images: [IMG, REAL],
  imageIllustrative: true,
  basePrice: 52000,
  salePrice: null,
  variationName: '1 kg',
  retailPrice: 52000,
  variationSalePrice: null,
  feed: { name: 'Bánh phở X1', description: 'Bánh phở tươi', images: [IMG, REAL] },
  held: false,
  ...over,
});

describe('planMuaHoSync', () => {
  it('chỉ lấy dòng MUA_HO; hàng thường đếm là bỏ qua (đi đồng bộ thực đơn DAILY)', () => {
    const plan = planMuaHoSync(
      feed([item('X1'), item('S1', { catalogType: 'STANDARD' })]),
      [],
      opts,
    );
    expect(plan.create.map((c) => c.sku)).toEqual(['CDL-MH-X1']);
    expect(plan.skippedStandard).toBe(1);
  });

  it('món mới: mã CDL-MH-<mã ERP>, đơn vị thành phân loại, tối đa 2 ảnh https (thương mại trước), cờ Hình minh hoạ theo ERP', () => {
    const [c] = planMuaHoSync(
      feed([item('X1', { images: [IMG, REAL, 'http://x/y', 'https://erp.example/z'] })]),
      [],
      opts,
    ).create;
    expect(c).toMatchObject({
      sku: muaHoSkuOf('X1'),
      variationName: '1 kg',
      price: 52000,
      images: [IMG, REAL],
      illustrative: true,
      description: 'Bánh phở tươi',
    });
    const noPhoto = planMuaHoSync(feed([item('X2', { imageUrl: null, images: [] })]), [], opts)
      .create[0]!;
    expect(noPhoto.illustrative).toBe(false);
  });

  it('chi nhánh khác hay vỏ hỏng thì ném, không bao giờ đọc thành "hết món"', () => {
    expect(() => planMuaHoSync(feed([], 'HN'), [], opts)).toThrow();
    expect(() => planMuaHoSync({ items: 'x' }, [], opts)).toThrow();
  });

  it('dòng hỏng, trùng mã, giá hỏng bị từ chối có lý do; dòng hỏng vẫn giữ món của nó khỏi bị tắt', () => {
    const plan = planMuaHoSync(
      feed([item('X1', { name: '' }), item('D1'), item('D1'), item('P1', { price: 12.5 })]),
      [existing('CDL-MH-X1')],
      opts,
    );
    expect(plan.reject.map((r) => [r.externalId, r.reason])).toEqual([
      ['X1', 'INVALID_ITEM'],
      ['D1', 'DUPLICATE_ID'],
      ['D1', 'DUPLICATE_ID'],
      ['P1', 'PRICE_INVALID'],
    ]);
    expect(plan.deactivate).toEqual([]);
  });

  it('mã đã thuộc gian hàng khác thì từ chối, không tạo trùng', () => {
    const plan = planMuaHoSync(feed([item('X1')]), [], {
      ...opts,
      takenSkus: new Set(['CDL-MH-X1']),
    });
    expect(plan.create).toEqual([]);
    expect(plan.reject[0]).toMatchObject({ reason: 'SKU_OWNED_BY_OTHER' });
  });

  it('không đổi gì thì không có dòng sửa (chạy lại vô hại)', () => {
    const plan = planMuaHoSync(feed([item('X1')]), [existing('CDL-MH-X1')], opts);
    expect(plan.update).toEqual([]);
  });

  it('ERP đổi tên/mô tả/ảnh và bản Tubu vẫn là bản ERP cũ: ghi theo ERP', () => {
    const plan = planMuaHoSync(
      feed([
        item('X1', {
          name: 'Bánh phở Bắc',
          shortDescription: 'Mới',
          imageUrl: REAL,
          images: [REAL],
        }),
      ]),
      [existing('CDL-MH-X1')],
      opts,
    );
    expect(plan.update[0]!.changes).toMatchObject({
      name: 'Bánh phở Bắc',
      description: 'Mới',
      images: [REAL],
    });
    expect(plan.editedOnTubu).toEqual([]);
  });

  it('người đã sửa trên Tubu: giữ bản Tubu, báo editedOnTubu; ảnh thật người thay thì tắt nhãn Hình minh hoạ', () => {
    const mine = existing('CDL-MH-X1', {
      name: 'Bánh phở tự đặt',
      images: ['https://cdn.tubu/real.jpg'],
    });
    const plan = planMuaHoSync(feed([item('X1', { name: 'Bánh phở Bắc' })]), [mine], opts);
    expect(plan.update[0]!.changes.name).toBeUndefined();
    expect(plan.update[0]!.changes.images).toBeUndefined();
    expect(plan.update[0]!.changes.illustrative).toBe(false);
    expect(plan.editedOnTubu).toEqual([{ sku: 'CDL-MH-X1', fields: ['name', 'images'] }]);
  });

  it('món cũ chưa có dấu ERP: không ghi đè chữ, chỉ ghi dấu lần này', () => {
    const plan = planMuaHoSync(
      feed([item('X1', { name: 'Khác' })]),
      [existing('CDL-MH-X1', { feed: null })],
      opts,
    );
    expect(plan.update[0]!.changes.name).toBeUndefined();
    expect(plan.update[0]!.feed.name).toBe('Khác');
  });

  it('giá: trong 30% thì ghi và có nhật ký; quá 30% thì giữ, giá TĂNG thì tắt món; quá 5 lần là nghi lỗi đơn vị', () => {
    const small = planMuaHoSync(
      feed([item('X1', { price: 55000 })]),
      [existing('CDL-MH-X1')],
      opts,
    );
    expect(small.update[0]).toMatchObject({
      changes: { price: 55000 },
      priceLog: { from: 52000, to: 55000 },
    });
    const others = ['A', 'B', 'C'].map((k) => existing(`CDL-MH-${k}`));
    const up = planMuaHoSync(
      feed([
        item('X1', { price: 80000 }),
        ...['A', 'B', 'C'].map((k) => item(k, { name: 'Bánh phở X1' })),
      ]),
      [existing('CDL-MH-X1'), ...others],
      opts,
    );
    expect(up.reject[0]).toMatchObject({ reason: 'PRICE_JUMP_HELD' });
    expect(up.deactivate).toEqual([
      { productId: 'p-CDL-MH-X1', sku: 'CDL-MH-X1', reason: 'PRICE_JUMP_HELD' },
    ]);
    const down = planMuaHoSync(feed([item('X1', { price: 30000 })]), [existing('CDL-MH-X1')], opts);
    expect(down.deactivate).toEqual([]);
    const jump = planMuaHoSync(
      feed([item('X1', { price: 520000 })]),
      [existing('CDL-MH-X1')],
      opts,
    );
    expect(jump.reject[0]).toMatchObject({ reason: 'PRICE_JUMP' });
  });

  it('món biến mất thì tắt; ERP trả rỗng hay tắt quá trần thì dừng cả việc tắt', () => {
    const five = ['A', 'B', 'C', 'D', 'E'].map((k) => existing(`CDL-MH-${k}`));
    const one = planMuaHoSync(feed(['A', 'B', 'C', 'D'].map((k) => item(k))), five, opts);
    expect(one.deactivate).toEqual([
      { productId: 'p-CDL-MH-E', sku: 'CDL-MH-E', reason: 'MISSING_FROM_FEED' },
    ]);
    expect(planMuaHoSync(feed([item('S', { catalogType: 'STANDARD' })]), five, opts)).toMatchObject(
      { haltedReason: 'EMPTY_FEED', deactivate: [] },
    );
    const many = Array.from({ length: 20 }, (_, i) => existing(`CDL-MH-K${i}`));
    expect(planMuaHoSync(feed([item('K0')]), many, opts)).toMatchObject({
      haltedReason: 'TOO_MANY_DEACTIVATIONS',
      deactivate: [],
    });
  });

  it('món người tự tắt thì để yên; món bộ đồng bộ đã tắt thì bật lại khi quay về', () => {
    const manual = planMuaHoSync(
      feed([item('X1')]),
      [existing('CDL-MH-X1', { isActive: false })],
      opts,
    );
    expect(manual.heldInactive).toEqual(['CDL-MH-X1']);
    expect(manual.update).toEqual([]);
    const held = planMuaHoSync(
      feed([item('X1')]),
      [existing('CDL-MH-X1', { isActive: false, held: true })],
      opts,
    );
    expect(held.update[0]!.changes.reactivate).toBe(true);
  });

  it('giá khuyến mãi cũ bị xoá để khách trả đúng giá ERP', () => {
    const plan = planMuaHoSync(
      feed([item('X1')]),
      [existing('CDL-MH-X1', { salePrice: 50000 })],
      opts,
    );
    expect(plan.update[0]!.changes.clearSalePrice).toBe(true);
  });

  it('giá so với giá lẻ, không với giá giảm trên Tubu: khuyến mãi sâu không làm món bị tắt oan', () => {
    const plan = planMuaHoSync(
      feed([item('X1', { price: 52000 })]),
      [existing('CDL-MH-X1', { salePrice: 30000, variationSalePrice: 30000 })],
      opts,
    );
    expect(plan.reject).toEqual([]);
    expect(plan.deactivate).toEqual([]);
    expect(plan.update[0]!.changes).toMatchObject({ clearSalePrice: true });
  });

  it('ERP tăng giá quá ngưỡng hàng loạt: mọi món đó vẫn tắt, trần chỉ chặn món rời danh mục', () => {
    const ids = ['A', 'B', 'C', 'D'];
    const plan = planMuaHoSync(
      feed(ids.map((k) => item(k, { price: 80000 }))),
      ids.map((k) => existing(`CDL-MH-${k}`)),
      opts,
    );
    expect(plan.haltedReason).toBeNull();
    expect(plan.deactivate.map((d) => d.reason)).toEqual(ids.map(() => 'PRICE_JUMP_HELD'));
  });
});
