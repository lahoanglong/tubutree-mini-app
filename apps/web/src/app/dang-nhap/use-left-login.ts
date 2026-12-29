'use client';

import { useCallback, useEffect, useRef } from 'react';

const isLogin = (pathname: string) => pathname === '/dang-nhap' || pathname.startsWith('/dang-nhap/');

/**
 * Khách đã tự sang trang khác trong lúc trang đăng nhập còn chờ gộp giỏ: xong việc thì không được kéo họ về nơi quay lại. Tính cả cú bấm vào link mà
 * trang mới còn đang tải (mạng chậm). "Thử lại" dẫn về trang đăng nhập nên không tính là rời đi.
 */
export function useLeftLogin(): () => boolean {
  const from = useRef<string | null>(null);
  const clicked = useRef(false);
  useEffect(() => {
    from.current = window.location.pathname;
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (a && a.target !== '_blank' && a.origin === window.location.origin && !isLogin(a.pathname)) clicked.current = true;
    };
    // Trang dựng lại từ bộ nhớ đệm khi khách bấm lùi: cú bấm lần trước hết nghĩa.
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) clicked.current = false;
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
    return clicked.current || (from.current !== null && now !== from.current && !isLogin(now));
  }, []);
}
