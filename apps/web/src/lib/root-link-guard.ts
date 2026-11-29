'use client';

import { useEffect } from 'react';
import { pushOrBack, stepsBackTo } from './nav-depth';
import { isWebRootPath } from './web-nav';

/** Khổ có thanh đáy (dưới `md`). Từ `md` trở lên các mục gốc là link thường của thanh đầu trang, Back của trình duyệt phải đi qua từng trang như mọi site. */
const PHONE_BELOW = 768;

export interface RootLinkClick {
  /** pathname đang đứng. */
  from: string;
  /** pathname đích của link. */
  to: string;
  /** Link có `?query` hoặc `#hash`: đích là một trạng thái cụ thể của tab, không phải "về tab đó". */
  decorated: boolean;
}

/**
 * Link trong trang nối hai tab gốc (logo về Trang chủ, thẻ "Ưu đãi" ở Trang chủ…) mà đích đã nằm ngay trong hai mục lịch sử trước thì lùi thật về nó,
 * không đẩy thêm bản sao: Trang chủ → Ưu đãi → Trang chủ → Ưu đãi không chồng thành bốn mục để Back dội qua lại. Trả số mục cần lùi, 0 = để link đi như thường.
 */
export function rootLinkSteps(click: RootLinkClick, steps: (pathname: string) => 0 | 1 | 2 = (p) => stepsBackTo(p, true)): 0 | 1 | 2 {
  if (click.decorated || click.from === click.to) return 0;
  if (!isWebRootPath(click.from) || !isWebRootPath(click.to)) return 0;
  return steps(click.to);
}

/** Gắn một lần ở vỏ trang (thanh đáy): bắt click ở pha capture, trước `next/link`; `next/link` thấy `defaultPrevented` thì không điều hướng nữa. */
export function useRootLinkGuard(): void {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (window.innerWidth >= PHONE_BELOW) return;
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!(a instanceof HTMLAnchorElement) || a.closest('[data-bottom-nav]')) return;
      if ((a.target && a.target !== '_self') || a.hasAttribute('download') || a.origin !== window.location.origin) return;
      const steps = rootLinkSteps({ from: window.location.pathname, to: a.pathname, decorated: a.search !== '' || a.hash !== '' });
      if (steps === 0) return;
      e.preventDefault();
      window.history.go(-steps);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
}

/**
 * `router.push(href)` cho lối đi trong trang (nút, thẻ, sheet) mà không chồng bản sao: đích là tab gốc trần, đang đứng ở một tab gốc khác và đích đã
 * nằm trong hai mục lịch sử trước thì lùi thật về nó (cùng luật với link ở `useRootLinkGuard`); còn lại theo `pushOrBack` (đích là trang ngay trước
 * thì lùi, không thì đẩy). Mọi lời gọi tới tab gốc từ mã nên đi qua đây thay vì `router.push` trần.
 */
export function smartPush(router: { back: () => void; push: (href: string) => void }, href: string): void {
  const steps = rootLinkSteps({ from: window.location.pathname, to: href.split(/[?#]/)[0] ?? href, decorated: /[?#]/.test(href) });
  if (steps !== 0) window.history.go(-steps);
  else pushOrBack(router, href);
}
