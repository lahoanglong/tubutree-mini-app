'use client';

import { useCallback, useEffect, useRef } from 'react';

export const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
/** Khớp TURNSTILE_ACTION của API: máy chủ từ chối token của ô kiểm tra khác. */
export const TURNSTILE_ACTION = 'email_otp';
/** Khớp TURNSTILE_ACTION_PHOTO_CLAIM của API (bước gửi ảnh đơn sàn khi chưa đăng nhập). */
export const TURNSTILE_ACTION_PHOTO_CLAIM = 'photo_claim';
/** Ô kiểm tra cần khách bấm thì chờ tối đa 2 phút; script không tải xong trong 20 giây thì báo lỗi. */
const TOKEN_WAIT_MS = 120_000;
const LOAD_WAIT_MS = 20_000;

export const TURNSTILE_LOAD_FAILED = 'Chưa tải được bước kiểm tra chống spam. Bạn tải lại trang, hoặc đăng nhập bằng Zalo nhé.';
export const TURNSTILE_FAILED = 'Chưa kiểm tra được bạn không phải máy. Bạn bấm thử lại nhé.';

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string | undefined;
  execute(widgetId: string): void;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export class TurnstileError extends Error {}

let scriptLoad: Promise<TurnstileApi> | null = null;

/** Tải script Cloudflare một lần cho cả trang; lỗi thì lần sau thử tải lại. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptLoad) return scriptLoad;
  scriptLoad = new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TURNSTILE_SCRIPT_SRC;
    s.async = true;
    const fail = () => {
      scriptLoad = null;
      s.remove();
      reject(new TurnstileError(TURNSTILE_LOAD_FAILED));
    };
    const timer = window.setTimeout(fail, LOAD_WAIT_MS);
    s.onload = () => {
      window.clearTimeout(timer);
      if (window.turnstile) resolve(window.turnstile);
      else fail();
    };
    s.onerror = () => {
      window.clearTimeout(timer);
      fail();
    };
    document.head.appendChild(s);
  });
  return scriptLoad;
}

type Waiter = { resolve: (token: string) => void; reject: (e: Error) => void };

/**
 * Ô Cloudflare Turnstile cho nút gửi mã email. Chỉ tải script khi máy chủ có `siteKey` (null thì `getToken` trả null, không tải gì).
 * Ô ẩn (`interaction-only`), chỉ hiện khi Cloudflare cần khách bấm. Mỗi lần gửi mã lấy một token mới: token dùng một lần.
 */
export function useTurnstile(siteKey: string | null | undefined, action: string = TURNSTILE_ACTION) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widget = useRef<Promise<{ api: TurnstileApi; id: string }> | null>(null);
  const waiter = useRef<Waiter | null>(null);

  useEffect(() => {
    if (!siteKey) return;
    let removed = false;
    let mounted: { api: TurnstileApi; id: string } | null = null;
    const settle = (fn: (w: Waiter) => void) => {
      const w = waiter.current;
      waiter.current = null;
      if (w) fn(w);
    };
    const ready = loadTurnstile().then((api) => {
      const el = containerRef.current;
      if (removed || !el) throw new TurnstileError(TURNSTILE_LOAD_FAILED);
      const id = api.render(el, {
        sitekey: siteKey,
        action,
        execution: 'execute',
        appearance: 'interaction-only',
        size: 'flexible',
        language: 'vi',
        callback: (token: string) => settle((w) => w.resolve(token)),
        'error-callback': () => {
          settle((w) => w.reject(new TurnstileError(TURNSTILE_FAILED)));
          return true;
        },
        'timeout-callback': () => settle((w) => w.reject(new TurnstileError(TURNSTILE_FAILED))),
      });
      if (!id) throw new TurnstileError(TURNSTILE_LOAD_FAILED);
      mounted = { api, id };
      return mounted;
    });
    // Lỗi tải chỉ báo khi khách bấm gửi mã (getToken), không làm hỏng trang lúc vừa mở.
    ready.catch(() => undefined);
    widget.current = ready;
    return () => {
      removed = true;
      widget.current = null;
      waiter.current?.reject(new TurnstileError(TURNSTILE_FAILED));
      waiter.current = null;
      if (mounted) {
        try {
          mounted.api.remove(mounted.id);
        } catch {
          /* ô đã bị Cloudflare gỡ */
        }
      }
    };
  }, [siteKey, action]);

  /** Token mới cho một lần gửi mã; null khi máy chủ không bật Turnstile. Ném TurnstileError (lời tiếng Việt) khi không lấy được. */
  const getToken = useCallback(async (): Promise<string | null> => {
    if (!siteKey) return null;
    const ready = widget.current;
    if (!ready) throw new TurnstileError(TURNSTILE_LOAD_FAILED);
    const { api, id } = await ready;
    waiter.current?.reject(new TurnstileError(TURNSTILE_FAILED));
    return new Promise<string>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (waiter.current === entry) waiter.current = null;
        reject(new TurnstileError(TURNSTILE_FAILED));
      }, TOKEN_WAIT_MS);
      const entry: Waiter = {
        resolve: (t) => {
          window.clearTimeout(timer);
          resolve(t);
        },
        reject: (e) => {
          window.clearTimeout(timer);
          reject(e);
        },
      };
      waiter.current = entry;
      api.reset(id);
      api.execute(id);
    });
  }, [siteKey]);

  return { containerRef, enabled: Boolean(siteKey), getToken };
}
