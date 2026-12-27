import { FLOWER_STOREFRONT_SLUG } from '@tubutree/shared-types';
import { PILOT_MAX_ITEMS, PILOT_ZONES, buildPilotPlan, pilotChecklist, validatePilotItems, type PilotItemInput } from './storefront-pilot-plan';

const food = (over: Partial<PilotItemInput> = {}): PilotItemInput => ({ sku: 'CDL-RAU-MUONG', name: 'Rau muống 500g', description: 'Rau muống tươi, rửa sạch.', retailPrice: 18000, stock: 20, images: ['https://cdn.example.com/a.jpg'], ...over });
const flower = (over: Partial<PilotItemInput> = {}): PilotItemInput => ({ sku: 'LVEB-BO-HONG-DO', name: 'Bó hồng đỏ', description: 'Bó hồng đỏ 20 bông.', retailPrice: 450000, stock: 5, images: ['https://cdn.example.com/b.jpg'], ...over });

describe('PILOT_ZONES (hằng của hai mảng)', () => {
  it('food: gian hàng Chợ Deli giao D+1 chỉ TP.HCM, SKU CDL-; flower: La Vie Est Belle hoả tốc chỉ TP.HCM, SKU LVEB-, slug khớp khu hoa', () => {
    expect(PILOT_ZONES.food).toMatchObject({ storefrontSlug: 'cho-deli', skuPrefix: 'CDL-', delivery: 'D+1', city: 'TP.HCM' });
    expect(PILOT_ZONES.flower).toMatchObject({ storefrontSlug: FLOWER_STOREFRONT_SLUG, skuPrefix: 'LVEB-', productSlugPrefix: 'lveb-', delivery: 'SAME_DAY', city: 'TP.HCM' });
  });
});

describe('validatePilotItems', () => {
  it('hợp lệ: không lỗi', () => {
    expect(validatePilotItems('food', [food(), food({ sku: 'CDL-CA-CHEP', name: 'Cá chép' })])).toEqual([]);
    expect(validatePilotItems('flower', [flower()])).toEqual([]);
  });
  it('bắt: sai tiền tố SKU, SKU trùng, giá ≤ 1.000đ hoặc không nguyên hoặc quá int32, tồn âm, tên quá ngắn, thiếu ảnh, thiếu mô tả', () => {
    const errs = validatePilotItems('food', [
      food({ sku: 'RAU-1' }),
      food({ sku: 'CDL-A' }),
      food({ sku: 'CDL-A', name: 'Trùng SKU' }),
      food({ sku: 'CDL-B', retailPrice: 500 }),
      food({ sku: 'CDL-C', retailPrice: 18000.5 }),
      food({ sku: 'CDL-D', retailPrice: 3_000_000_000 }),
      food({ sku: 'CDL-E', stock: -1 }),
      food({ sku: 'CDL-F', name: 'a' }),
      food({ sku: 'CDL-G', images: [] }),
      food({ sku: 'CDL-H', description: '' }),
    ]);
    const text = errs.join('\n');
    for (const k of ['RAU-1', 'trùng', 'CDL-B', 'CDL-C', 'CDL-D', 'CDL-E', 'CDL-F', 'CDL-G', 'CDL-H']) expect(text).toContain(k);
    expect(errs.length).toBeGreaterThanOrEqual(9);
  });
  it('mã Chợ Deli rút còn 8 ký tự bị chặn, mã ERP đầy đủ thì qua', () => {
    expect(validatePilotItems('food', [food({ sku: 'CDL-KJ3PAA2W' })]).join(' ')).toContain('mã ERP đầy đủ');
    expect(validatePilotItems('food', [food({ sku: 'CDL-cmqcgoc9g0000qdk7svlsqwff' })])).toEqual([]);
  });
  it('không lộ giá sỉ B2B: khoá giá sỉ/giá vốn/đại lý trong đầu vào bị từ chối', () => {
    for (const k of ['wholesalePrice', 'dealerPrices', 'costPrice', 'giaSi', 'b2bPrice']) {
      const errs = validatePilotItems('food', [{ ...food(), [k]: 1000 } as never]);
      expect(errs.join(' ')).toContain(k);
    }
  });
  it('ảnh phải là https; ví dụ mẫu (example: true) bị chặn khi dựng kế hoạch thật', () => {
    expect(validatePilotItems('food', [food({ images: ['http://x/a.jpg'] })]).join(' ')).toContain('https');
    expect(validatePilotItems('food', [{ ...food(), example: true } as never]).join(' ')).toContain('mẫu');
  });
  it(`tối đa ${PILOT_MAX_ITEMS} món thử nghiệm và ít nhất 1`, () => {
    expect(validatePilotItems('food', []).join(' ')).toContain('ít nhất');
    const many = Array.from({ length: PILOT_MAX_ITEMS + 1 }, (_, i) => food({ sku: `CDL-X${i}`, name: `Món ${i}` }));
    expect(validatePilotItems('food', many).join(' ')).toContain(String(PILOT_MAX_ITEMS));
  });
});

describe('buildPilotPlan', () => {
  it('gian hàng: đối tác MERCHANT, KHÔNG công khai (isPublished false), đúng slug và tên; sản phẩm giao bởi đối tác, đã duyệt, chỉ có giá bán lẻ (basePrice = retailPrice)', () => {
    const plan = buildPilotPlan('food', [food()]);
    expect(plan.storefront).toMatchObject({ slug: 'cho-deli', type: 'MERCHANT', isPartner: true, isPublished: false });
    expect(plan.storefront.title).toContain('Chợ Deli');
    const p = plan.products[0]!;
    expect(p).toMatchObject({ fulfilment: 'MERCHANT', basePrice: 18000, approvalStatus: 'APPROVED', brand: 'Chợ Deli' });
    expect(p.variations).toEqual([expect.objectContaining({ sku: 'CDL-RAU-MUONG', retailPrice: 18000, stock: 20 })]);
    expect(JSON.stringify(plan)).not.toMatch(/dealerPrices|wholesale|costPrice/i);
  });
  it('hoa: slug sản phẩm có tiền tố lveb- (khớp isFlowerProductSlug), thương hiệu La Vie Est Belle; thực phẩm không có tiền tố đó', () => {
    const f = buildPilotPlan('flower', [flower()]).products[0]!;
    expect(f.slug).toBe('lveb-bo-hong-do');
    expect(f.brand).toBe('La Vie Est Belle');
    expect(buildPilotPlan('food', [food()]).products[0]!.slug.startsWith('lveb-')).toBe(false);
    expect(buildPilotPlan('food', [food()]).products[0]!.slug.startsWith('cdl-')).toBe(true);
  });
  it('idempotent: cùng đầu vào cho đúng cùng kế hoạch (khoá theo slug gian hàng, slug sản phẩm, SKU), không ngẫu nhiên', () => {
    expect(JSON.stringify(buildPilotPlan('food', [food()]))).toBe(JSON.stringify(buildPilotPlan('food', [food()])));
  });
  it('đầu vào không hợp lệ: ném lỗi liệt kê lý do, không dựng kế hoạch', () => {
    expect(() => buildPilotPlan('food', [food({ sku: 'X' })])).toThrow(/CDL-/);
  });
  it('khuyến nghị cờ (chỉ ghi chữ, KHÔNG áp): zones.enabled, catalog.zone_storefronts, zones.food_enabled / zones.flower_enabled, giờ chốt', () => {
    const plan = buildPilotPlan('flower', [flower()]);
    expect(plan.flagChecklist.join('\n')).toContain('zones.flower_enabled');
    expect(plan.flagChecklist.join('\n')).toContain('catalog.zone_storefronts');
    expect(buildPilotPlan('food', [food()]).flagChecklist.join('\n')).toContain('zones.food_enabled');
  });
});

describe('pilotChecklist', () => {
  it('có đủ bước: chạy thử không ghi, duyệt, ghi vào DB thử, xem ở chế độ ẩn, bật cờ theo thứ tự, kiểm Chỉ giao TP.HCM, khôi phục; nhắc không đụng PROD khi chưa có lệnh', () => {
    const t = pilotChecklist('food');
    for (const k of ['dry-run', 'duyệt', 'Chỉ giao TP.HCM', 'D+1', 'khôi phục']) expect(t).toContain(k);
    expect(pilotChecklist('flower')).toContain('hoả tốc');
  });

  it('hai món khác SKU nhưng tên chỉ khác dấu/hoa (cùng slug) bị chặn, không gộp thành một sản phẩm', () => {
    expect(() => buildPilotPlan('food', [food(), { ...food(), sku: 'CDL-RAU2', name: food().name.toUpperCase() }])).toThrow(/cùng slug/);
  });
});
