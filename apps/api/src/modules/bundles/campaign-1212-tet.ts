import { variationPriceAnomalies } from '@tubutree/shared-types';
import { OWNER_KEPT_DEMO_COUPONS } from '../../config/demo-data/demo-catalog';
import { assertCouponInput } from '../admin/coupon-input-rules';
import { isMiniappRestricted, type RestrictionFacts } from '../catalog/miniapp-restricted';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { normalizeCouponCode } from '../coupons/coupons.service';

/**
 * Bộ khuyến mãi mùa 12.12 và Tết 2027, dựng bằng `scripts/setup-campaign-1212-tet.ts`. Module thuần: chỉ mẫu và kế hoạch, không đọc/ghi DB.
 * Mọi thứ tạo ra đều TẮT sẵn; chủ xem lại rồi bật trong trang quản trị. Chạy lại không tạo trùng (mã theo `code`, combo theo đúng tên).
 * Combo chỉ lấy hàng Fuwa3e lau dọn, giặt, rửa: không Mỹ phẩm, không TPBVSK, không hàng đối tác, nên bán được cả web lẫn Mini App (W83-02).
 */

const vn = (local: string): Date => new Date(`${local}+07:00`);

export interface CampaignCouponTemplate {
  code: string;
  title: string;
  type: 'PERCENT' | 'AMOUNT';
  value: number;
  minOrder: number;
  maxDiscount?: number;
  usageLimit: number;
  perUserLimit: number;
  startAt: Date;
  endAt: Date;
}

/** Mã mùa 12.12: chạy 10/12 → hết 12/12 giờ Việt Nam, mỗi khách dùng 1 lần, có trần tổng lượt dùng. */
export const CAMPAIGN_1212_COUPONS: readonly CampaignCouponTemplate[] = [
  {
    code: 'TUBU1212',
    title: 'Mừng 12.12: giảm 50.000đ đơn từ 499.000đ',
    type: 'AMOUNT',
    value: 50_000,
    minOrder: 499_000,
    usageLimit: 300,
    perUserLimit: 1,
    startAt: vn('2026-12-10T00:00:00'),
    endAt: vn('2026-12-12T23:59:59'),
  },
  {
    code: 'XANH1212',
    title: 'Mừng 12.12: giảm 12% đơn từ 299.000đ',
    type: 'PERCENT',
    value: 12,
    minOrder: 299_000,
    maxDiscount: 60_000,
    usageLimit: 500,
    perUserLimit: 1,
    startAt: vn('2026-12-10T00:00:00'),
    endAt: vn('2026-12-12T23:59:59'),
  },
];

export interface CampaignComboTemplate {
  title: string;
  pct: number;
  sortOrder: number;
  /** Mỗi món là danh sách slug gốc (bỏ hậu tố băm Pancake) theo thứ tự ưu tiên: món đầu không bán được thì lấy món sau. */
  items: readonly (readonly string[])[];
}

/** Hết mùa Tết, cùng mốc với các combo đang chạy. */
export const TET_COMBO_END = vn('2027-02-05T23:45:00');

/** Ba combo không chung món nào, để mỗi combo giữ đúng mức giảm của mình trong giỏ. */
export const TET_COMBOS: readonly CampaignComboTemplate[] = [
  {
    title: 'Combo Tết An Khang',
    pct: 10,
    sortOrder: 10,
    items: [
      ['nuoc-lau-san-que-fuwa3e-1l', 'nuoc-lau-san-sa-chanh-fuwa3e-1l'],
      ['ve-sinh-nha-tam-va-toilet-fuwa3e-500ml'],
      ['nuoc-lau-da-nang-fuwa3e-500ml'],
      ['nuoc-rua-chen-fuwa3e-500ml'],
      ['nuoc-lau-ban-tho-fuwa3e-500ml'],
    ],
  },
  {
    title: 'Combo Tết Sum Vầy',
    pct: 5,
    sortOrder: 11,
    items: [['nuoc-rua-chen-fuwa3e-3-8l'], ['nuoc-ngam-rua-thuc-pham-fuwa3e-3-8l']],
  },
  {
    title: 'Combo Tết Đủ Đầy',
    pct: 10,
    sortOrder: 12,
    items: [
      ['nuoc-giat-huong-cam-fuwa3e-3-5l', 'nuoc-giat-huong-bac-ha-fuwa3e-3-5l'],
      ['lau-da-nang-fuwa3e-2l'],
      ['ve-sinh-nha-tam-va-toilet-fuwa3e-2l'],
      ['nuoc-ngam-rua-thuc-pham-fuwa3e-1l'],
      ['nuoc-giat-do-lot-fuwa3e-500ml'],
    ],
  },
];

/** Mọi slug gốc mà các combo có thể dùng, để script đọc ứng viên bằng một truy vấn. */
export const TET_COMBO_BASE_SLUGS: readonly string[] = [...new Set(TET_COMBOS.flatMap((c) => c.items.flat()))];

/** Slug Pancake là slug gốc thêm `-` và 6 ký tự băm (`nuoc-rua-chen-fuwa3e-500ml-185d77`). */
export function matchesBaseSlug(slug: string, base: string): boolean {
  if (slug === base) return true;
  return slug.startsWith(`${base}-`) && /^[0-9a-f]{6}$/.test(slug.slice(base.length + 1));
}

export interface ComboCandidate extends RestrictionFacts {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
  approvalStatus: string;
  storefrontId: string | null;
  /** Chỉ phân loại đang bán. */
  variations: readonly { retailPrice: number; salePrice: number | null; stock: number }[];
}

/** Món vào được combo: công khai, của Tubu (không gian hàng CTV), không bị ẩn trên Mini App, có phân loại còn hàng mang giá thật. */
export function isComboEligible(p: ComboCandidate): boolean {
  return (
    p.isActive &&
    p.approvalStatus === PUBLIC_PRODUCT_WHERE.approvalStatus &&
    p.storefrontId === null &&
    !isMiniappRestricted(p) &&
    p.variations.some((v) => v.stock > 0 && !variationPriceAnomalies(v).includes('low_price'))
  );
}

export type ComboPlan =
  | { title: string; status: 'create'; pct: number; sortOrder: number; picked: { id: string; slug: string; name: string }[] }
  | { title: string; status: 'exists' }
  | { title: string; status: 'skip'; missing: string[] };

/** Combo đã có tên trùng thì để nguyên; thiếu dù một món thì bỏ cả combo (không tạo combo lệch tên). */
export function planCombos(
  templates: readonly CampaignComboTemplate[],
  candidates: readonly ComboCandidate[],
  existingTitles: ReadonlySet<string>,
): ComboPlan[] {
  const eligible = candidates.filter(isComboEligible).sort((a, b) => a.slug.localeCompare(b.slug));
  return templates.map((t): ComboPlan => {
    if (existingTitles.has(t.title)) return { title: t.title, status: 'exists' };
    const picked: { id: string; slug: string; name: string }[] = [];
    const missing: string[] = [];
    for (const alternatives of t.items) {
      const hit = alternatives
        .map((base) => eligible.find((p) => matchesBaseSlug(p.slug, base) && !picked.some((x) => x.id === p.id)))
        .find((p) => p !== undefined);
      if (hit) picked.push({ id: hit.id, slug: hit.slug, name: hit.name });
      else missing.push(alternatives.join(' hoặc '));
    }
    if (missing.length > 0) return { title: t.title, status: 'skip', missing };
    return { title: t.title, status: 'create', pct: t.pct, sortOrder: t.sortOrder, picked };
  });
}

export type CouponPlan = { code: string; status: 'create' | 'exists' | 'expired'; template: CampaignCouponTemplate };

/**
 * Mã đã có thì để nguyên, mẫu đã hết hạn thì bỏ qua (script vẫn chạy được sau 12.12 để dựng nốt combo Tết); mã sẽ tạo được kiểm bằng đúng luật
 * của trang quản trị. Mẫu mang mã demo chủ giữ (FREESHIP, WELCOME30, XANH10) thì dừng hẳn.
 */
export function planCoupons(templates: readonly CampaignCouponTemplate[], existingCodes: ReadonlySet<string>, now: Date = new Date()): CouponPlan[] {
  return templates.map((t) => {
    const code = normalizeCouponCode(t.code);
    if (OWNER_KEPT_DEMO_COUPONS.includes(code)) throw new Error(`Mẫu mùa 12.12 không được dùng mã demo ${code}.`);
    const template = { ...t, code };
    if (existingCodes.has(code)) return { code, status: 'exists', template };
    if (t.endAt.getTime() <= now.getTime()) return { code, status: 'expired', template };
    assertCouponInput({ ...t, scope: 'PUBLIC' });
    return { code, status: 'create', template };
  });
}
