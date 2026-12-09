import { BadRequestException } from '@nestjs/common';
import { ZONE_HCM_ONLY_CODE, isHcmAddress, zoneHcmOnlyMessage, zonesInCart, type HcmAddressInput } from '@tubutree/shared-types';
import { ZONE_HCM_EXCLUDED_WARDS_KEY, ZONE_HCM_ONLY_ENABLED_KEY } from '../catalog/zone-storefronts';

export interface ZoneHcmPolicy {
  enabled: boolean;
  excludedWards: readonly string[];
}

/** Đọc công tắc và danh sách phường loại. Cấu hình hỏng hay chưa có: luật BẬT, không loại phường nào (an toàn: chặn thay vì giao nhầm). */
export async function loadZoneHcmPolicy(config: { get<T>(key: string, fallback?: T): Promise<T> } | undefined): Promise<ZoneHcmPolicy> {
  if (!config) return { enabled: true, excludedWards: [] };
  const enabled = await config.get<unknown>(ZONE_HCM_ONLY_ENABLED_KEY, true);
  const wards = await config.get<unknown>(ZONE_HCM_EXCLUDED_WARDS_KEY, []);
  return {
    enabled: enabled !== false,
    excludedWards: Array.isArray(wards) ? wards.filter((w): w is string => typeof w === 'string' && w.trim() !== '') : [],
  };
}

/**
 * Thực phẩm Chợ Deli và Hoa La Vie Est Belle chỉ giao TP.HCM cũ (chủ chốt 09/12). Máy chủ quyết định theo cờ dòng giỏ do chính nó gắn (gian hàng thật, SKU Chợ Deli),
 * không tin client. Giỏ không có hàng của hai khu này thì không kiểm gì. 400 mang `code` để màn thanh toán mời đổi địa chỉ thay vì chỉ hiện chữ.
 */
export function assertZoneHcmOnly(
  lines: readonly { flowerLine?: boolean; foodLine?: boolean }[],
  address: HcmAddressInput,
  policy: ZoneHcmPolicy = { enabled: true, excludedWards: [] },
): void {
  if (!policy.enabled) return;
  const zones = zonesInCart(lines);
  if (zones.length === 0 || isHcmAddress(address, policy.excludedWards)) return;
  throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: ZONE_HCM_ONLY_CODE, zones, message: zoneHcmOnlyMessage(zones) });
}

export interface ZoneHcmHint {
  code: typeof ZONE_HCM_ONLY_CODE;
  zones: string[];
  message: string;
}

/** Lỗi 400 của `assertZoneHcmOnly` → gợi ý cho trang giỏ; lỗi khác → null (ném tiếp). */
export function zoneHcmHintOf(err: unknown): ZoneHcmHint | null {
  if (!(err instanceof BadRequestException)) return null;
  const body = err.getResponse() as { code?: unknown; zones?: unknown; message?: unknown };
  if (body?.code !== ZONE_HCM_ONLY_CODE || !Array.isArray(body.zones) || typeof body.message !== 'string') return null;
  return { code: ZONE_HCM_ONLY_CODE, zones: body.zones.map(String), message: body.message };
}
