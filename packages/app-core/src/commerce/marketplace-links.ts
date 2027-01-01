import { OFFICIAL_MARKETPLACES } from '../channels/official-channels';

/** Thứ tự là thứ tự hiện trong ngăn chọn. */
export const MARKETPLACE_PLATFORMS = ['shopee', 'tiktokshop', 'lazada'] as const;
export type MarketplacePlatform = (typeof MARKETPLACE_PLATFORMS)[number];
export const MARKETPLACE_LABELS: Record<MarketplacePlatform, string> = { shopee: 'Shopee', tiktokshop: 'TikTok Shop', lazada: 'Lazada' };

export interface MarketplaceLink {
  platform: MarketplacePlatform;
  url: string;
  shopName: string;
}

/** `GET /products/:id/marketplace-links`: link riêng của món, thương hiệu, và link gian TikTok Shop từ cấu hình (rỗng khi chưa điền). */
export interface ProductMarketplaceData {
  brand: string;
  links: MarketplaceLink[];
  tiktokShopUrl: string;
  /** Hàng đối tác tự giao: gian của Tubu không bán món đó. */
  partner?: boolean;
}

/** Link riêng của món thắng; chưa có thì link gian chính thức theo thương hiệu. Sàn không có link nào thì bỏ dòng. */
export function resolveMarketplaceLinks({ brand, links, tiktokShopUrl, partner }: ProductMarketplaceData): MarketplaceLink[] {
  const fuwa = /fuwa/i.test(brand);
  return MARKETPLACE_PLATFORMS.flatMap((platform) => {
    const own = links.find((l) => l.platform === platform);
    if (own) return [own];
    if (partner) return [];
    if (platform === 'tiktokshop') return tiktokShopUrl ? [{ platform, url: tiktokShopUrl, shopName: fuwa ? 'Fuwa3e' : 'Tubu Tree' }] : [];
    const official = OFFICIAL_MARKETPLACES.find((c) => c.kind === platform && c.tubuBrand === !fuwa);
    return official ? [{ platform, url: official.url, shopName: official.name }] : [];
  });
}
