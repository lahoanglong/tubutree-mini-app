'use client';

import { useCallback, useEffect, useRef } from 'react';

/** Bấm link quá chừng này mà vẫn ở đây thì trang kia không mở được: đăng nhập xong vẫn đi tiếp, không để khách đứng lại ở trang đăng nhập. */
export const LEFT_CLICK_TTL_MS = 15_000;

const isLogin = (pathname: string) => pathname === '/dang-nhap' || pathname.startsWith('/dang-nhap/');

/**
 * Khách đã tự sang trang khác trong lúc trang đăng nhập còn chờ gộp giỏ: xong việc thì không được kéo họ về nơi quay lại. Tính cả cú bấm vào link mà
 * trang mới còn đang tải (mạng chậm). "Thử lại" dẫn về trang đăng nhập nên không tính là rời đi.
 */
export function useLeftLogin(): () => boolean {
  const from = useRef<string | null>(null);
  const clickedAt = useRef<number | null>(null);
  useEffect(() => {
    from.current = window.location.pathname;
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (a && a.target !== '_blank' && a.origin === window.location.origin && !isLogin(a.pathname)) clickedAt.current = Date.now();
    };
    // Trang dựng lại từ bộ nhớ đệm khi khách bấm lùi: cú bấm lần trước hết nghĩa.
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) clickedAt.current = null;
    };
    document.addEventListener('click', onClick, true);
    window.addEventListener('pageshow', onShow);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('pageshow', onShow);
    };
  }, []);
  return useCallback(() => {
    const now = window.location.pathname;
    if (from.current !== null && now !== from.current && !isLogin(now)) return true;
    return clickedAt.current !== null && Date.now() - clickedAt.current <= LEFT_CLICK_TTL_MS;
  }, []);
}
