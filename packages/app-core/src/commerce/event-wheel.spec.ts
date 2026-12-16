import { describe, expect, it } from 'vitest';
import type { WheelMission } from '../api/event-wheel';
import { giftShipLine, missionNow, wheelStopAngle } from './event-wheel';

const mission = (over: Partial<WheelMission>): WheelMission => ({ code: 'FOLLOW_SHOPEE_TUBUTREE', title: 'x', url: null, sub: '+1 lượt', kind: 'claim', label: 'Nhận +1 lượt', waitMs: 5000, ...over });

describe('vòng quay sự kiện', () => {
  it.each([2, 3, 5, 7, 8])('%i múi: kim luôn dừng giữa múi trúng, quay tới ít nhất 5 vòng', (n) => {
    let angle = 0;
    for (let i = 0; i < n; i++) {
      const next = wheelStopAngle(angle, i, n);
      expect(next - angle).toBeGreaterThanOrEqual(1800);
      expect((next + (i + 0.5) * (360 / n)) % 360).toBeCloseTo(0, 6);
      angle = next;
    }
  });

  it('nút nhiệm vụ kênh: còn chờ thì đếm ngược, hết chờ thì nhận', () => {
    expect(missionNow(mission({}), 1800)).toEqual({ kind: 'wait', label: 'Chờ 4 giây' });
    expect(missionNow(mission({}), 5000)).toMatchObject({ kind: 'claim', label: 'Nhận +1 lượt' });
    expect(missionNow(mission({ kind: 'open', label: 'Mở & Follow', waitMs: null }), 0)).toMatchObject({ kind: 'open' });
    expect(missionNow(mission({ kind: 'done', label: 'Đã nhận' }), 0)).toMatchObject({ kind: 'done' });
  });

  it('dòng miễn phí giao của quà 0đ', () => {
    const fmt = (n: number) => `${n}đ`;
    const gift = { freeshipThresholdVnd: 199_000, flatFee: 19_000, freeLine: 'Đã MIỄN PHÍ SHIP cho món quà Giáng Sinh của bạn.', moreLine: 'Mua thêm {0} để được MIỄN PHÍ SHIP {1} cho món quà Giáng Sinh của bạn!' };
    expect(giftShipLine(150_000, gift, fmt)).toBe('Mua thêm 49000đ để được MIỄN PHÍ SHIP 19000đ cho món quà Giáng Sinh của bạn!');
    expect(giftShipLine(199_000, gift, fmt)).toBe('Đã MIỄN PHÍ SHIP cho món quà Giáng Sinh của bạn.');
  });
});
