import { RESTOCK_GUEST_CONSENT_VERSION, type RestockGuestResult } from '@tubutree/shared-types';
import type { HttpClient } from '../http';
import { shelf } from '../merch/shelves';
import type { ProductCard, ProductPage } from './catalog';

/**
 * Khách chưa đăng nhập để lại số ở phân loại hết hàng (chỉ web, cờ catalog.restock_guest_enabled). Gọi khi khách đã chọn ô đồng ý. Số nằm trong
 * thân yêu cầu; `website` là ô bẫy, người thật luôn gửi rỗng.
 */
export const registerRestockGuest = (http: HttpClient, input: { variationId: string; phone: string; website: string }, deviceId: string) =>
  http.post<RestockGuestResult>(
    '/restock-alerts/guest',
    { ...input, consent: true, consentVersion: RESTOCK_GUEST_CONSENT_VERSION },
    { anonymous: true, headers: { 'x-guest-device': deviceId } },
  );

/** Món cùng nhóm còn hàng, bán chạy trước. Hỏi dư một món vì chính món đang xem có thể nằm trong kết quả (phân loại khác của nó còn hàng). */
export const fetchRestockAlternatives = async (http: HttpClient, categoryId: string): Promise<ProductCard[]> =>
  (
    await http.get<ProductPage>('/products', {
      query: { category: categoryId, inStock: true, sort: 'best_seller', limit: shelf('pdp.restockAlternatives').maxItems + 1 },
      anonymous: true,
    })
  ).data;
