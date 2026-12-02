import { COUPON_TITLE_MAX } from '../admin/coupon-input-rules';
import { BUNDLE_PCT_MAX_PRODUCTS } from './bundle-admin-rules';
import { BUNDLE_MIN_PRODUCTS } from './bundle-rules';
import {
  CAMPAIGN_1212_COUPONS,
  TET_COMBOS,
  TET_COMBO_BASE_SLUGS,
  isComboEligible,
  matchesBaseSlug,
  planCombos,
  planCoupons,
  type ComboCandidate,
} from './campaign-1212-tet';
import { MINIAPP_RESTRICTED_SLUGS, isMiniappRestricted } from '../catalog/miniapp-restricted';

const NOW = new Date('2026-12-02T12:00:00+07:00');

beforeAll(() => {
  jest.useFakeTimers().setSystemTime(NOW);
});
afterAll(() => {
  jest.useRealTimers();
});

const cand = (base: string, over: Partial<ComboCandidate> = {}): ComboCandidate => ({
  id: `id-${base}`,
  slug: `${base}-abc123`,
  name: base,
  brand: 'Fuwa3e',
  categoryIds: [],
  isActive: true,
  approvalStatus: 'APPROVED',
  storefrontId: null,
  variations: [{ retailPrice: 89_000, salePrice: null, stock: 5 }],
  ...over,
});
const allCandidates = () => TET_COMBO_BASE_SLUGS.map((b) => cand(b));

describe('mẫu combo Tết', () => {
  it('đúng 3 combo, tên đúng lệnh, số món trong luật combo, không combo nào chung món', () => {
    expect(TET_COMBOS.map((c) => c.title)).toEqual(['Combo Tết An Khang', 'Combo Tết Sum Vầy', 'Combo Tết Đủ Đầy']);
    for (const c of TET_COMBOS) {
      expect(c.items.length).toBeGreaterThanOrEqual(BUNDLE_MIN_PRODUCTS);
      expect(c.items.length).toBeLessThanOrEqual(BUNDLE_PCT_MAX_PRODUCTS);
    }
    const all = TET_COMBOS.flatMap((c) => c.items.flat());
    expect(new Set(all).size).toBe(all.length);
  });

  it('không món nào thuộc danh sách ẩn trên Mini App (W83-02)', () => {
    for (const base of TET_COMBO_BASE_SLUGS) {
      expect(MINIAPP_RESTRICTED_SLUGS).not.toContain(base);
      expect(isMiniappRestricted({ slug: base, brand: 'Fuwa3e', categoryIds: [] })).toBe(false);
    }
  });
});

describe('matchesBaseSlug', () => {
  it('khớp slug gốc và slug có hậu tố băm 6 ký tự; không khớp dung tích khác', () => {
    expect(matchesBaseSlug('nuoc-rua-chen-fuwa3e-500ml-185d77', 'nuoc-rua-chen-fuwa3e-500ml')).toBe(true);
    expect(matchesBaseSlug('nuoc-rua-chen-fuwa3e-500ml', 'nuoc-rua-chen-fuwa3e-500ml')).toBe(true);
    expect(matchesBaseSlug('nuoc-lau-san-sa-chanh-fuwa3e-100ml-d10bec', 'nuoc-lau-san-sa-chanh-fuwa3e-1l')).toBe(false);
    expect(matchesBaseSlug('nuoc-rua-chen-fuwa3e-500ml-combo-3-chai', 'nuoc-rua-chen-fuwa3e-500ml')).toBe(false);
  });
});

describe('isComboEligible', () => {
  it('bỏ món ẩn, chưa duyệt, của gian hàng CTV, bị ẩn trên Mini, hết hàng, hoặc chỉ còn giá 0đ/880đ', () => {
    expect(isComboEligible(cand('a'))).toBe(true);
    expect(isComboEligible(cand('a', { isActive: false }))).toBe(false);
    expect(isComboEligible(cand('a', { approvalStatus: 'PENDING' }))).toBe(false);
    expect(isComboEligible(cand('a', { storefrontId: 'sf1' }))).toBe(false);
    expect(isComboEligible(cand('a', { categoryIds: ['cat-skincare'] }))).toBe(false);
    expect(isComboEligible(cand('a', { brand: 'Hector' }))).toBe(false);
    expect(isComboEligible(cand('a', { variations: [{ retailPrice: 89_000, salePrice: null, stock: 0 }] }))).toBe(false);
    expect(isComboEligible(cand('a', { variations: [{ retailPrice: 880, salePrice: null, stock: 5 }] }))).toBe(false);
    expect(isComboEligible(cand('a', { variations: [{ retailPrice: 0, salePrice: null, stock: 5 }] }))).toBe(false);
  });
});

describe('planCombos', () => {
  it('đủ món: tạo cả 3 combo, lấy món ưu tiên đầu của từng dòng', () => {
    const plans = planCombos(TET_COMBOS, allCandidates(), new Set());
    expect(plans.map((p) => p.status)).toEqual(['create', 'create', 'create']);
    const anKhang = plans[0]!;
    expect(anKhang.status === 'create' && anKhang.picked.map((p) => p.slug)[0]).toBe('nuoc-lau-san-que-fuwa3e-1l-abc123');
  });

  it('món ưu tiên đầu không bán được thì lấy món thay thế', () => {
    const cands = allCandidates().filter((c) => !c.slug.startsWith('nuoc-lau-san-que-fuwa3e-1l'));
    const p = planCombos(TET_COMBOS, cands, new Set())[0]!;
    expect(p.status === 'create' && p.picked[0]!.slug).toBe('nuoc-lau-san-sa-chanh-fuwa3e-1l-abc123');
  });

  it('thiếu một món thì bỏ cả combo và ghi món thiếu; combo trùng tên đã có thì để nguyên', () => {
    const cands = allCandidates().map((c) => (c.slug.startsWith('nuoc-ngam-rua-thuc-pham-fuwa3e-3-8l') ? { ...c, brand: 'Visante' } : c));
    const plans = planCombos(TET_COMBOS, cands, new Set(['Combo Tết An Khang']));
    expect(plans[0]).toEqual({ title: 'Combo Tết An Khang', status: 'exists' });
    expect(plans[1]).toEqual({ title: 'Combo Tết Sum Vầy', status: 'skip', missing: ['nuoc-ngam-rua-thuc-pham-fuwa3e-3-8l'] });
    expect(plans[2]!.status).toBe('create');
  });
});

describe('planCoupons', () => {
  it('mã 12.12 có đơn tối thiểu, hạn dùng và trần lượt dùng; không đụng 3 mã demo', () => {
    const plans = planCoupons(CAMPAIGN_1212_COUPONS, new Set(['XANH1212']));
    expect(plans.map((p) => [p.code, p.status])).toEqual([
      ['TUBU1212', 'create'],
      ['XANH1212', 'exists'],
    ]);
    for (const p of plans) {
      expect(['FREESHIP', 'WELCOME30', 'XANH10']).not.toContain(p.code);
      expect(p.template.title.length).toBeLessThanOrEqual(COUPON_TITLE_MAX);
      expect(p.template.minOrder).toBeGreaterThan(0);
      expect(p.template.usageLimit).toBeGreaterThan(0);
      expect(p.template.endAt.getTime()).toBeGreaterThan(p.template.startAt.getTime());
      expect(p.template.endAt.toISOString()).toBe('2026-12-12T16:59:59.000Z');
    }
  });

  it('sau 12.12: mẫu hết hạn thì bỏ qua, mã đã có để nguyên, không dừng script (combo Tết vẫn dựng được)', () => {
    const after = new Date('2026-12-20T09:00:00+07:00');
    jest.setSystemTime(after);
    try {
      const plans = planCoupons(CAMPAIGN_1212_COUPONS, new Set(['XANH1212']), after);
      expect(plans.map((p) => [p.code, p.status])).toEqual([
        ['TUBU1212', 'expired'],
        ['XANH1212', 'exists'],
      ]);
      expect(planCombos(TET_COMBOS, allCandidates(), new Set()).map((p) => p.status)).toEqual(['create', 'create', 'create']);
    } finally {
      jest.setSystemTime(NOW);
    }
  });

  it('mẫu mang mã demo thì dừng, không tạo gì', () => {
    expect(() => planCoupons([{ ...CAMPAIGN_1212_COUPONS[0]!, code: ' xanh10 ' }], new Set())).toThrow('mã demo XANH10');
  });

  it('mẫu sai luật tiền thì dừng bằng đúng câu của trang quản trị', () => {
    expect(() => planCoupons([{ ...CAMPAIGN_1212_COUPONS[0]!, value: 600_000 }], new Set())).toThrow('phải nhỏ hơn đơn tối thiểu');
  });
});
