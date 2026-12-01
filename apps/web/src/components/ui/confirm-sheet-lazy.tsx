'use client';

import dynamic from 'next/dynamic';

/**
 * Tấm xác nhận chỉ mở sau một lần bấm (Giỏ: bỏ dòng có quà hay combo, đổi chai Refill): chunk riêng để Sheet và bẫy focus không nằm trong JS tải
 * đầu. Khi chưa tải xong, tấm chưa vẽ gì, giống tấm đang đóng.
 */
export const ConfirmSheetLazy = dynamic(() => import('./confirm-sheet').then((m) => m.ConfirmSheet), { ssr: false });

/**
 * Tải sẵn chunk lúc trình duyệt rảnh (như `preloadReorderSheet`), để lần bấm đầu mở ngay và mất mạng đúng lúc bấm vẫn mở được tấm. Lỗi tải bỏ qua
 * ở đây: lúc gắn, `dynamic` tự tải lại. Trả hàm huỷ cho `useEffect`.
 */
export function preloadConfirmSheet(): () => void {
  const run = () => void import('./confirm-sheet').catch(() => undefined);
  const w = window as { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(run);
    return () => w.cancelIdleCallback?.(id);
  }
  const timer = setTimeout(run, 2000);
  return () => clearTimeout(timer);
}
