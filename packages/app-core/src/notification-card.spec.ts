import { describe, expect, it } from 'vitest';
import { notificationCardView } from './notification-card';

describe('notificationCardView', () => {
  it('không có card, hoặc không phải object: null', () => {
    expect(notificationCardView(undefined)).toBeNull();
    expect(notificationCardView(null)).toBeNull();
    expect(notificationCardView('x')).toBeNull();
    expect(notificationCardView([])).toBeNull();
  });

  it('thiếu kind/state/title hợp lệ: null', () => {
    expect(notificationCardView({ kind: 'points', state: 'credited' })).toBeNull();
    expect(notificationCardView({ kind: 'other', state: 'x', title: 'T' })).toBeNull();
    expect(notificationCardView({ kind: 'points', state: 'x', title: '' })).toBeNull();
  });

  it('thẻ điểm: số điểm là con số lớn, chi tiết rỗng', () => {
    expect(notificationCardView({ kind: 'points', state: 'credited', title: 'Điểm Xanh đã vào tài khoản', points: '1.200' })).toEqual({
      kind: 'points',
      state: 'credited',
      title: 'Điểm Xanh đã vào tài khoản',
      figure: '1.200 điểm',
      detail: null,
    });
  });

  it('thẻ điểm đang chờ: ngày dự kiến đổi sang dd/mm/yyyy', () => {
    const v = notificationCardView({ kind: 'points', state: 'pending', title: 'Điểm Xanh đang chờ cộng', points: '300', expectedDate: '2026-12-09' });
    expect(v?.detail).toBe('Dự kiến cộng ngày 09/12/2026');
  });

  it('thẻ điểm sắp hết hạn: số ngày và ngày hết hạn', () => {
    expect(notificationCardView({ kind: 'points', state: 'expiring', title: 'T', points: '50', days: '7', date: '12/12/2026' })?.detail).toBe('Trong 7 ngày tới, sớm nhất hết hạn 12/12/2026');
    expect(notificationCardView({ kind: 'points', state: 'expiring', title: 'T', points: '50', days: '7' })?.detail).toBe('Trong 7 ngày tới');
    expect(notificationCardView({ kind: 'points', state: 'expiring', title: 'T', points: '50', date: '12/12/2026' })?.detail).toBe('Sớm nhất hết hạn 12/12/2026');
  });

  it('thẻ đơn: mã đơn là con số lớn', () => {
    expect(notificationCardView({ kind: 'order', state: 'packed', title: 'Đơn đã đóng gói', orderCode: 'TT1234' })).toEqual({
      kind: 'order',
      state: 'packed',
      title: 'Đơn đã đóng gói',
      figure: 'Đơn TT1234',
      detail: null,
    });
  });

  it('thẻ điểm thiếu số điểm, thẻ đơn thiếu mã: null (rơi về DOM cũ)', () => {
    expect(notificationCardView({ kind: 'points', state: 'credited', title: 'T' })).toBeNull();
    expect(notificationCardView({ kind: 'order', state: 'packed', title: 'T' })).toBeNull();
  });

  it('giá trị sai khuôn bị bỏ, không vẽ chuỗi lạ', () => {
    expect(notificationCardView({ kind: 'points', state: 'credited', title: 'T', points: '<b>9</b>' })).toBeNull();
    expect(notificationCardView({ kind: 'points', state: 'pending', title: 'T', points: '5', expectedDate: 'mai' })?.detail).toBeNull();
    expect(notificationCardView({ kind: 'order', state: 'packed', title: 'T', orderCode: 'a b' })).toBeNull();
  });

  it('không đọc khoá lạ (tên, địa chỉ)', () => {
    const v = notificationCardView({ kind: 'points', state: 'credited', title: 'T', points: '5', name: 'Nguyễn A', address: 'x' });
    expect(JSON.stringify(v)).not.toContain('Nguyễn');
    expect(JSON.stringify(v)).not.toContain('address');
  });
});
