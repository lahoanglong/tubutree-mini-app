import { BadRequestException } from '@nestjs/common';
import { ZONE_HCM_ONLY_CODE, isHcmAddress, zoneHcmOnlyMessage, zonesInCart } from '@tubutree/shared-types';

/**
 * Thực phẩm Chợ Deli và Hoa La Vie Est Belle chỉ giao TP.HCM (chủ chốt 09/12). Máy chủ quyết định theo cờ dòng giỏ do chính nó gắn (gian hàng thật, SKU Chợ Deli),
 * không tin client. Giỏ không có hàng của hai khu này thì không kiểm gì. 400 mang `code` để màn thanh toán mời đổi địa chỉ thay vì chỉ hiện chữ.
 */
export function assertZoneHcmOnly(
  lines: readonly { flowerLine?: boolean; foodLine?: boolean }[],
  address: { provinceCode?: string | null; province?: string | null },
): void {
  const zones = zonesInCart(lines);
  if (zones.length === 0 || isHcmAddress(address)) return;
  throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: ZONE_HCM_ONLY_CODE, zones, message: zoneHcmOnlyMessage(zones) });
}
