import { BadRequestException } from '@nestjs/common';
import { FLOWER_STOREFRONT_SLUG, ZONE_HCM_ONLY_CODE, isChodeliProduct, isHcmAddress, zoneHcmOnlyMessage, zonesInCart, type HcmAddressInput } from '@tubutree/shared-types';
import { ZONE_HCM_EXCLUDED_WARDS_KEY, ZONE_HCM_ONLY_ENABLED_KEY } from '../catalog/zone-storefronts';
import { CHODELI_STOREFRONT_ID_KEY } from '../integrations/chodeli/chodeli-flags';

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
