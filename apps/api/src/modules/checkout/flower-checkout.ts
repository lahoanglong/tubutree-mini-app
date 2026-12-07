import { BadRequestException } from '@nestjs/common';
import { FLOWER_ZONE_FLAG, validateFlowerOrder, type FlowerOrderInput, type FlowerOrderValue } from '@tubutree/shared-types';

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
  const r = validateFlowerOrder(input, deps.now);
  if (!r.ok) throw new BadRequestException(Object.values(r.errors)[0] ?? FLOWER_FIELDS_MISSING);
  return { index, value: r.value };
}
