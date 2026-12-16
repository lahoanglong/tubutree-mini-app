/**
 * Thẻ "Sẵn sàng mở bán Thực phẩm/Hoa" của admin: năm đèn xanh/đỏ để chủ duyệt bật khu trong vài giây. Đèn chỉ đọc; bật khu cho khách đi qua cổng cấu hình và `verticals-launch-flags`. Duy nhất công tắc "thử nghiệm nội bộ" (chỉ Admin/tài khoản test thấy) bật tắt được tại thẻ.
 */

/** Số SKU tối thiểu mỗi khu để coi là đủ hàng mở bán. */
export const ZONE_READINESS_MIN_SKUS = 10;

export type ZoneLightKey = 'wards' | 'storefronts' | 'owners' | 'skus' | 'checkout';

/** Gian hàng của khu có chủ còn vào được Cổng người bán không: `ok`, hoặc lý do không (thiếu chủ, chủ bị khoá, chủ sai vai, gian hàng tạm nghỉ nhận đơn). */
export type ZoneOwnerState = 'ok' | 'no_owner' | 'owner_blocked' | 'owner_role' | 'paused';

export interface ZoneLight {
  key: ZoneLightKey;
  /** Tên đèn hiển thị. */
  label: string;
  ok: boolean;
  /** Một hai câu nói rõ vì sao xanh/đỏ và việc cần làm. */
  detail: string;
}

export interface ZoneStorefrontReadiness {
  zone: 'food' | 'flower';
  slug: string;
  exists: boolean;
  /** Đối tác MERCHANT, chưa bị gỡ. */
  usable: boolean;
  isPublished: boolean;
  /** Số SKU (phân loại) đã tạo của gian hàng, kể cả món còn tắt chờ kích hoạt. */
  skus: number;
  /** Trong đó đang bật bán (món và phân loại đều active, đã duyệt). */
  activeSkus: number;
  /** Chủ gian hàng còn vào được Cổng người bán (cùng luật với giỏ và checkout). */
  ownerState: ZoneOwnerState;
}

export interface ZonesReadinessDto {
  /** ISO. */
  generatedAt: string;
  lights: ZoneLight[];
  /** Cả bốn đèn xanh. */
  ready: boolean;
  /** Trạng thái cờ hiện tại (để chủ thấy khu đã bật chưa). */
  flags: { zonesEnabled: boolean; foodEnabled: boolean; flowerEnabled: boolean; hcmOnlyEnabled: boolean; internalPreviewEnabled: boolean };
  /** Số tài khoản test (ngoài Admin) có tên trong danh sách thử nghiệm nội bộ. */
  internalPreviewUserCount: number;
  /** Số mã phường hợp lệ (84_VN79…) trong danh sách loại. */
  excludedWardCount: number;
  storefronts: ZoneStorefrontReadiness[];
}
