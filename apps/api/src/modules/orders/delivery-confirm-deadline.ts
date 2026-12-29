import { FLOWER_LEAD_MINUTES, FOOD_CUTOFF_DEFAULT } from '@tubutree/shared-types';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Khách đặt sát giờ chốt vẫn còn chừng này để bấm xác nhận trong Zalo. */
const CONFIRM_GRACE_MS = 10 * 60_000;
const DAY_MS = 86_400_000;

const vnTime = (date: string, time: string): number => Date.parse(`${date}T${time}:00+07:00`);
const field = (o: unknown, key: string): unknown => (o && typeof o === 'object' ? (o as Record<string, unknown>)[key] : undefined);

/** Giờ chốt của đơn Thực phẩm: tối hôm trước ngày giao, theo `food.date` và `food.cutoff` máy chủ ghi lúc đặt. Đơn không có ngày giao thì null. */
export function foodCutoffAt(shippingAddress: unknown): Date | null {
  const food = field(shippingAddress, 'food');
  const date = field(food, 'date');
  const cutoff = field(food, 'cutoff');
  if (typeof date !== 'string' || !YMD.test(date)) return null;
  const at = vnTime(date, typeof cutoff === 'string' && HHMM.test(cutoff) ? cutoff : FOOD_CUTOFF_DEFAULT) - DAY_MS;
  return Number.isFinite(at) ? new Date(at) : null;
}

/** Hạn đặt của khung giờ giao hoa: trước giờ bắt đầu khung FLOWER_LEAD_MINUTES, cùng luật với `flowerSlotAvailable`. */
function flowerCutoffAt(shippingAddress: unknown): Date | null {
  const delivery = field(field(shippingAddress, 'flower'), 'delivery');
  const date = field(delivery, 'date');
  const slot = field(delivery, 'slot');
  const start = typeof slot === 'string' ? slot.slice(0, 5) : '';
  if (typeof date !== 'string' || !YMD.test(date) || !HHMM.test(start)) return null;
  const at = vnTime(date, start) - FLOWER_LEAD_MINUTES * 60_000;
  return Number.isFinite(at) ? new Date(at) : null;
}

/**
 * Đơn COD chờ xác nhận trong Zalo có ngày giao chỉ được xác nhận tới mốc này: xác nhận sau đó là chốt một ngày giao nơi bán không còn nhận.
 * Null khi đơn không có ngày giao.
 */
export function deliveryConfirmDeadline(shippingAddress: unknown): Date | null {
  const cutoffs = [foodCutoffAt(shippingAddress), flowerCutoffAt(shippingAddress)].filter((d): d is Date => d !== null);
  return cutoffs.length === 0 ? null : new Date(Math.min(...cutoffs.map((d) => d.getTime())) + CONFIRM_GRACE_MS);
}

export function isDeliveryConfirmOver(shippingAddress: unknown, now: Date): boolean {
  const deadline = deliveryConfirmDeadline(shippingAddress);
  return deadline !== null && deadline.getTime() <= now.getTime();
}
