import type { MarketplacePlatform } from '@tubutree/app-core/commerce/marketplace-links';
import { coreHttp } from '@/lib/core-http';

/** Đếm nền một lần bấm sang sàn: không chờ, hỏng thì bỏ qua, không được cản khách. */
export function countMarketplaceClick(productId: string, platform: MarketplacePlatform): void {
  void coreHttp.post(`/products/${encodeURIComponent(productId)}/marketplace-clicks`, { platform }).catch(() => undefined);
}
