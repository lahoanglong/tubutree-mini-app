/** Các loại đích của banner chiến dịch (khớp enum CampaignLinkType của Prisma). Một nguồn cho API (DTO), app-core và web. */
export const CAMPAIGN_LINK_TYPES = ['CAMPAIGN_PAGE', 'PRODUCT', 'CATEGORY', 'URL_INTERNAL'] as const;
export type CampaignLinkType = (typeof CAMPAIGN_LINK_TYPES)[number];

export interface CampaignInternalTarget {
  value: string;
  label: string;
  /** Route web tương ứng với route Mini `value`. */
  web: string;
}

/** Trang vòng quay sự kiện, cùng một route trên Mini và web. API chỉ trả banner trỏ đích này khi có sự kiện đang mở. */
export const CAMPAIGN_WHEEL_TARGET = '/quay-qua';

/**
 * Đích nội bộ admin được chọn cho banner (route Mini). Danh sách đóng và là nguồn duy nhất: app-core chỉ dựng liên kết cho các đích này,
 * nên API cũng chỉ nhận đúng chúng (đích khác lưu được thì banner lặng lẽ biến mất ở app).
 */
export const CAMPAIGN_INTERNAL_TARGETS: readonly CampaignInternalTarget[] = [
  { value: '/offers', label: 'Ưu đãi', web: '/uu-dai' },
  { value: '/browse', label: 'Danh mục sản phẩm', web: '/san-pham' },
  { value: '/flash-sale', label: 'Giờ vàng', web: '/gio-vang' },
  { value: '/best-sellers', label: 'Bán chạy nhất', web: '/ban-chay' },
  { value: '/vouchers', label: 'Mã giảm giá', web: '/ma-giam-gia' },
  { value: '/group-buy', label: 'Mua chung', web: '/mua-chung' },
  { value: '/rewards', label: 'Đổi quà', web: '/uu-dai?tab=rewards' },
  { value: CAMPAIGN_WHEEL_TARGET, label: 'Quay quà', web: CAMPAIGN_WHEEL_TARGET },
];

/**
 * Độ dài tối đa slug sản phẩm (và danh mục) ở mọi nơi nhận slug: chiến dịch (linkValue), chat hỗ trợ (productSlug), bài cộng đồng (productSlugs).
 * Slug sản phẩm đối tác là tên (≤ 200 ký tự) + `-` + mã thời gian (≤ 9) + 6 ký tự ngẫu nhiên, slug Pancake bị cắt về đúng trần này khi sinh,
 * slug danh mục là tên (≤ 60) + hậu tố trùng: 240 chứa trọn mọi slug do hệ thống sinh.
 */
export const PRODUCT_SLUG_MAX = 240;

/**
 * Danh sách slug cách nhau bằng dấu phẩy (`GET /products?slugs=`, dải "Đã xem gần đây"): tối đa PRODUCT_SLUGS_LIST_MAX slug, chuỗi nối tối đa
 * 20 × (240 + 1) = 4820 ký tự. Dòng yêu cầu 4820 ký tự cộng đường dẫn và tham số khác vẫn dưới giới hạn header mặc định của Caddy (proxy thật, `Caddyfile`
 * ở gốc repo, Go mặc định khoảng 1 MB) và 16 KB của Node; slug chỉ gồm chữ, số, "-", "_" nên không phình thêm khi mã hoá URL, dấu phẩy thành %2C chỉ thêm 38 ký tự.
 */
export const PRODUCT_SLUGS_LIST_MAX = 20;
export const PRODUCT_SLUGS_QUERY_MAX_CHARS = PRODUCT_SLUGS_LIST_MAX * (PRODUCT_SLUG_MAX + 1);

/** Slug sản phẩm/danh mục gắn vào chiến dịch dùng chung trần với mọi slug sản phẩm. */
export const CAMPAIGN_ENTITY_SLUG_MAX = PRODUCT_SLUG_MAX;
export const CAMPAIGN_ENTITY_SLUG_RE = new RegExp(`^[A-Za-z0-9][A-Za-z0-9_-]{0,${CAMPAIGN_ENTITY_SLUG_MAX - 1}}$`);

/** Carousel banner hiển thị tối đa chừng này slide: nhiều hơn là khách không xem hết và ảnh nặng. App-core và kiểm sức khoẻ chiến dịch của API dùng chung số này. */
export const CAMPAIGN_SLIDES_MAX = 5;

/** Mini App bản cũ chỉ dựng liên kết banner cho slug tới chừng này ký tự; dài hơn thì banner bị bỏ khỏi carousel (runbook §1.23). */
export const CAMPAIGN_LEGACY_SLUG_MAX = 120;

/**
 * Đích banner có dựng được liên kết ở app không (khi sai thì banner bị bỏ khỏi carousel). Một nguồn cho app-core (`campaignHref`) và kiểm sức khoẻ chiến dịch
 * của API. Không xét tính năng nào đang tắt: `liveRoute` chỉ đổi route đích, không biến liên kết thành null.
 */
export function campaignLinkUsable(c: { linkType: CampaignLinkType; linkValue: string | null }): boolean {
  switch (c.linkType) {
    case 'CAMPAIGN_PAGE':
      return true;
    case 'PRODUCT':
    case 'CATEGORY':
      return !!c.linkValue && CAMPAIGN_ENTITY_SLUG_RE.test(c.linkValue);
    case 'URL_INTERNAL':
      return CAMPAIGN_INTERNAL_TARGETS.some((t) => t.value === c.linkValue);
    default: {
      // Thêm loại đích mới mà quên xử lý ở đây thì TypeScript báo lỗi tại dòng này.
      const unhandled: never = c.linkType;
      void unhandled;
      return false;
    }
  }
}
