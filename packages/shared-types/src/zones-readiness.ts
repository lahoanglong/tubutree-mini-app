/**
 * Thẻ "Sẵn sàng mở bán Thực phẩm/Hoa" của admin: bốn đèn xanh/đỏ để chủ duyệt bật khu trong vài giây. Chỉ đọc; không có nút bật (bật khu đi qua cổng cấu hình và `verticals-launch-flags`).
 */

/** Số SKU tối thiểu mỗi khu để coi là đủ hàng mở bán. */
export const ZONE_READINESS_MIN_SKUS = 10;

export type ZoneLightKey = 'wards' | 'storefronts' | 'skus' | 'checkout';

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
}

export interface ZonesReadinessDto {
  /** ISO. */
  generatedAt: string;
  lights: ZoneLight[];
  /** Cả bốn đèn xanh. */
  ready: boolean;
  /** Trạng thái cờ hiện tại (để chủ thấy khu đã bật chưa). */
  flags: { zonesEnabled: boolean; foodEnabled: boolean; flowerEnabled: boolean; hcmOnlyEnabled: boolean };
  /** Số mã phường hợp lệ (84_VN79…) trong danh sách loại. */
  excludedWardCount: number;
  storefronts: ZoneStorefrontReadiness[];
}
