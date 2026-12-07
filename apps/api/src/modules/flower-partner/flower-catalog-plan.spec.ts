import { FLOWER_MADE_TO_ORDER_STOCK, planFlowerCatalog, summarizeFlowerPlan, type FlowerExistingProduct } from './flower-catalog-plan';

const IMG = 'https://cdn.lavieestbelle.vn/media/images/products/102026/a.jpg';
const item = (slug: string, extra: Record<string, unknown> = {}) => ({
  sku: `LVEB-${slug}`, slug: `lveb-${slug}`, name: `Hoa ${slug}`, basePrice: 500000, description: 'Mô tả', images: [IMG], tags: ['Hoa tươi', 'Sinh nhật'], sourceUrl: `https://lavieestbelle.vn/products/${slug}`, ...extra,
});
const exist = (slug: string, extra: Partial<FlowerExistingProduct> = {}): FlowerExistingProduct => ({
  productId: `p-${slug}`, variationId: `v-${slug}`, sku: `LVEB-${slug}`, slug: `lveb-${slug}`, name: `Hoa ${slug}`, description: 'Mô tả', basePrice: 500000, images: [IMG], tags: ['Hoa tươi', 'Sinh nhật'], isActive: true, hold: null, ...extra,
});

describe('planFlowerCatalog', () => {
  it('nguồn rỗng: dừng EMPTY_FEED, không tắt gì', () => {
    expect(planFlowerCatalog([], [exist('a')])).toMatchObject({ halted: 'EMPTY_FEED', deactivates: [] });
  });

  it('sản phẩm mới: tạo; mô tả trống lấy tên; chạy lại sau khi đã có thì không đổi (idempotent)', () => {
    const first = planFlowerCatalog([item('a', { description: '' })], []);
    expect(first.creates).toEqual([expect.objectContaining({ sku: 'LVEB-a', slug: 'lveb-a', basePrice: 500000, description: 'Hoa a' })]);
    const again = planFlowerCatalog([item('a', { description: '' })], [exist('a', { description: 'Hoa a' })]);
    expect(summarizeFlowerPlan(again)).toEqual({ halted: null, creates: 0, updates: 0, deactivates: 0, rejects: 0, unchanged: 1 });
  });

  it('đổi giá, tên, ảnh, thẻ: một lệnh sửa chỉ chứa trường đổi; thứ tự thẻ không tính là đổi', () => {
    const plan = planFlowerCatalog([item('a', { basePrice: 600000, name: 'Tên mới', tags: ['Sinh nhật', 'Hoa tươi'] })], [exist('a')]);
    expect(plan.updates).toEqual([{ productId: 'p-a', variationId: 'v-a', sku: 'LVEB-a', changes: { name: 'Tên mới', basePrice: 600000 } }]);
  });

  it('sản phẩm rớt khỏi nguồn: tắt kèm dấu; sản phẩm admin đã tắt tay thì bỏ qua; ít thì không dừng', () => {
    const existing = [...Array.from({ length: 12 }, (_, i) => exist(`k${i}`)), exist('gone'), exist('manual', { isActive: false })];
    const feed = Array.from({ length: 12 }, (_, i) => item(`k${i}`));
    const plan = planFlowerCatalog(feed, existing);
    expect(plan.halted).toBeNull();
    expect(plan.deactivates).toEqual([{ productId: 'p-gone', variationId: 'v-gone', sku: 'LVEB-gone', hold: 'MISSING_FROM_FEED' }]);
  });

  it('tắt quá nhiều một lúc: dừng TOO_MANY_DEACTIVATIONS', () => {
    const existing = Array.from({ length: 10 }, (_, i) => exist(`k${i}`));
    expect(planFlowerCatalog([item('k0')], existing).halted).toBe('TOO_MANY_DEACTIVATIONS');
  });

  it('chỉ bật lại sản phẩm do lượt nhập tự tắt (có dấu hold)', () => {
    const plan = planFlowerCatalog([item('a'), item('b')], [exist('a', { isActive: false, hold: 'MISSING_FROM_FEED' }), exist('b', { isActive: false })]);
    expect(plan.updates).toEqual([expect.objectContaining({ sku: 'LVEB-a', changes: { reactivate: true } })]);
    expect(plan.unchanged).toBe(1);
  });

  it('từ chối: giá sai, giá ≤ 1.000đ, vượt trần, ảnh ngoài CDN, trùng SKU, slug lệch SKU, slug của sản phẩm khác', () => {
    const plan = planFlowerCatalog(
      [
        item('p1', { basePrice: '500000' }), item('p2', { basePrice: 1000 }), item('p3', { basePrice: 100_000_001 }),
        item('img', { images: ['https://evil.com/media/images/products/x.jpg'] }),
        item('dup'), item('dup'),
        item('mis', { slug: 'lveb-other' }),
        item('taken'),
      ],
      [],
      new Map([['lveb-taken', 'other-sku']]),
    );
    expect(plan.rejects.map((r) => [r.sku, r.reason])).toEqual([
      ['LVEB-p1', 'PRICE_INVALID'], ['LVEB-p2', 'PRICE_BELOW_MIN'], ['LVEB-p3', 'PRICE_TOO_LARGE'], ['LVEB-img', 'INVALID_ITEM'],
      ['LVEB-dup', 'DUPLICATE_SKU'], ['LVEB-mis', 'INVALID_ITEM'], ['LVEB-taken', 'SLUG_OWNED_BY_OTHER'],
    ]);
    expect(plan.creates.map((c) => c.sku)).toEqual(['LVEB-dup']);
  });

  it('giá lỗi của sản phẩm đã có: không bị tắt vì "rớt khỏi nguồn", không sửa giá', () => {
    const plan = planFlowerCatalog([item('a', { basePrice: 5 })], [exist('a')]);
    expect(plan.rejects).toEqual([{ sku: 'LVEB-a', reason: 'PRICE_BELOW_MIN' }]);
    expect(plan.deactivates).toEqual([]);
    expect(plan.updates).toEqual([]);
  });

  it('không sửa đầu vào; tồn hoa làm theo đơn là hằng dương', () => {
    const feed = [item('a')];
    const snap = JSON.stringify(feed);
    planFlowerCatalog(feed, []);
    expect(JSON.stringify(feed)).toBe(snap);
    expect(FLOWER_MADE_TO_ORDER_STOCK).toBeGreaterThan(0);
  });
});
