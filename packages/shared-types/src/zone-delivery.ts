/**
 * Luật giao hàng của hai khu Thực phẩm (Chợ Deli) và Hoa tươi (La Vie Est Belle): phần thuần dùng chung cho API, Mini App và web.
 * Chủ chốt 09/12: cả hai khu CHỈ giao TP.HCM; Thực phẩm đặt hôm nay giao ngày mai; Hoa có giao hỏa tốc trong ngày. Không đọc đồng hồ, mạng, DB.
 */

/** Mã lỗi 400 khi giỏ có hàng của khu mà địa chỉ giao không thuộc TP.HCM; client dựa vào mã này để mời đổi địa chỉ. */
export const ZONE_HCM_ONLY_CODE = 'ZONE_HCM_ONLY';
export const ZONE_HCM_ONLY_LABEL = 'Chỉ giao TP.HCM';
export const FOOD_NEXT_DAY_LABEL = 'Đặt hôm nay, giao ngày mai';
export const FLOWER_SAME_DAY_LABEL = 'Giao hỏa tốc trong ngày';

export type DeliveryZone = 'food' | 'flower';

export const ZONE_LABEL: Readonly<Record<DeliveryZone, string>> = { food: 'Thực phẩm Chợ Deli', flower: 'Hoa tươi La Vie Est Belle' };

/** Mã tỉnh TP.HCM trong sổ địa chỉ (cũng gặp dạng `84_VN79`). */
export const HCM_PROVINCE_CODE = '79';

/** Địa chỉ thuộc TP.HCM: ưu tiên mã tỉnh khi có (không đoán theo tên), thiếu mã mới xét tên đã bỏ dấu. */
export function isHcmAddress(a: { provinceCode?: string | null; province?: string | null }): boolean {
  const code = (a.provinceCode ?? '').trim();
  if (code) return new RegExp(`(^|\\D)${HCM_PROVINCE_CODE}$`).test(code);
  const name = (a.province ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /^(thanh pho |tp ?)?(ho chi minh|hcm|hochiminh)( city)?$/.test(name) || name === 'sai gon';
}

/** Khu của một dòng giỏ theo cờ máy chủ gắn (dòng hoa theo gian hàng thật, dòng thực phẩm theo SKU Chợ Deli); null = hàng thường giao toàn quốc. */
export function zoneOfLine(line: { flowerLine?: boolean; foodLine?: boolean }): DeliveryZone | null {
  if (line.flowerLine) return 'flower';
  if (line.foodLine) return 'food';
  return null;
}

/** Các khu có hàng trong giỏ, theo thứ tự cố định (food rồi flower). */
export function zonesInCart(lines: readonly { flowerLine?: boolean; foodLine?: boolean }[]): DeliveryZone[] {
  const set = new Set<DeliveryZone>();
  for (const l of lines) {
    const z = zoneOfLine(l);
    if (z) set.add(z);
  }
  return (['food', 'flower'] as const).filter((z) => set.has(z));
}

/** Lời báo khi giao ngoài TP.HCM: nói rõ khu nào, và cách gỡ (đổi địa chỉ HCM, hoặc bỏ hàng khu đó, mua Gia dụng Xanh giao toàn quốc). */
export function zoneHcmOnlyMessage(zones: readonly DeliveryZone[]): string {
  const names = zones.map((z) => ZONE_LABEL[z]).join(' và ');
  return `${names} chỉ giao trong TP.HCM. Bạn chọn địa chỉ ở TP.HCM, hoặc bỏ hàng này khỏi giỏ để đặt hàng giao toàn quốc nhé.`;
}
