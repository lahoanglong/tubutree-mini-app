import type { HttpClient } from '../http';
import type { ProductPage } from './catalog';

export type InternalPreviewZone = 'food' | 'flower';

/** `GET /zones/internal-preview`: người xem có quyền thử nghiệm nội bộ khu Thực phẩm/Hoa không, và khu nào đã có gian hàng. Cần đăng nhập. */
export interface InternalPreviewStatus {
  eligible: boolean;
  zones: InternalPreviewZone[];
}

export const INTERNAL_PREVIEW_ZONE_LABEL: Record<InternalPreviewZone, string> = { food: 'Thực phẩm', flower: 'Hoa' };

export const fetchInternalPreviewStatus = (http: HttpClient) => http.get<InternalPreviewStatus>('/zones/internal-preview');

export const fetchInternalPreviewProducts = (http: HttpClient, zone: InternalPreviewZone, page = 1) =>
  http.get<ProductPage>(`/zones/internal-preview/${zone}/products`, { query: { page, limit: 24 } });

export const internalPreviewStatusQuery = (http: HttpClient) => ({
  queryKey: ['internal-preview', 'status'] as const,
  queryFn: () => fetchInternalPreviewStatus(http),
  staleTime: 60_000,
  retry: false,
});

export const internalPreviewProductsQuery = (http: HttpClient, zone: InternalPreviewZone) => ({
  queryKey: ['internal-preview', 'products', zone] as const,
  queryFn: () => fetchInternalPreviewProducts(http, zone),
  retry: false,
});
