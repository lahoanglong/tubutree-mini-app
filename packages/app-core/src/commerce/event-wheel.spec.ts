import { describe, expect, it } from 'vitest';
import type { WheelMission } from '../api/event-wheel';
import { WHEEL_THEMES, giftDaysLeft, giftShipLine, missionAction, missionGroups, welcomeMessage, wheelSlices, wheelStopAngle } from './event-wheel';

const contrastWithWhite = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 1.05 / (0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255) + 0.05);
};

const mission = (code: string, over: Partial<WheelMission> = {}): WheelMission => ({ code, title: code, url: null, reward: 1, done: 0, max: 1, progress: 0, target: 1, claimable: false, waitMs: null, ...over });

describe('vòng quay sự kiện', () => {
  it('mọi màu theme đạt 4,5:1 với chữ trắng', () => {
    for (const colors of Object.values(WHEEL_THEMES)) for (const c of colors) expect(contrastWithWhite(c), c).toBeGreaterThanOrEqual(4.5);
  });

  it.each([2, 3, 5, 7, 8])('%i múi: kim luôn dừng giữa múi trúng, quay tới ít nhất 5 vòng', (n) => {
    let angle = 0;
    for (let i = 0; i < n; i++) {
      const next = wheelStopAngle(angle, i, n);
      expect(next - angle).toBeGreaterThanOrEqual(1800);
      expect((next + wheelSlices(n)[i]!.angle) % 360).toBeCloseTo(0, 6);
      angle = next;
    }
  });

  it('xếp nhóm: Shopee, TikTok, Facebook/Zalo/YouTube, trong app, kênh còn lại thu gọn', () => {
    const groups = missionGroups(['FOLLOW_SHOPEE_PINEBOO', 'FOLLOW_TIKTOK_FUWA3E', 'FOLLOW_ZALO_FUWA3E', 'FOLLOW_LAZADA_FUWA3E', 'FOLLOW_X_TUBUTREE', 'DAILY_CHECKIN'].map((c) => mission(c)));
    expect(groups.map((g) => [g.title, g.collapsed, g.items.map((m) => m.code)])).toEqual([
      ['Shopee · Ưu tiên', false, ['FOLLOW_SHOPEE_PINEBOO']],
      ['TikTok', false, ['FOLLOW_TIKTOK_FUWA3E']],
      ['Facebook, Zalo, YouTube', false, ['FOLLOW_ZALO_FUWA3E']],
      ['Trên Tubu Tree', false, ['DAILY_CHECKIN']],
      ['Xem thêm kênh khác', true, ['FOLLOW_LAZADA_FUWA3E', 'FOLLOW_X_TUBUTREE']],
    ]);
  });

  it('nút nhiệm vụ kênh đi qua mở, chờ, nhận, đã nhận', () => {
    const m = mission('FOLLOW_SHOPEE_TUBUTREE');
    expect(missionAction(m, null)).toEqual({ kind: 'open', label: 'Mở & Follow' });
    expect(missionAction(m, 3200)).toEqual({ kind: 'wait', label: 'Chờ 4 giây' });
    expect(missionAction(m, 0)).toEqual({ kind: 'claim', label: 'Nhận +1 lượt' });
    expect(missionAction({ ...m, done: 1 }, 0)).toEqual({ kind: 'done', label: 'Đã nhận' });
  });

  it('nhiệm vụ trong app: chưa xong thì dẫn tới chỗ làm, xong thì nhận', () => {
    expect(missionAction(mission('REFER_FRIEND', { reward: 2, max: 3 }), null)).toEqual({ kind: 'go', label: 'Mời bạn', to: 'invite' });
    expect(missionAction(mission('ORDER_199K', { reward: 2, claimable: true }), null)).toEqual({ kind: 'claim', label: 'Nhận +2 lượt' });
  });

  it('câu chào 3 lượt Giáng Sinh đúng chữ chủ chốt', () => {
    expect(welcomeMessage(3, 'christmas')).toBe('Chào mừng! Bạn nhận ngay 3 lượt quay Giáng Sinh miễn phí');
    expect(welcomeMessage(3, 'tet')).toBe('Chào mừng! Bạn nhận ngay 3 lượt quay miễn phí');
  });

  it('đếm ngược túi quà', () => {
    const now = Date.parse('2026-12-20T00:00:00Z');
    expect(giftDaysLeft('2026-12-27T00:00:00Z', now)).toBe('Còn 7 ngày để nhận');
    expect(giftDaysLeft('2026-12-20T05:30:00Z', now)).toBe('Còn 5 giờ để nhận');
    expect(giftDaysLeft('2026-12-19T00:00:00Z', now)).toBe('Đã hết hạn');
  });

  it('dòng miễn phí giao của quà 0đ', () => {
    const fmt = (n: number) => `${n}đ`;
    const gift = { freeshipThresholdVnd: 199_000, flatFee: 19_000, themeKey: 'christmas' };
    expect(giftShipLine(150_000, gift, fmt)).toBe('Mua thêm 49000đ để được MIỄN PHÍ SHIP 19000đ cho món quà Giáng Sinh của bạn!');
    expect(giftShipLine(199_000, gift, fmt)).toBe('Đã MIỄN PHÍ SHIP cho món quà Giáng Sinh của bạn.');
  });
});
