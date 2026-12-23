'use client';

import { useMemo, useState } from 'react';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { trackOncePerSession } from '@/lib/analytics';
import { guestCartOn } from './flag';
import type { GuestCartLine } from './store';
import { useGuestCartLines } from './use-guest-cart';

/**
 * Nhắc khách chưa đăng nhập về giỏ còn bỏ dở khi họ quay lại Trang chủ (cờ `web.guest_cart_reminder_enabled`). Giỏ và lựa chọn ẩn chỉ nằm trong
 * localStorage của máy. Tệp này nằm trong JS lần đầu của Trang chủ nên chỉ xét "có nhắc không"; phần lấy giá và vẽ tải riêng.
 */
export const GUEST_CART_REMINDER_AFTER_MS = 30 * 60_000;
export const GUEST_CART_REMINDER_HIDE_MS = 7 * 24 * 3_600_000;
/** Mốc (ms) mà tới đó dòng nhắc còn ẩn. */
export const GUEST_CART_REMINDER_KEY = 'tubu.guestCartReminder.v1';

export function guestCartReminderOn(cfg: PublicConfig | undefined): boolean {
  return cfg?.guestCartReminderEnabled === true && guestCartOn(cfg);
}

export function guestCartReminderDue(lines: readonly GuestCartLine[], now: number): boolean {
  return lines.some((l) => now - l.addedAt > GUEST_CART_REMINDER_AFTER_MS);
}

export function reminderHidden(now: number = Date.now()): boolean {
  try {
    const until = Number(window.localStorage.getItem(GUEST_CART_REMINDER_KEY));
    // Mốc xa hơn 7 ngày chỉ có khi đồng hồ máy bị vặn lùi hoặc dữ liệu hỏng: không để nó ẩn mãi.
    return until > now && until <= now + GUEST_CART_REMINDER_HIDE_MS;
  } catch {
    return false;
  }
}

export function hideGuestCartReminder(now: number = Date.now()): void {
  try {
    window.localStorage.setItem(GUEST_CART_REMINDER_KEY, String(now + GUEST_CART_REMINDER_HIDE_MS));
  } catch {
    /* bộ nhớ bị chặn: chỉ ẩn trong lần mở này */
  }
}

/** Lần duyệt này (tab này) đã thấy dòng nhắc. Đơn của khách chưa đăng nhập ghi ở máy chủ không mang mã phiên, nên chỉ trình duyệt nối được hai việc. */
const SEEN_KEY = 'tubu.guestCartReminder.seen';

export function trackReminderShown(): void {
  try {
    window.sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    /* bộ nhớ bị chặn: đơn sau đó không tính cho dòng nhắc */
  }
  trackOncePerSession('guest_cart_reminder', 'guest_cart_reminder', { action: 'shown' });
}

/** Gọi khi khách chưa đăng nhập đặt hàng xong. */
export function trackReminderOrder(): void {
  try {
    if (window.sessionStorage.getItem(SEEN_KEY) === null) return;
    window.sessionStorage.removeItem(SEEN_KEY);
  } catch {
    return;
  }
  trackOncePerSession('guest_cart_reminder_ordered', 'guest_cart_reminder', { action: 'ordered' });
}

/**
 * Có nhắc ở lần mở Trang chủ này không. Tuổi của món tính theo lúc mở trang: giỏ vừa thêm không tự bật nhắc khi khách còn đang xem.
 * `enabled` chỉ đúng khi đã chắc là khách chưa đăng nhập và cấu hình thật đã về.
 */
export function useGuestCartReminder(enabled: boolean): { due: boolean; hide: () => void } {
  const lines = useGuestCartLines();
  const [openedAt] = useState(() => Date.now());
  const [hidden, setHidden] = useState(false);
  const due = useMemo(() => enabled && guestCartReminderDue(lines, openedAt) && !reminderHidden(), [enabled, lines, openedAt]);
  return {
    due: due && !hidden,
    hide: () => {
      hideGuestCartReminder();
      setHidden(true);
    },
  };
}
