/**
 * Chân trang dựng ở máy chủ là lối nội bộ duy nhất tới `/brand/<slug>` có mặt trên mọi trang (thẻ thương hiệu ở trang chủ chỉ vẽ ở trình duyệt,
 * máy tìm kiếm không thấy). Trần số link giữ trang chủ dưới trần DOM của `home-slim-cls.web.spec.ts`: chân trang nằm trong DOM ở mọi khổ màn.
 */
export const FOOTER_BRAND_MAX = 12;

export type FooterBrand = { name: string; slug: string };

/** Dòng của GET /brands (cùng dạng `BrandCount` ở api.ts). Khai tại chỗ để spec e2e import được tệp này mà không kéo alias `@/` của web. */
type BrandRow = { brand: string; count: number; slug?: string | null };

const byName = new Intl.Collator('vi').compare;

/** Thương hiệu đã có trang công khai, nhiều món đang bán đứng trước (cùng số món thì theo tên), tối đa `FOOTER_BRAND_MAX`. */
export function pickFooterBrands(brands: readonly BrandRow[], max = FOOTER_BRAND_MAX): FooterBrand[] {
  const seen = new Set<string>();
  return brands
    .flatMap((b) => {
      const slug = b.slug?.trim();
      const name = b.brand?.trim();
      if (!slug || !name || !(b.count > 0) || seen.has(slug)) return [];
      seen.add(slug);
      return [{ name, slug, count: b.count }];
    })
    .sort((a, b) => b.count - a.count || byName(a.name, b.name))
    .slice(0, max)
    .map(({ name, slug }) => ({ name, slug }));
}

export const footerBrandHref = (slug: string) => `/brand/${encodeURIComponent(slug)}`;
