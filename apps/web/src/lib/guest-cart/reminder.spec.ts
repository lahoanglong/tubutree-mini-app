// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import type { GuestCartLine } from './store';
import { GUEST_CART_REMINDER_AFTER_MS, GUEST_CART_REMINDER_HIDE_MS, GUEST_CART_REMINDER_KEY, guestCartReminderDue, guestCartReminderOn, hideGuestCartReminder, reminderHidden, trackReminderOrder, trackReminderShown } from './reminder';

const { track, once } = vi.hoisted(() => ({ track: vi.fn(), once: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackPurchase: track, trackOncePerSession: once }));

const NOW = Date.UTC(2026, 11, 23, 5);
const line = (ago: number): GuestCartLine => ({ variationId: `v${ago}`, slug: 'sp', quantity: 1, addedAt: NOW - ago });

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('nhắc giỏ khách quay lại', () => {
  it('chỉ nhắc khi có món thêm từ HƠN 30 phút trước; một món cũ là đủ', () => {
    expect(GUEST_CART_REMINDER_AFTER_MS).toBe(30 * 60_000);
    expect(guestCartReminderDue([], NOW)).toBe(false);
    expect(guestCartReminderDue([line(0), line(GUEST_CART_REMINDER_AFTER_MS)], NOW)).toBe(false);
    expect(guestCartReminderDue([line(0), line(GUEST_CART_REMINDER_AFTER_MS + 1)], NOW)).toBe(true);
  });

  it('ẩn đúng 7 ngày; dữ liệu hỏng hay mốc xa hơn 7 ngày (đồng hồ máy bị vặn) thì coi như chưa ẩn', () => {
    expect(reminderHidden(NOW)).toBe(false);
    hideGuestCartReminder(NOW);
    expect(GUEST_CART_REMINDER_HIDE_MS).toBe(7 * 86_400_000);
    expect(reminderHidden(NOW + GUEST_CART_REMINDER_HIDE_MS - 1)).toBe(true);
    expect(reminderHidden(NOW + GUEST_CART_REMINDER_HIDE_MS)).toBe(false);
    for (const raw of ['abc', '{}', String(NOW + GUEST_CART_REMINDER_HIDE_MS + 60_000)]) {
      localStorage.setItem(GUEST_CART_REMINDER_KEY, raw);
      expect(reminderHidden(NOW), raw).toBe(false);
    }
  });

  it('trình duyệt chặn bộ nhớ: không ném', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('chặn');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('chặn');
    });
    expect(() => hideGuestCartReminder(NOW)).not.toThrow();
    expect(reminderHidden(NOW)).toBe(false);
  });

  it('đặt hàng sau khi thấy dòng nhắc: ghi một lần rồi thôi; chưa thấy dòng nhắc thì không ghi', () => {
    trackReminderOrder();
    expect(once).not.toHaveBeenCalled();
    trackReminderShown();
    trackReminderOrder();
    trackReminderOrder();
    // Cả hai đi qua trackOncePerSession với khoá riêng: nhiều đơn trong một phiên vẫn tính một, tỉ lệ không vượt 100%.
    expect(once.mock.calls).toEqual([
      ['guest_cart_reminder', 'guest_cart_reminder', { action: 'shown' }],
      ['guest_cart_reminder_ordered', 'guest_cart_reminder', { action: 'ordered' }],
    ]);
  });

  it('cần cả cờ nhắc lẫn cờ giỏ khách (tắt giỏ khách thì /gio-hang là tường đăng nhập)', () => {
    const on = (c: object) => guestCartReminderOn(c as PublicConfig);
    expect(on({ webGuestCartEnabled: true, guestCartReminderEnabled: true })).toBe(true);
    expect(on({ webGuestCartEnabled: true })).toBe(false);
    expect(on({ guestCartReminderEnabled: true })).toBe(false);
    expect(on({ webGuestCartEnabled: true, guestCartReminderEnabled: 'true' })).toBe(false);
    expect(guestCartReminderOn(undefined)).toBe(false);
  });
});
