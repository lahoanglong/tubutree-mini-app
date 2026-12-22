import { zonesInCart, type DeliveryZone } from '@tubutree/shared-types';

/**
 * Khu có lịch giao (kèm dòng "Chỉ giao TP.HCM") trên web. Trang sản phẩm (máy chủ) và `ZoneDeliveryNotes` (trình duyệt) đọc cùng hàm này:
 * khối bị ẩn thì ô Khung giao phải tự nói "TP.HCM", kẻo khách không thấy phạm vi giao ở đâu cả.
 * Khu Hoa tắt hoặc chưa đọc được cấu hình thì không hứa giao hoả tốc.
 */
export function visibleDeliveryZones(lines: readonly { flowerLine?: boolean; foodLine?: boolean }[], cfg: { flowerZoneEnabled?: boolean } | null | undefined): DeliveryZone[] {
  return zonesInCart(lines).filter((z) => z !== 'flower' || cfg?.flowerZoneEnabled === true);
}
