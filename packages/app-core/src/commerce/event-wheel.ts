import type { EventGift, WheelMission } from '../api/event-wheel';

/** Góc quay mới để giữa múi `index` dừng dưới kim ở 12 giờ, luôn quay tới ít nhất 5 vòng từ góc hiện tại. */
export function wheelStopAngle(current: number, index: number, n: number): number {
  const target = 360 - (index + 0.5) * (360 / n);
  const base = current + 5 * 360;
  return base + ((((target - base) % 360) + 360) % 360);
}

export const WHEEL_SPIN_MS = 4200;
export const WHEEL_EASING = 'cubic-bezier(.17,.67,.12,.99)';

export function newSpinKey(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Nút của nhiệm vụ tại thời điểm vẽ: máy chủ trả nút nhận, còn trong thời gian chờ thì hiện đếm ngược. */
export function missionNow(m: WheelMission, elapsedMs: number): { kind: WheelMission['kind'] | 'wait'; label: string } {
  const left = (m.waitMs ?? 0) - elapsedMs;
  return m.kind === 'claim' && left > 0 ? { kind: 'wait', label: `Chờ ${Math.ceil(left / 1000)} giây` } : m;
}

/** Dòng dưới món quà 0đ ở giỏ và thanh toán: còn thiếu bao nhiêu để miễn phí giao. */
export function giftShipLine(subtotal: number, gift: Pick<EventGift, 'freeshipThresholdVnd' | 'flatFee' | 'freeLine' | 'moreLine'>, fmt: (vnd: number) => string): string {
  const short = gift.freeshipThresholdVnd - subtotal;
  return short > 0 ? gift.moreLine.replace('{0}', fmt(short)) : gift.freeLine;
}

/** Chữ trên múi: dọc bán kính, đầu chữ về phía vành. Múi nửa trái xoay thêm 180° để chữ không lộn đầu. */
export function wheelLabelPlacement(sliceAngle: number): { transform: string; anchor: 'start' | 'end' } {
  const a = sliceAngle - 90;
  return Math.cos((a * Math.PI) / 180) < -1e-9
    ? { transform: `rotate(${a + 180}) translate(-91)`, anchor: 'start' }
    : { transform: `rotate(${a}) translate(91)`, anchor: 'end' };
}
