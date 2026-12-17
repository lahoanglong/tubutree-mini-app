import { ZONE_READINESS_MIN_SKUS, type ZoneLight, type ZoneStorefrontReadiness } from '@tubutree/shared-types';
import { zoneMissingStorefrontProblem, zoneOwnerProblem, ZONE_STOREFRONT_REFS } from '../catalog/zone-storefront-owner';

/** Dữ liệu đã đọc, đủ để dựng năm đèn (thuần: không đọc DB, đồng hồ hay mạng). */
export interface ZonesReadinessFacts {
  validWardCodes: number;
  hcmOnlyEnabled: boolean;
  storefronts: ZoneStorefrontReadiness[];
}

const ZONE_NAME = { food: 'Thực phẩm', flower: 'Hoa' } as const;

/**
 * Năm đèn theo yêu cầu chủ:
 *  1. Danh sách phường loại: có ít nhất một mã 84_VN79… hợp lệ (không thì Bình Dương/Vũng Tàu cũ lọt hàng rào, và checkout ĐÓNG đơn Thực phẩm/Hoa).
 *  2. Gian hàng food và flower: có, là đối tác chưa bị gỡ.
 *  3. Gian hàng mỗi khu có chủ còn vào được Cổng người bán (cùng luật `merchantStoreUnavailableReason` với giỏ): thiếu chủ thì khách không thêm được món nào vào giỏ.
 *  4. Ít nhất `ZONE_READINESS_MIN_SKUS` SKU mỗi khu (kể cả món còn tắt chờ kích hoạt).
 *  5. Checkout đóng an toàn: công tắc `zones.hcm_only_enabled` không tắt (tắt là hàng khu giao được ra ngoài TP.HCM).
 */
export function zonesReadinessLights(f: ZonesReadinessFacts): ZoneLight[] {
  const wardsOk = f.validWardCodes > 0;
  const sf = f.storefronts;
  const missing = sf.filter((s) => !s.exists).map((s) => `${s.slug} (${ZONE_NAME[s.zone]})`);
  const unusable = sf.filter((s) => s.exists && !s.usable).map((s) => `${s.slug} (bị gỡ hoặc không phải đối tác)`);
  const storefrontsOk = sf.length > 0 && missing.length === 0 && unusable.length === 0;
  const ownerProblems = sf.map((s) => (s.exists ? zoneOwnerProblem(ZONE_STOREFRONT_REFS[s.zone], s.ownerState) : zoneMissingStorefrontProblem(ZONE_STOREFRONT_REFS[s.zone]))).filter((p): p is string => p !== null);
  const ownersOk = sf.length > 0 && ownerProblems.length === 0;
  const skuText = sf.map((s) => `${ZONE_NAME[s.zone]} ${s.skus}/${ZONE_READINESS_MIN_SKUS}${s.skus > 0 ? ` (${s.activeSkus} đang bật)` : ''}`).join(', ');
  const skusOk = sf.length > 0 && sf.every((s) => s.exists && s.skus >= ZONE_READINESS_MIN_SKUS);
  return [
    {
      key: 'wards',
      label: 'Danh sách phường loại trừ',
      ok: wardsOk,
      detail: wardsOk
        ? `${f.validWardCodes} mã phường loại (Bình Dương cũ, Bà Rịa-Vũng Tàu cũ) đã nạp.`
        : 'Chưa có mã phường loại hợp lệ: phường Bình Dương cũ và Bà Rịa-Vũng Tàu cũ lọt hàng rào, và checkout đang ĐÓNG mọi đơn Thực phẩm/Hoa. Nạp bằng scripts/hcm-excluded-wards.ts.',
    },
    {
      key: 'storefronts',
      label: 'Gian hàng Thực phẩm và Hoa',
      ok: storefrontsOk,
      detail: storefrontsOk
        ? sf.map((s) => `${ZONE_NAME[s.zone]}: ${s.slug}${s.isPublished ? ' (đã công khai)' : ' (chưa công khai)'}`).join('; ') + '.'
        : [missing.length ? `Chưa có gian hàng: ${missing.join(', ')}.` : '', unusable.length ? `Không dùng được: ${unusable.join(', ')}.` : '', 'Tạo bằng scripts/storefront-pilot-seed.ts.'].filter(Boolean).join(' '),
    },
    {
      key: 'owners',
      label: 'Gian hàng có chủ vào được Cổng người bán',
      ok: ownersOk,
      detail: ownersOk ? sf.map((s) => `${ZONE_NAME[s.zone]}: ${s.slug} có chủ`).join('; ') + '.' : sf.length === 0 ? 'Chưa có số liệu gian hàng.' : ownerProblems.join(' '),
    },
    {
      key: 'skus',
      label: `Ít nhất ${ZONE_READINESS_MIN_SKUS} SKU mỗi khu`,
      ok: skusOk,
      detail: skusOk ? `${skuText}.` : `${skuText || 'Chưa có số liệu'}. Cần đủ ${ZONE_READINESS_MIN_SKUS} SKU mỗi khu trước khi mở (món tạo ra ở trạng thái tắt, kích hoạt bằng --activate sau khi bật khu).`,
    },
    {
      key: 'checkout',
      label: 'Checkout đóng an toàn',
      ok: f.hcmOnlyEnabled,
      detail: f.hcmOnlyEnabled
        ? 'Hàng rào Chỉ giao TP.HCM đang BẬT ở báo giá, đặt đơn và khách sửa địa chỉ.'
        : 'Công tắc zones.hcm_only_enabled đang TẮT: hàng Thực phẩm/Hoa giao được ra ngoài TP.HCM. Bật lại trước khi mở khu.',
    },
  ];
}

export const zonesReady = (lights: readonly ZoneLight[]): boolean => lights.length > 0 && lights.every((l) => l.ok);
