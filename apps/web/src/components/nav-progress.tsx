'use client';

import { useEffect, useRef, useState } from 'react';
import { notifyManager, useQueryClient } from '@tanstack/react-query';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { NetworkError } from '@/lib/client-api';
import { loadErrorText } from '@/lib/error-text';
import { NAV_FAILED_EVENT, NOTICE_EVENT } from '@/lib/notice';
import { useShellPathname } from '@/lib/shell-pathname';
import { isPortalPath } from '@/lib/site';
import { NAV_PENDING_ATTR, TAP_WAIT_ATTR } from '@/lib/tap-boot';
import { serverAnswers } from '@/lib/use-chunk-recovery';

export const NAV_SLOW_MS = 4_000;
export const NAV_STUCK_MS = 15_000;
export const DATA_SLOW_MS = 5_000;
export const NOTICE_MS = 5_000;
const POLL_MS = 80;

/** Phần của Navigation API dùng ở đây (TypeScript 5.9 chưa có kiểu; Safari cũ chưa có API). */
interface HardNavigateEvent extends Event {
  hashChange: boolean;
  downloadRequest: string | null;
  destination: { url: string; sameDocument: boolean };
}

type Note = { kind: 'slow' } | { kind: 'info'; text: string } | { kind: 'failed'; text: string; href: string };

const pathOf = (href: string): string | null => {
  try {
    const url = new URL(href, window.location.href);
    return url.origin === window.location.origin ? url.pathname + url.search : null;
  } catch {
    return null;
  }
};

/**
 * Mọi lượt chuyển trang của khách đều có phản hồi, không phải sửa từng nút: `instrumentation-client.ts` báo lúc bắt đầu, tệp này bật thanh tiến độ ở mép trên và làm mờ
 * đúng nút/link vừa chạm, quá 4 giây thì nói đang chậm, quá 15 giây thì cho thử lại.
 *
 * Mất mạng: Next tải RSC hỏng thì chuyển bằng `location.assign`, ra trang lỗi trống của trình duyệt (trong Zalo không có nút nào để quay lại). Chặn lượt đó, hỏi máy chủ,
 * còn trả lời thì đi tiếp, không thì giữ khách ở trang cũ kèm nút Thử lại.
 *
 * Thuộc tính trên DOM chứ không phải state: hàm báo chạy BÊN TRONG `startTransition` của Next, state đặt ở đó chỉ vẽ ra khi trang mới đã về.
 */
export function NavProgress() {
  const [note, setNote] = useState<Note | null>(null);
  const retry = useRef<(href: string) => void>(() => {});

  useEffect(() => {
    const html = document.documentElement;
    // `failed`: đã báo lỗi. Vẫn theo dõi tới khi địa chỉ đổi, vì Next không huỷ yêu cầu: trang có thể về muộn (câu lỗi phải tắt), hoặc hỏng muộn (vẫn phải chặn
    // lượt chuyển của trình duyệt).
    let active: { path: string; href: string; timer: ReturnType<typeof setInterval>; el: Element | null; failed: boolean } | null = null;
    let tapped: { el: Element; at: number } | null = null;
    let bypass = false;

    const still = () => {
      active?.el?.removeAttribute(TAP_WAIT_ATTR);
      html.removeAttribute(NAV_PENDING_ATTR);
    };
    const end = () => {
      if (active) clearInterval(active.timer);
      still();
      active = null;
    };
    const fail = (href: string, timedOut: boolean) => {
      if (active) active.failed = true;
      // Hết 15 giây thì yêu cầu vẫn đang chạy, thanh còn đúng; mất mạng thì không còn gì chạy.
      if (!timedOut) still();
      setNote({ kind: 'failed', href, text: loadErrorText(new NetworkError(timedOut)) });
      window.dispatchEvent(new Event(NAV_FAILED_EVENT));
    };
    const start = (href: string) => {
      const path = pathOf(href);
      const from = window.location.pathname + window.location.search;
      if (path === null) return;
      // Bấm về đúng trang đang đứng thì Next bỏ lượt đang chờ mà địa chỉ không đổi: phải tắt ở đây, không ai khác biết.
      end();
      if (path === from) return;
      const el = tapped && Date.now() - tapped.at < 1_000 ? tapped.el : null;
      el?.setAttribute(TAP_WAIT_ATTR, '');
      html.setAttribute(NAV_PENDING_ATTR, '');
      const at = Date.now();
      let said = false;
      const timer = setInterval(() => {
        const waited = Date.now() - at;
        if (window.location.pathname + window.location.search !== from) {
          end();
          setNote(null);
        } else if (active?.failed) return;
        else if (waited > NAV_STUCK_MS) fail(href, true);
        else if (waited > NAV_SLOW_MS && !said) {
          said = true;
          setNote({ kind: 'slow' });
        }
      }, POLL_MS);
      active = { path, href, timer, el, failed: false };
    };
    const go = async (href: string) => {
      setNote(null);
      if (!active || active.failed || active.path !== pathOf(href)) start(href);
      const mine = active;
      const up = await serverAnswers();
      // Trong lúc hỏi máy chủ khách đã bấm sang chỗ khác, hoặc trang đã về: lượt này thôi.
      if (!mine || active !== mine) return;
      if (up) {
        bypass = true;
        window.location.assign(href);
      } else fail(href, false);
    };
    retry.current = (href) => void go(href);

    const onStart = (e: Event) => {
      setNote(null);
      start(String((e as CustomEvent).detail));
    };
    const onHardNavigate = (event: Event) => {
      const e = event as HardNavigateEvent;
      if (bypass) {
        bypass = false;
        return;
      }
      if (!active || !e.cancelable || e.hashChange || e.downloadRequest !== null || e.destination.sameDocument) return;
      if (pathOf(e.destination.url) !== active.path) return;
      e.preventDefault();
      // Địa chỉ đầy đủ của lượt này: khoá theo dõi đơn nằm sau dấu #.
      void go(e.destination.url);
    };
    // Capture ở window: chạy trước Link của Next (React nghe ở document), nên chặn được lượt chuyển chắc chắn hỏng trên máy không có Navigation API.
    const onClick = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target.closest('a[href],button,[role=button]') : null;
      if (!el) return;
      tapped = { el, at: Date.now() };
      if (navigator.onLine !== false || !(el instanceof HTMLAnchorElement)) return;
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (el.target && el.target !== '_self') || el.hasAttribute('download')) return;
      const path = pathOf(el.href);
      if (path === null || path === window.location.pathname + window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      void go(el.href);
    };
    const onNotice = (e: Event) => setNote({ kind: 'info', text: String((e as CustomEvent).detail) });
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      bypass = false;
      end();
      setNote(null);
    };

    const navigation = (window as { navigation?: EventTarget }).navigation;
    window.addEventListener('tubu:nav-start', onStart);
    window.addEventListener('click', onClick, true);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener(NOTICE_EVENT, onNotice);
    navigation?.addEventListener('navigate', onHardNavigate);
    return () => {
      end();
      window.removeEventListener('tubu:nav-start', onStart);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener(NOTICE_EVENT, onNotice);
      navigation?.removeEventListener('navigate', onHardNavigate);
    };
  }, []);

  // Trang mới về sau khi đã báo "Tải chậm quá": câu đó hết đúng.
  const pathname = useShellPathname();
  useEffect(() => setNote(null), [pathname]);
  useEffect(() => {
    if (note?.kind !== 'info') return;
    const timer = setTimeout(() => setNote(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [note]);

  const dataSlow = useDataSlow(!isPortalPath(pathname));
  const shown: Note | null = note ?? (dataSlow ? { kind: 'slow' } : null);
  return (
    // Vùng live luôn có trong cây: vùng vừa gắn cùng chữ thường không được đọc ra. Không dùng role="status": vùng này có mặt ở mọi trang và
    // thường trống, còn role đó là của câu trạng thái riêng từng màn (vd "Đã sao chép liên kết").
    <div aria-live="polite" aria-atomic="true" data-testid="nav-note" className="toast-dock pointer-events-none fixed inset-x-4 z-[60] mx-auto flex max-w-md justify-center">
      {shown && (
        <div className="pointer-events-auto flex min-h-11 items-center gap-3 rounded-card border border-[color:var(--color-border-default)] bg-[var(--color-bg-surface)] px-4 py-2 text-sm text-[color:var(--color-text-primary)] shadow-raised">
          <span>{shown.kind === 'slow' ? fillWebCopy('wait.slow') : shown.text}</span>
          {shown.kind === 'failed' && (
            <button type="button" className="min-h-11 shrink-0 font-semibold underline" onClick={() => retry.current(shown.href)}>
              {fillWebCopy('guestCart.retry')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Có khối nào trên trang của khách chờ dữ liệu lần đầu quá 5 giây không. Khối tự có khung chờ hoặc để trống; câu này nói vì sao chưa thấy gì.
 *
 * Không dùng `useIsFetching`: nó là external store, số đổi là React vẽ lại khung trang ở mức đồng bộ, bỏ lượt vẽ trang đang dở và làm lại từ đầu. Trang chủ có nhiều khối
 * cùng gọi dữ liệu nên bị bỏ liên tục, đứng hình hàng chục giây. Ở đây nghe kho dữ liệu ngoài React, chỉ đổi state khi câu báo thật sự hiện hay tắt.
 */
function useDataSlow(enabled: boolean): boolean {
  const cache = useQueryClient().getQueryCache();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown = false;
    let stopped = false;
    const stop = () => {
      clearTimeout(timer);
      timer = undefined;
      if (shown) setSlow(false);
      shown = false;
    };
    const check = () => {
      if (stopped) return;
      const waiting = cache.getAll().some((q) => q.state.fetchStatus === 'fetching' && q.state.status === 'pending' && q.getObserversCount() > 0);
      if (!waiting) stop();
      else
        timer ??= setTimeout(() => {
          shown = true;
          setSlow(true);
        }, DATA_SLOW_MS);
    };
    check();
    // Kho báo ngay cả giữa lúc một khối đang vẽ: `batchCalls` dời việc kiểm ra sau, không đổi state trong lượt vẽ của khối khác.
    const unsubscribe = cache.subscribe(notifyManager.batchCalls(check));
    return () => {
      stopped = true;
      unsubscribe();
      stop();
    };
  }, [cache, enabled]);
  return slow;
}
