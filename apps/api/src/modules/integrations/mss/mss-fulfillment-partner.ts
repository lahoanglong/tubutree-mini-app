import { fulfillmentPartnerOfSkus, FULFILLMENT_PARTNER_CHODELI } from '@tubutree/shared-types';

/**
 * Khoá định tuyến đơn thực phẩm cho nhân viên MSS (bấm 1 lần gửi sang ERP Chợ Deli ở mss-r17). Thuần, không migration: suy từ SKU các dòng
 * (`CDL-` do đồng bộ thực đơn Chợ Deli tạo), nên đơn cũ và đơn không có hàng Chợ Deli không có khoá.
 *
 * Dùng cho thân đẩy đơn `MssBackend.pushOrder` khi nó được hiện thực: ghép đối tượng này vào thân. KHÔNG thêm vào `/order-events` (tin báo khách,
 * hợp đồng v1.2 ghép từng trường cho phép, không có đường nào cho khoá lạ).
 *
 * - toàn dòng Chợ Deli: `{ fulfillmentPartner: 'CHODELI' }`
 * - lẫn hàng khác: `{ fulfillmentPartner: 'MIXED', chodeliSkus: [...] }` để nhân viên chỉ gửi phần Chợ Deli
 * - không có dòng Chợ Deli: `{}`
 */
export type MssFulfillmentRouting = { fulfillmentPartner: typeof FULFILLMENT_PARTNER_CHODELI } | { fulfillmentPartner: 'MIXED'; chodeliSkus: string[] } | Record<string, never>;

export function mssFulfillmentRouting(skus: readonly (string | null | undefined)[]): MssFulfillmentRouting {
  const partner = fulfillmentPartnerOfSkus(skus);
  if (partner === null) return {};
  if (partner === FULFILLMENT_PARTNER_CHODELI) return { fulfillmentPartner: FULFILLMENT_PARTNER_CHODELI };
  return { fulfillmentPartner: 'MIXED', chodeliSkus: skus.filter((s): s is string => typeof s === 'string' && s.startsWith('CDL-')) };
}
