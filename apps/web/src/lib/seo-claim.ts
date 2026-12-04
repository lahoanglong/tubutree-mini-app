import { getPublicConfig } from '@tubutree/app-core/api/config';
import { createServerHttp } from '@/lib/core-http-server';
import type { SeoClaimOptions } from '@/lib/product-seo';

/** Giờ web giữ cấu hình công khai trong bộ nhớ: bật/tắt cờ `seo.hide_genuine_claim` có hiệu lực trên thẻ meta trong vòng ~1 giờ. */
const SEO_CONFIG_REVALIDATE_S = 3600;

/**
 * Cờ `seo.hide_genuine_claim` (mặc định tắt) từ `GET /config/public`: bật thì tiêu đề và mô tả meta của sản phẩm/thương hiệu không hứa "chính hãng".
 * API cũ chưa trả trường, API lỗi hay chậm: coi như tắt (giữ chữ như trước), không làm hỏng trang.
 */
export async function seoClaimOptions(): Promise<SeoClaimOptions> {
  const config = await getPublicConfig(createServerHttp({ revalidate: SEO_CONFIG_REVALIDATE_S })).catch(() => undefined);
  return { hideGenuineClaim: config?.seoHideGenuineClaim === true };
}
