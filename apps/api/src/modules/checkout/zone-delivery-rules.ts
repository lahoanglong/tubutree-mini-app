import { BadRequestException } from '@nestjs/common';
import { FLOWER_STOREFRONT_SLUG, ZONE_HCM_ONLY_CODE, ZONE_LABEL, isChodeliProduct, isHcmAddress, zoneHcmOnlyMessage, zonesInCart, type HcmAddressInput } from '@tubutree/shared-types';
import { ZONE_HCM_EXCLUDED_WARDS_KEY, ZONE_HCM_ONLY_ENABLED_KEY, hasValidExcludedWards } from '../catalog/zone-storefronts';
import { CHODELI_STOREFRONT_ID_KEY } from '../integrations/chodeli/chodeli-flags';

export interface ZoneHcmPolicy {
  enabled: boolean;
  excludedWards: readonly string[];
  /**
   * Danh sách phường loại có ít nhất một mã phường 84_VN79… hợp lệ. Mã tỉnh 79 gồm cả Bình Dương cũ và Bà Rịa-Vũng Tàu cũ; không có danh sách thì hàng rào không phân biệt được các phường đó
   * với TP.HCM cũ, nên đơn có hàng Thực phẩm/Hoa bị chặn (đóng khi không chắc), không để đặt được từ ngoài khu giao. Công tắc `zones.hcm_only_enabled` tắt thì không xét (chủ chủ động mở vùng giao).
   */
  wardsValid: boolean;
}

/** Đọc công tắc và danh sách phường loại. Cấu hình hỏng hay chưa có: luật BẬT, danh sách không hợp lệ (`wardsValid` false) nên đơn Thực phẩm/Hoa bị chặn, không giao nhầm. */
export async function loadZoneHcmPolicy(config: { get<T>(key: string, fallback?: T): Promise<T> } | undefined): Promise<ZoneHcmPolicy> {
  if (!config) return { enabled: true, excludedWards: [], wardsValid: false };
  const enabled = await config.get<unknown>(ZONE_HCM_ONLY_ENABLED_KEY, true);
  const wards = await config.get<unknown>(ZONE_HCM_EXCLUDED_WARDS_KEY, []);
  return {
    enabled: enabled !== false,
    excludedWards: Array.isArray(wards) ? wards.filter((w): w is string => typeof w === 'string' && w.trim() !== '') : [],
    wardsValid: hasValidExcludedWards(wards),
  };
}

/**
 * Thực phẩm Chợ Deli và Hoa La Vie Est Belle chỉ giao TP.HCM cũ (chủ chốt 09/12). Máy chủ quyết định theo cờ dòng giỏ do chính nó gắn (gian hàng thật, SKU Chợ Deli),
 * không tin client. Giỏ không có hàng của hai khu này thì không kiểm gì. 400 mang `code` để màn thanh toán mời đổi địa chỉ thay vì chỉ hiện chữ.
 */
export function assertZoneHcmOnly(
  lines: readonly { flowerLine?: boolean; foodLine?: boolean }[],
  address: HcmAddressInput,
  policy: ZoneHcmPolicy = { enabled: true, excludedWards: [], wardsValid: false },
): void {
  if (!policy.enabled) return;
  const zones = zonesInCart(lines);
  if (zones.length === 0) return;
  if (isHcmAddress(address, policy.excludedWards)) {
    if (policy.wardsValid) return;
    // Địa chỉ trông như TP.HCM nhưng chưa có danh sách phường loại: không chắc không phải Bình Dương/Vũng Tàu cũ. Đóng (R22 Opus), cùng mã để client mời đổi địa chỉ hoặc bỏ hàng.
    throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: ZONE_HCM_ONLY_CODE, zones, message: zoneUnavailableMessage(zones) });
  }
  throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: ZONE_HCM_ONLY_CODE, zones, message: zoneHcmOnlyMessage(zones) });
}

/** Lời báo khi hàng rào chưa đủ dữ liệu để xác nhận địa chỉ thuộc TP.HCM cũ (không đổ lỗi cho địa chỉ của khách). */
function zoneUnavailableMessage(zones: readonly string[]): string {
  const names = zones.map((z) => ZONE_LABEL[z as keyof typeof ZONE_LABEL]).join(' và ');
  return `${names} đang tạm chưa nhận đơn (đang cập nhật khu vực giao). Bạn bỏ hàng này khỏi giỏ để đặt hàng giao toàn quốc nhé.`;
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

interface OrderZoneDb {
  orderItem: { findMany(args: { where: { orderId: string }; select: { variationId: true } }): Promise<{ variationId: string }[]> };
  variation: {
    findMany(args: {
      where: { id: { in: string[] } };
      select: { sku: true; product: { select: { brand: true; storefrontId: true; storefront: { select: { slug: true } } } } };
    }): Promise<{ sku: string; product: { brand: string; storefrontId: string | null; storefront: { slug: string } | null } }[]>;
  };
}

/**
 * Cờ khu của các dòng một đơn ĐÃ ĐẶT (cùng luật nhận diện với giỏ: hoa theo gian hàng, thực phẩm theo SKU Chợ Deli/thương hiệu/gian hàng Chợ Deli), để các đường
 * sửa đơn sau khi đặt (khách tự sửa địa chỉ) áp lại luật chỉ giao TP.HCM trên địa chỉ mới.
 */
export async function zoneLinesOfOrder(
  prisma: OrderZoneDb,
  config: { get<T>(key: string, fallback?: T): Promise<T> } | undefined,
  orderId: string,
): Promise<{ flowerLine?: boolean; foodLine?: boolean }[]> {
  const items = await prisma.orderItem.findMany({ where: { orderId }, select: { variationId: true } });
  if (items.length === 0) return [];
  const vars = await prisma.variation.findMany({
    where: { id: { in: [...new Set(items.map((i) => i.variationId))] } },
    select: { sku: true, product: { select: { brand: true, storefrontId: true, storefront: { select: { slug: true } } } } },
  });
  const chodeliId = vars.some((v) => v.product.storefrontId) && config ? await config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '') : '';
  return vars.map((v) => ({
    ...(v.product.storefront?.slug === FLOWER_STOREFRONT_SLUG ? { flowerLine: true } : {}),
    ...(isChodeliProduct({ brand: v.product.brand, sku: v.sku }) || (typeof chodeliId === 'string' && chodeliId !== '' && v.product.storefrontId === chodeliId) ? { foodLine: true } : {}),
  }));
}
