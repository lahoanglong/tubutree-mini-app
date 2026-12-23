import { BadRequestException } from '@nestjs/common';
import { FLOWER_ZONE_FLAG, normalizeFlowerInput, parseStoredFlower, storedFlowerOf, validateFlowerOrder, type FlowerOrderInput, type FlowerOrderValue } from '@tubutree/shared-types';
import { zoneDaysOffOf } from '../catalog/zone-storefronts';

/** Kiện hàng tối thiểu để tìm kiện hoa (cùng dạng `CheckoutShipment.fulfiller`). */
export interface FlowerShipmentLike {
  fulfiller: { kind: 'TUBU' | 'MERCHANT' | 'UNAVAILABLE'; storefrontId: string | null };
}

export interface FlowerCheckoutDeps {
  config: { get<T>(key: string, fallback?: T): Promise<T> } | undefined;
  /** Mã gian hàng La Vie Est Belle (null nếu chưa tạo). Chỉ được gọi khi đơn có kiện đối tác. */
  flowerStorefrontId: () => Promise<string | null>;
  now?: Date;
}

export const FLOWER_FIELDS_MISSING = 'Đơn hoa cần tên và số điện thoại người nhận, ngày giao và khung giờ giao hoa.';
export const FLOWER_NOT_APPLICABLE = 'Thông tin giao hoa chỉ dùng cho đơn có hoa của La Vie Est Belle. Bạn bỏ phần này để đặt đơn nhé.';
export const FLOWER_ZONE_CLOSED = 'Khu hoa chưa mở. Bạn bỏ hoa khỏi giỏ để đặt đơn nhé.';

/**
 * Tìm kiện hoa trong lần đặt và kiểm thông tin giao hoa. Máy chủ quyết định theo GIAN HÀNG thật của kiện (không tin client):
 * - có kiện hoa: cờ `zones.flower_enabled` phải bật và client phải gửi đủ ô hợp lệ, không thì 400;
 * - không có kiện hoa mà client gửi thông tin hoa: 400 (khách không được tin là đơn có hoa).
 * Trả null khi không có kiện hoa. Không đụng DB khi đơn không có kiện đối tác.
 */
export async function resolveFlowerShipment(
  input: FlowerOrderInput | undefined,
  shipments: readonly FlowerShipmentLike[],
  deps: FlowerCheckoutDeps,
): Promise<{ index: number; value: FlowerOrderValue } | null> {
  const merchantIds = shipments.some((s) => s.fulfiller.kind === 'MERCHANT');
  const flowerId = merchantIds ? await deps.flowerStorefrontId() : null;
  const index = flowerId ? shipments.findIndex((s) => s.fulfiller.kind === 'MERCHANT' && s.fulfiller.storefrontId === flowerId) : -1;
  if (index < 0) {
    if (input) throw new BadRequestException(FLOWER_NOT_APPLICABLE);
    return null;
  }
  if (!deps.config || (await deps.config.get<unknown>(FLOWER_ZONE_FLAG, false)) !== true) throw new BadRequestException(FLOWER_ZONE_CLOSED);
  if (!input) throw new BadRequestException(FLOWER_FIELDS_MISSING);
  const r = validateFlowerOrder(input, deps.now, (await zoneDaysOffOf(deps.config)).flower);
  if (!r.ok) throw new BadRequestException(Object.values(r.errors)[0] ?? FLOWER_FIELDS_MISSING);
  return { index, value: r.value };
}

/**
 * Lần gửi lại có cùng phần hoa với đơn đã đặt không (so `shippingAddress.flower` đã lưu với `dto.flower` đã chuẩn hoá, KHÔNG xét cửa sổ giao: khung giờ có thể
 * đã qua lúc gửi lại). Đơn không mang `flower` thì không có gì để so (đơn chính không phải kiện hoa): true.
 */
export function flowerMatchesPlaced(placedShippingAddress: unknown, input: FlowerOrderInput | null | undefined): boolean {
  const placed = placedShippingAddress && typeof placedShippingAddress === 'object' ? (placedShippingAddress as Record<string, unknown>) : null;
  if (!placed || !('flower' in placed)) return true;
  const stored = parseStoredFlower(placed);
  const sent = normalizeFlowerInput(input);
  if (!stored || !sent) return false;
  return JSON.stringify(stored) === JSON.stringify(storedFlowerOf(sent));
}

/** Bỏ khoá `flower` khỏi địa chỉ đã lưu để so với ảnh chụp địa chỉ của sổ địa chỉ (ảnh chụp không có khoá này). */
export function withoutFlower(shippingAddress: unknown): unknown {
  if (!shippingAddress || typeof shippingAddress !== 'object' || Array.isArray(shippingAddress)) return shippingAddress;
  // `food` (ngày giao D+1 do máy chủ tính lúc đặt) cũng không thuộc ảnh chụp địa chỉ của sổ địa chỉ.
  const { flower: _flower, food: _food, ...rest } = shippingAddress as Record<string, unknown>;
  return rest;
}
