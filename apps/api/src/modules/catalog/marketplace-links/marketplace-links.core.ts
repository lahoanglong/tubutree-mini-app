import { productUrlMatchesMerchant } from '../../cashback/cashback-hosts';

export const MARKETPLACE_PLATFORMS = ['shopee', 'tiktokshop', 'lazada'] as const;
export type MarketplacePlatform = (typeof MARKETPLACE_PLATFORMS)[number];

export const TIKTOKSHOP_URL_KEYS = { tubu: 'marketplace.tiktokshop_url_tubu', fuwa3e: 'marketplace.tiktokshop_url_fuwa3e' } as const;
export const LINK_URL_MAX = 1000;
export const SHOP_NAME_MAX = 120;

export const tiktokShopKey = (brand: string): string => TIKTOKSHOP_URL_KEYS[/fuwa/i.test(brand) ? 'fuwa3e' : 'tubu'];

/** null = hợp lệ; ngược lại là câu lỗi cho admin. Chỉ nhận https đúng miền của sàn. */
export function linkError(platform: string, url: string): string | null {
  if (!(MARKETPLACE_PLATFORMS as readonly string[]).includes(platform)) return `Sàn không hợp lệ: ${platform}`;
  if (url.length > LINK_URL_MAX) return `Link dài quá ${LINK_URL_MAX} ký tự`;
  if (!productUrlMatchesMerchant(platform, url)) return `Link phải là https và đúng tên miền của sàn ${platform}`;
  return null;
}
