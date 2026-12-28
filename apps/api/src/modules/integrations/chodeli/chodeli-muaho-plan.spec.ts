import {
  isAgeRestrictedName,
  planMuaHoSync,
  photoClearCode,
  muaHoSkuOf,
  type MuaHoExisting,
} from './chodeli-muaho-plan';
import { ChodeliMuaHoSyncService } from './chodeli-muaho-sync.service';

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

  it('bia, rượu không lên Tubu (AGE_RESTRICTED); món đã có thì tắt; chữ "Nam Vang" không bị nhầm là rượu vang', () => {
    const plan = planMuaHoSync(
      feed([
        item('B1', { name: 'Bia Tiger Bạc 330ml, 24 lon/thùng' }),
        item('B2', { name: 'BIA Heineken 0.0 250ml' }),
        item('R1', { name: 'Rượu Mai Quế Lộ 500ml, 30 chai/thùng' }),
        item('W1', { name: 'Red wine Chile 750ml' }),
        item('H1', { name: 'Hủ Tiếu Nhịp Sống (Nam Vang, Sườn Heo) 65g' }),
      ]),
      [existing('CDL-MH-B1')],
      opts,
    );
    expect(plan.reject.map((r) => [r.externalId, r.reason])).toEqual([
      ['B1', 'AGE_RESTRICTED'],
      ['B2', 'AGE_RESTRICTED'],
      ['R1', 'AGE_RESTRICTED'],
      ['W1', 'AGE_RESTRICTED'],
    ]);
    expect(plan.create.map((c) => c.sku)).toEqual(['CDL-MH-H1']);
    expect(plan.update).toEqual([]);
    expect(plan.deactivate).toEqual([
      { productId: 'p-CDL-MH-B1', sku: 'CDL-MH-B1', reason: 'AGE_RESTRICTED' },
    ]);
  });

  it('bộ lọc có cồn: bắt tên không dấu, dính số, thương hiệu bia/cider, "vang" đứng riêng; không bắt giấm, cá hồi, men rượu, Nam Vang', () => {
    for (const name of [
      'Vang Đà Lạt 750ml',
      'Ruou nep cai hoa vang',
      'Bia333 lon 330ml',
      'Heineken Silver 330ml, 24 lon/thùng',
      'Strongbow táo 330ml',
      'Somersby táo 330ml',
      'Sapporo Premium 330ml',
      'Budweiser 330ml',
      'Saigon Special 330ml',
      'Larue Export 330ml',
      'Soju Jinro 360ml',
    ])
      expect([name, isAgeRestrictedName(name)]).toEqual([name, true]);
    for (const name of [
      'Giấm táo Apple Cider Vinegar 500ml',
      'Cá hồi Sake fillet 500g',
      'Men rượu gói 10g',
      'Hủ Tiếu Nam Vang 65g',
      'Bìa giấy kraft',
      'Mì Tô Nhớ (Hủ Tiếu Nam Vang, Miến Sườn) 71g',
      'Trà C2 (Chanh) 355ml',
    ])
      expect([name, isAgeRestrictedName(name)]).toEqual([name, false]);
  });

  it('món bia đang bật vẫn bị tắt dù dòng ERP của nó hỏng (giá 0)', () => {
    const plan = planMuaHoSync(
      feed([item('B1', { name: 'Bia Tiger Bạc 330ml', price: 0 })]),
      [existing('CDL-MH-B1')],
      opts,
    );
    expect(plan.reject.map((r) => [r.externalId, r.reason])).toEqual([['B1', 'AGE_RESTRICTED']]);
    expect(plan.deactivate).toEqual([
      { productId: 'p-CDL-MH-B1', sku: 'CDL-MH-B1', reason: 'AGE_RESTRICTED' },
    ]);
  });

  it('mã đã thuộc gian hàng khác thì từ chối, không tạo trùng', () => {
    const plan = planMuaHoSync(feed([item('X1')]), [], {
      ...opts,
      takenSkus: new Set(['CDL-MH-X1']),
    });
    expect(plan.create).toEqual([]);
    expect(plan.reject[0]).toMatchObject({ reason: 'SKU_OWNED_BY_OTHER' });
  });

  it('món đang bán bằng mã cũ CDL-<8 ký tự cuối>: không tạo món thứ hai, báo LEGACY_SKU để chạy lệnh nhận mã trước', () => {
    const id = 'cmo1abcdefgh12345678';
    const plan = planMuaHoSync(feed([item(id), item('X2')]), [], {
      ...opts,
      legacySkus: new Set(['CDL-12345678']),
    });
    expect(plan.create.map((c) => c.sku)).toEqual(['CDL-MH-X2']);
    expect(plan.reject).toEqual([
      { externalId: id, reason: 'LEGACY_SKU', detail: 'CDL-12345678' },
    ]);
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

  it('người đã sửa trên Tubu: giữ bản Tubu, báo editedOnTubu; lượt không ghi ảnh thì không đổi nhãn Hình minh hoạ', () => {
    const mine = existing('CDL-MH-X1', {
      name: 'Bánh phở tự đặt',
      images: ['https://cdn.tubu/real.jpg'],
    });
    const plan = planMuaHoSync(feed([item('X1', { name: 'Bánh phở Bắc' })]), [mine], opts);
    expect(plan.update[0]!.changes.name).toBeUndefined();
    expect(plan.update[0]!.changes.images).toBeUndefined();
    expect(plan.update[0]!.changes.illustrative).toBeUndefined();
    expect(plan.editedOnTubu).toEqual([{ sku: 'CDL-MH-X1', fields: ['name', 'images'] }]);
  });

  describe('cờ Hình minh hoạ theo ảnh đầu: chỉ gỡ khi lượt này ghi ảnh', () => {
    it('ERP có ảnh thật mới nhưng Tubu giữ ảnh người sửa (ảnh minh hoạ cũ vẫn đứng đầu): không gỡ cờ', () => {
      const mine = existing('CDL-MH-X1', { images: [IMG], feed: { name: 'Bánh phở X1', description: 'Bánh phở tươi', images: [REAL] } });
      const plan = planMuaHoSync(
        feed([item('X1', { name: 'Bánh phở X1', imageUrl: 'https://erp.example/new', images: ['https://erp.example/new'], isIllustrativeImage: false })]),
        [mine],
        opts,
      );
      expect(plan.update[0]!.changes.images).toBeUndefined();
      expect(plan.update[0]!.changes.illustrative).toBeUndefined();
    });

    it('ERP ghi ảnh mới nhưng ảnh đầu vẫn là ảnh minh hoạ cũ: giữ cờ; ảnh đầu đổi thì gỡ; ERP bật cờ thì bật', () => {
      const keepFirst = planMuaHoSync(
        feed([item('X1', { name: 'Bánh phở X1', images: [IMG, 'https://erp.example/k3'], isIllustrativeImage: false })]),
        [existing('CDL-MH-X1')],
        opts,
      );
      expect(keepFirst.update[0]!.changes.images).toEqual([IMG, 'https://erp.example/k3']);
      expect(keepFirst.update[0]!.changes.illustrative).toBeUndefined();
      const newFirst = planMuaHoSync(
        feed([item('X1', { name: 'Bánh phở X1', imageUrl: REAL, images: [REAL], isIllustrativeImage: false })]),
        [existing('CDL-MH-X1')],
        opts,
      );
      expect(newFirst.update[0]!.changes).toMatchObject({ images: [REAL], illustrative: false });
      const turnOn = planMuaHoSync(
        feed([item('X1', { name: 'Bánh phở X1', imageUrl: REAL, images: [REAL] })]),
        [existing('CDL-MH-X1', { imageIllustrative: false })],
        opts,
      );
      expect(turnOn.update[0]!.changes).toMatchObject({ images: [REAL], illustrative: true });
    });

    it('ảnh ERP giữ nguyên mà ERP bật cờ minh hoạ: bật cờ dù lượt này không ghi ảnh', () => {
      const plan = planMuaHoSync(
        feed([item('X1', { name: 'Bánh phở X1' })]),
        [existing('CDL-MH-X1', { imageIllustrative: false })],
        opts,
      );
      expect(plan.update[0]!.changes.images).toBeUndefined();
      expect(plan.update[0]!.changes.illustrative).toBe(true);
    });

    it('người sửa ảnh nhưng ảnh đầu vẫn là ảnh ERP đầu: ERP bật cờ thì bật', () => {
      const mine = existing('CDL-MH-X1', {
        imageIllustrative: false,
        images: [IMG, 'https://cdn.tubu/them.jpg'],
      });
      const plan = planMuaHoSync(feed([item('X1', { name: 'Bánh phở X1' })]), [mine], opts);
      expect(plan.update[0]!.changes.images).toBeUndefined();
      expect(plan.update[0]!.changes.illustrative).toBe(true);
    });

    it('ảnh đầu là ảnh người tự thêm: ERP bật cờ cũng không bật', () => {
      const mine = existing('CDL-MH-X1', {
        imageIllustrative: false,
        images: ['https://cdn.tubu/real.jpg', IMG],
      });
      const plan = planMuaHoSync(feed([item('X1', { name: 'Bánh phở X1' })]), [mine], opts);
      expect(plan.update[0]?.changes.illustrative).toBeUndefined();
    });

    it('ảnh giữ nguyên mà ERP tắt cờ: không gỡ cờ khi lượt này không ghi ảnh', () => {
      const plan = planMuaHoSync(
        feed([item('X1', { name: 'Bánh phở X1', isIllustrativeImage: false })]),
        [existing('CDL-MH-X1')],
        opts,
      );
      expect(plan.update).toEqual([]);
    });
  });

  describe('chữ ERP qua bộ chặn tuyên bố (strict)', () => {
    it('món mới vướng: vẫn lập món nhưng mang danh sách vướng, ghi lý do chờ duyệt', () => {
      const plan = planMuaHoSync(
        feed([item('X1', { name: 'Bánh phở chữa bệnh' }), item('X2')]),
        [],
        opts,
      );
      expect(plan.create.map((c) => [c.sku, c.claims.length > 0])).toEqual([
        ['CDL-MH-X1', true],
        ['CDL-MH-X2', false],
      ]);
      expect(plan.claimsBlocked).toEqual([
        { sku: 'CDL-MH-X1', claims: expect.arrayContaining([expect.any(String)]), action: 'PENDING_REVIEW' },
      ]);
    });

    it('món đã có, ERP đổi chữ vướng: không ghi chữ, giữ dấu ERP cũ, ghi lý do; giá vẫn ghi', () => {
      const plan = planMuaHoSync(
        feed([item('X1', { name: 'Bánh phở X1', shortDescription: 'Thải độc gan', price: 53000 })]),
        [existing('CDL-MH-X1')],
        opts,
      );
      const u = plan.update[0]!;
      expect(u.changes.description).toBeUndefined();
      expect(u.changes.name).toBeUndefined();
      expect(u.changes.price).toBe(53000);
      expect(u.feed).toMatchObject({ name: 'Bánh phở X1', description: 'Bánh phở tươi' });
      expect(plan.claimsBlocked).toEqual([
        { sku: 'CDL-MH-X1', claims: expect.arrayContaining([expect.any(String)]), action: 'TEXT_KEPT' },
      ]);
    });

    it('chữ không đổi thì không kiểm lại (món cũ đã duyệt không bị báo mỗi đêm)', () => {
      const plan = planMuaHoSync(
        feed([item('X1', { name: 'Bánh phở X1', shortDescription: 'Bánh phở tươi' })]),
        [existing('CDL-MH-X1', { description: 'Bánh phở tươi' })],
        opts,
      );
      expect(plan.claimsBlocked).toEqual([]);
    });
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

describe('ảnh ERP rút lại', () => {
  const MM = 'https://mmpro.vn/media/bia-ho-so.webp';
  const none = { imageUrl: null, images: [], realImageUrl: null, isIllustrativeImage: false };
  const sku = (n: number) => `CDL-MH-X${n}`;
  const changesOf = (mine: MuaHoExisting, over: Record<string, unknown> = none) =>
    planMuaHoSync(feed([item('X1', over)]), [mine], { ...opts, clearPhotos: photoClearCode([mine.sku]) }).update[0]
      ?.changes ?? {};

  it('ERP trả ảnh rỗng: gỡ ảnh ERP lần trước, và ảnh nguồn của món cũ chưa có dấu', () => {
    expect(changesOf(existing(sku(1)))).toMatchObject({ images: [], illustrative: false });
    expect(changesOf(existing(sku(1), { images: [MM], feed: null })).images).toEqual([]);
  });

  it('ảnh người đăng trên Tubu và món đang tắt: giữ nguyên', () => {
    const uploaded = existing(sku(1), { images: ['data:image/webp;base64,AAAA'] });
    expect(changesOf(uploaded).images).toBeUndefined();
    expect(changesOf(existing(sku(1), { isActive: false })).images).toBeUndefined();
  });

  it('món đang trống ảnh nhận ảnh ERP đạt, kể cả món cũ chưa có dấu', () => {
    expect(changesOf(existing(sku(1), { images: [], feed: null }), {}).images).toEqual([IMG, REAL]);
  });

  it('không có mã đồng ý: giữ ảnh, báo tên món, dấu ảnh ERP cũ còn nguyên; mã của danh sách khác không dùng được', () => {
    const ids = [1, 2];
    const f = feed(ids.map((n) => item(`X${n}`, none)));
    const mine = ids.map((n) => existing(sku(n)));
    for (const clearPhotos of [undefined, photoClearCode([sku(1)])]) {
      const held = planMuaHoSync(f, mine, { ...opts, clearPhotos });
      expect(held.photoHeld).toEqual([sku(1), sku(2)]);
      expect(held.update.every((u) => u.changes.images === undefined && u.feed.images.length === 2)).toBe(true);
    }
    const open = planMuaHoSync(f, mine, { ...opts, clearPhotos: photoClearCode([sku(2), sku(1)]) });
    expect(open.photoHeld).toEqual([]);
    expect(open.update.map((u) => [u.changes.images, u.photoLog])).toEqual([1, 2].map(() => [[], { from: [IMG, REAL] }]));
  });
});

describe('ChodeliMuaHoSyncService', () => {
  const STAMP = new Date('2026-12-17T00:00:00Z');
  const row = (sku: string) => ({
    id: `p-${sku}`,
    isActive: true,
    updatedAt: STAMP,
    name: 'Bánh phở X1',
    description: 'Bánh phở tươi',
    images: [IMG, REAL],
    imageIllustrative: true,
    basePrice: 52000,
    salePrice: null,
    variations: [
      {
        id: `v-${sku}`,
        sku,
        name: '1 kg',
        retailPrice: 52000,
        salePrice: null,
        isActive: true,
        attributes: {
          chodeliBranch: 'HCM',
          muaHoFeed: { name: 'Bánh phở X1', description: 'Bánh phở tươi', images: [IMG, REAL] },
        },
      },
    ],
  });

  function make(items: unknown[], opts: { bridge?: boolean; rows?: unknown[] } = {}) {
    const values: Record<string, unknown> = {
      'food.chodeli_storefront_id': 'sf1',
      'food.sync.enabled': true,
      'food.muaho.enabled': true,
      'food.chodeli.default_stock': 5,
    };
    const config = { get: jest.fn(async (key: string, fb?: unknown) => (key in values ? values[key] : fb)) };
    const tx = {
      systemConfig: {
        findMany: jest.fn(async () => [
          { key: 'food.sync.enabled', value: true },
          { key: 'food.muaho.enabled', value: true },
        ]),
      },
      $executeRaw: jest.fn(async () => 0),
      product: {
        findMany: jest.fn(async () => []),
        create: jest.fn(async () => ({})),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      variation: { updateMany: jest.fn(async () => ({ count: 1 })) },
      adminAuditLog: { create: jest.fn(async () => ({})) },
    };
    const prisma = {
      storefront: { findUnique: jest.fn(async () => ({ type: 'MERCHANT', isPartner: true })) },
      product: { findMany: jest.fn(async () => opts.rows ?? []) },
      variation: { findMany: jest.fn(async () => []) },
      $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const client = { fetchB2cCatalog: jest.fn(async () => feed(items)) };
    const svc = new ChodeliMuaHoSyncService(
      prisma as never,
      config as never,
      client as never,
      () => opts.bridge ?? true,
    );
    return { svc, tx, client };
  }

  it('ERP rút ảnh, có mã đồng ý: ghi ảnh rỗng, bỏ ảnh đại diện và chữ Hình minh hoạ, ảnh cũ vào nhật ký', async () => {
    const gone = { imageUrl: null, images: [], realImageUrl: null, isIllustrativeImage: false };
    const { svc, tx } = make([item('X1', gone)], { rows: [row('CDL-MH-X1')] });
    await svc.run({ apply: true, branchCode: 'HCM', clearPhotos: photoClearCode(['CDL-MH-X1']) });
    expect(tx.adminAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'CHODELI_PHOTO_REMOVE',
        payload: { sku: 'CDL-MH-X1', from: [IMG, REAL], source: 'MUA_HO' },
      }),
    });
    expect(tx.product.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ images: [], thumbnail: null, imageIllustrative: false }),
      }),
    );
  });

  it('cầu đẩy đơn ERP tắt: --apply bị từ chối trước khi đọc ERP (chưa mở bán thêm món khi hàng thường chưa sang ERP); dry-run vẫn chạy', async () => {
    const off = make([item('X1')], { bridge: false });
    await expect(off.svc.run({ apply: true, branchCode: 'HCM' })).rejects.toMatchObject({
      code: 'sync_disabled',
      message: expect.stringContaining('cầu đẩy đơn ERP đang tắt'),
    });
    expect(off.client.fetchB2cCatalog).not.toHaveBeenCalled();
    expect(off.tx.product.create).not.toHaveBeenCalled();
    const dry = await off.svc.run({ apply: false, branchCode: 'HCM' });
    expect(dry.plan.create.map((c) => c.sku)).toEqual(['CDL-MH-X1']);
  });

  it('món tắt vì có cồn ghi dấu AGE_RESTRICTED, và không tự bật lại khi ERP đổi tên lọt bộ lọc', async () => {
    const live = make([item('B1', { name: 'Bia Tiger Bạc 330ml' })], { rows: [row('CDL-MH-B1')] });
    Object.assign(live.tx.product, { findUnique: jest.fn(async () => ({ updatedAt: STAMP })) });
    Object.assign(live.tx.variation, {
      findFirst: jest.fn(async () => ({ id: 'v-CDL-MH-B1', attributes: { chodeliBranch: 'HCM' } })),
    });
    await live.svc.run({ apply: true, branchCode: 'HCM' });
    const written = live.tx.variation.updateMany.mock.calls.map(
      (c) => (c as unknown as [{ data: { attributes?: Record<string, unknown> } }])[0].data.attributes,
    );
    expect(written).toEqual([expect.objectContaining({ chodeliHold: 'AGE_RESTRICTED' })]);

    const base = row('CDL-MH-B1');
    const [v] = base.variations;
    const off = {
      ...base,
      isActive: false,
      variations: [
        {
          ...v!,
          isActive: false,
          attributes: {
            ...v!.attributes,
            chodeliHold: 'AGE_RESTRICTED',
            chodeliHoldStamp: STAMP.toISOString(),
          },
        },
      ],
    };
    const renamed = make([item('B1', { name: 'Thức uống lúa mạch 330ml' })], { rows: [off] });
    const dry = await renamed.svc.run({ apply: false, branchCode: 'HCM' });
    expect(dry.plan.heldInactive).toEqual(['CDL-MH-B1']);
    expect(dry.plan.update).toEqual([]);
  });

  it('món mới có chữ vướng bộ chặn tuyên bố: tạo ở trạng thái chờ duyệt; món sạch thì đã duyệt', async () => {
    const { svc, tx } = make([item('X1', { name: 'Bánh phở chữa bệnh' }), item('X2')]);
    await svc.run({ apply: true, branchCode: 'HCM' });
    const created = tx.product.create.mock.calls.map(
      (c) => (c as unknown as [{ data: { name: string; approvalStatus: string } }])[0].data,
    );
    expect(created.map((d) => [d.name, d.approvalStatus])).toEqual([
      ['Bánh phở chữa bệnh', 'PENDING_REVIEW'],
      ['Bánh phở X2', 'APPROVED'],
    ]);
  });

  it('ảnh ERP bị lọc hết lúc ghi: không ghi ảnh, cũng không ghi cờ minh hoạ (ảnh cũ vẫn hiện)', async () => {
    const bad = 'https://u:p@erp.example/k9';
    const { svc, tx } = make(
      [item('X1', { imageUrl: bad, images: [bad], isIllustrativeImage: false })],
      { rows: [row('CDL-MH-X1')] },
    );
    const s = await svc.run({ apply: true, branchCode: 'HCM' });
    expect(s.plan.update[0]!.changes).toMatchObject({ images: [bad], illustrative: false });
    const data = (tx.product.updateMany.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).not.toHaveProperty('images');
    expect(data).not.toHaveProperty('imageIllustrative');
  });

  it('ảnh giữ nguyên mà ERP bật cờ minh hoạ: ghi cờ, không ghi ảnh', async () => {
    const { svc, tx } = make([item('X1', { name: 'Bánh phở X1' })], {
      rows: [{ ...row('CDL-MH-X1'), imageIllustrative: false }],
    });
    await svc.run({ apply: true, branchCode: 'HCM' });
    const data = (tx.product.updateMany.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toMatchObject({ imageIllustrative: true });
    expect(data).not.toHaveProperty('images');
  });
});
