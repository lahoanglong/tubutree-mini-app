import { describe, expect, it } from 'vitest';
import { resolveMarketplaceLinks, type MarketplaceLink } from './marketplace-links';

const own = (platform: MarketplaceLink['platform']): MarketplaceLink => ({ platform, url: `https://example.test/${platform}`, shopName: 'Gian thử' });

describe('resolveMarketplaceLinks', () => {
  it('đủ ba link riêng, đúng thứ tự Shopee, TikTok Shop, Lazada', () => {
    const out = resolveMarketplaceLinks({ brand: 'Tubu Tree', links: [own('lazada'), own('shopee'), own('tiktokshop')], tiktokShopUrl: '' });
    expect(out.map((l) => l.platform)).toEqual(['shopee', 'tiktokshop', 'lazada']);
    expect(out.every((l) => l.shopName === 'Gian thử')).toBe(true);
  });

  it('một link riêng, còn lại lấy gian Fuwa3e; TikTok trống thì ẩn', () => {
    const out = resolveMarketplaceLinks({ brand: 'Fuwa3e', links: [own('shopee')], tiktokShopUrl: '' });
    expect(out.map((l) => l.url)).toEqual(['https://example.test/shopee', 'https://www.lazada.vn/shop/fuwa3e-vietnam']);
  });

  it('hàng đối tác: chỉ link riêng, không trỏ về gian Tubu', () => {
    const out = resolveMarketplaceLinks({ brand: 'Khác', links: [own('lazada')], tiktokShopUrl: 'https://www.tiktok.com/x', partner: true });
    expect(out.map((l) => l.platform)).toEqual(['lazada']);
  });

  it('không link riêng: thương hiệu khác dùng gian Tubu Tree, TikTok lấy từ cấu hình', () => {
    const out = resolveMarketplaceLinks({ brand: 'Visante', links: [], tiktokShopUrl: 'https://www.tiktok.com/x' });
    expect(out.map((l) => l.url)).toEqual(['https://shopee.vn/tubu.tree', 'https://www.tiktok.com/x', 'https://www.lazada.vn/shop/tubu-tree']);
  });
});
