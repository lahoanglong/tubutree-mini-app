import { describe, expect, it } from 'vitest';
import type { WheelMission } from '../api/event-wheel';
import { giftShipLine, isNeedZaloError, missionNow, wheelAttributionFrom, wheelCopy, wheelEnded, wheelLabelPlacement, wheelOver, wheelRecheckDelay, wheelStopAngle } from './event-wheel';

const mission = (over: Partial<WheelMission>): WheelMission => ({ code: 'FOLLOW_SHOPEE_TUBUTREE', title: 'x', url: null, sub: '+1 lượt', kind: 'claim', label: 'Nhận +1 lượt', waitMs: 5000, ...over });

describe('sự kiện hết giờ', () => {
  const ev = { open: true, startsAt: '2026-12-20T00:00:00+07:00', endsAt: '2026-12-31T23:59:00+07:00' };
  const end = Date.parse(ev.endsAt);

  it('máy chủ còn mở thì chưa đóng dù điện thoại chạy nhanh; máy chủ đã đóng thì đóng dù điện thoại chạy chậm; chưa tới giờ mở thì không phải đã đóng', () => {
    expect(wheelOver(ev, end + 300_000)).toBe(false);
    expect(wheelOver({ ...ev, open: false }, end)).toBe(true);
    expect(wheelOver({ ...ev, open: false }, end - 300_000)).toBe(true);
    expect(wheelOver({ ...ev, open: false }, Date.parse(ev.startsAt) - 1)).toBe(false);
  });

  it('màn để qua đêm: hỏi lại ngay sau 00:00 giờ VN để nút Điểm danh mở lại', () => {
    expect(wheelRecheckDelay(ev, Date.parse('2026-12-28T22:00:00+07:00'))).toBe(2 * 3_600_000 + 5000);
    expect(wheelRecheckDelay(ev, Date.parse('2026-12-28T00:00:00+07:00'))).toBe(86_400_000 + 5000);
  });

  it('hẹn hỏi lại: ngay sau giờ kết thúc, quá giờ mà còn mở thì mỗi phút, đã đóng thì thôi', () => {
    expect(wheelRecheckDelay(ev, end - 1000)).toBe(1050);
    expect(wheelRecheckDelay(ev, end)).toBe(60_000);
    expect(wheelRecheckDelay({ ...ev, open: false }, end)).toBeNull();  });
});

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
    const gift = { freeshipThresholdVnd: 199_000, flatFee: 19_000, freeLine: 'Đơn đã được miễn phí giao', moreLine: 'Mua thêm {0} để được miễn phí giao' };
    expect(giftShipLine(150_000, gift, fmt)).toBe('Mua thêm 49000đ để được miễn phí giao');
    expect(giftShipLine(199_000, gift, fmt)).toBe('Đơn đã được miễn phí giao');
  });

  it('chữ múi: nửa phải giữ nguyên, nửa trái xoay thêm 180° để không lộn đầu', () => {
    expect(wheelLabelPlacement(90)).toEqual({ transform: 'rotate(0) translate(91)', anchor: 'end' });
    expect(wheelLabelPlacement(45)).toEqual({ transform: 'rotate(-45) translate(91)', anchor: 'end' });
    expect(wheelLabelPlacement(270)).toEqual({ transform: 'rotate(360) translate(-91)', anchor: 'start' });
    expect(wheelLabelPlacement(315)).toEqual({ transform: 'rotate(405) translate(-91)', anchor: 'start' });
  });
});

describe('chữ trang quay (bản nháp 20/12 phần 2f)', () => {
  const ev = { title: 'Vòng quay Giáng sinh Xanh 2026', endsAt: '2026-12-31T17:00:00.000Z', welcomeTickets: 3, giftClaimExpireDays: 7 };

  it('khách chưa đăng nhập và khách thiếu SĐT', () => {
    expect(wheelCopy.guest(ev)).toBe('Đăng nhập để nhận 3 lượt quay miễn phí.');
    expect(wheelCopy.guest({ ...ev, welcomeTickets: undefined })).toBe('Đăng nhập để nhận lượt quay miễn phí.');
    expect(wheelCopy.needPhone(ev)).toBe(
      'Để nhận 3 lượt quay, bạn cần thêm số điện thoại vào tài khoản. Mỗi số điện thoại được quay 3 lượt và nhận tối đa 1 quà hiện vật.',
    );
    expect(wheelCopy.addPhone).toBe('Thêm số điện thoại');
  });

  it('hết lượt mà mai còn điểm danh được: mời mai quay lại, không chào tạm biệt; ngày cuối thì cảm ơn', () => {
    const daily = { ...ev, dailyCheckin: true };
    expect(wheelCopy.outOfTickets(daily, Date.parse('2026-12-30T23:59:00+07:00'))).toBe(
      'Bạn đã dùng hết lượt hôm nay. Mai điểm danh để có thêm 1 lượt nhé! Quà và mã của bạn nằm trong Túi quà.',
    );
    expect(wheelCopy.outOfTickets(daily, Date.parse('2026-12-31T00:00:00+07:00'))).toContain('Cảm ơn bạn đã tham gia!');
  });

  it('hết lượt, mở rương, kết thúc (ngày cuối theo giờ VN)', () => {
    expect(wheelCopy.outOfTickets(ev, Date.parse('2026-12-25T10:00:00+07:00'))).toBe('Bạn đã dùng hết 3 lượt quay. Cảm ơn bạn đã tham gia! Quà và mã của bạn nằm trong Túi quà.');
    expect(wheelCopy.chestReady(3, 'Rương Bạc')).toBe('Bạn đã quay đủ 3 lượt! Mở Rương Bạc để nhận thêm một món quà nhỏ.');
    expect(wheelCopy.ended(ev)).toBe(
      'Vòng quay Giáng sinh Xanh 2026 đã kết thúc ngày 31/12. Quà đã trúng vẫn giữ đủ 7 ngày, mã giảm giá vẫn dùng được tới hạn ghi trên mã.',
    );
  });

  it('vòng quay đóng mà khách còn quà: nói rõ vẫn nhận được', () => {
    expect(wheelCopy.giftsOnly).toBe('Vòng quay đã đóng. Quà còn hạn vẫn giao kèm đơn của bạn với giá 0đ.');
  });

  it('đã hết hay chưa mở: so với endsAt', () => {
    expect(wheelEnded(ev, Date.parse('2027-01-01T00:00:00+07:00'))).toBe(true);
    expect(wheelEnded(ev, Date.parse('2026-12-31T23:59:00+07:00'))).toBe(false);
  });
});

describe('lỗi đòi nối Zalo', () => {
  it('nhận ra ở cả hai kiểu lỗi: web (code trên lỗi) và Mini App (code trong thân phản hồi)', () => {
    expect(isNeedZaloError(Object.assign(new Error('x'), { code: 'NEED_ZALO' }))).toBe(true);
    expect(isNeedZaloError(Object.assign(new Error('x'), { code: 'ERR_BAD_REQUEST', response: { status: 400, data: { code: 'NEED_ZALO' } } }))).toBe(true);
  });

  it.each([null, undefined, 'NEED_ZALO', new Error('NEED_ZALO'), { code: 'OTHER' }, { response: { data: null } }])('không nhận nhầm %j', (e) => {
    expect(isNeedZaloError(e)).toBe(false);
  });
});

describe('nguồn mời của trang quay', () => {
  it('đọc src/utm/ref từ link, bỏ giá trị bẩn, thiếu nguồn thì null', () => {
    expect(wheelAttributionFrom(new URLSearchParams('src=zalo-ban-be&utm_campaign=xmas-wheel-2026&utm_medium=tin-nhan&ref=ABC12'))).toEqual({
      source: 'zalo-ban-be',
      campaign: 'xmas-wheel-2026',
      medium: 'tin-nhan',
      ref: 'ABC12',
    });
    expect(wheelAttributionFrom(new URLSearchParams('utm_source=Facebook'))).toEqual({ source: 'facebook' });
    expect(wheelAttributionFrom(new URLSearchParams('src=<script>&ref=a b'))).toBeNull();
    expect(wheelAttributionFrom(new URLSearchParams(''))).toBeNull();
  });
});
