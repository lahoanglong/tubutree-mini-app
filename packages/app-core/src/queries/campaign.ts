import type { HttpClient } from '../http';
import { fetchCampaign, fetchCampaignProducts, fetchCampaigns, fetchSale1212, type CampaignPlacement } from '../api/campaign';
import { CAMPAIGN_PRODUCTS_PAGE } from '../commerce/campaign';

export const campaignsQuery = (http: HttpClient, placement: CampaignPlacement) => ({
  queryKey: ['campaigns', placement] as const,
  queryFn: () => fetchCampaigns(http, placement),
});

export const campaignQuery = (http: HttpClient, slug: string) => ({
  queryKey: ['campaign', slug] as const,
  queryFn: () => fetchCampaign(http, slug),
});

export const campaignProductsQuery = (http: HttpClient, slug: string, page: number) => ({
  queryKey: ['campaign-products', slug, page] as const,
  queryFn: () => fetchCampaignProducts(http, slug, { page, limit: CAMPAIGN_PRODUCTS_PAGE }),
});

/** Khối 12.12 Trang chủ: khoá bắt đầu bằng `campaigns` để "kéo làm mới" và mọi làm mới chiến dịch cũng làm mới nó. Chỉ gọi khi cờ công khai `sale1212Enabled` bật. */
export const sale1212Query = (http: HttpClient) => ({
  queryKey: ['campaigns', 'sale-1212'] as const,
  queryFn: () => fetchSale1212(http),
});
