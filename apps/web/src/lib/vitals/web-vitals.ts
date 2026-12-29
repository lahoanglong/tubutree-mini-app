'use client';

import { vitalRating, vitalViewport, VITAL_NAV_TYPES, VITAL_NET_TYPES, type VitalName } from '@tubutree/shared-types';
import { BEACON_URL, routeTemplate, trackingDisabled } from '@/lib/analytics';
import { hasSessionMarker } from '@/lib/client-api';
import { watchMainThread, type MainThreadWatch } from './main-thread-block';
import { watchNavWait } from './nav-wait';

/**
 * Dấu trong `localStorage` của máy đo của mình (`scripts/perf/lab-mark.mjs`): trình duyệt thường mang dấu này vẫn đo như khách nhưng không gửi web vitals.
 * Trình duyệt tự động (Playwright) bị `trackingDisabled` chặn từ đầu nên không tải cả bộ đo: số lab của nó thiếu phần tốn của bộ đo.
 */
export const LAB_KEY = 'tubu_lab';
/** Bằng `MAX_VITALS_PER_BATCH` của máy chủ: lô dài hơn bị cắt bớt. */
const NAV_BATCH = 8;

/** Phần `web-vitals` (bản Next gói sẵn ở `next/dist/compiled/web-vitals`) mà bộ thu dùng. */
export interface VitalMetric {
  name: string;
  value: number;
  navigationType?: string;
  /** Chỉ `NAV`: trang mới có hiện ra không. */
  done?: boolean;
}
type OnMetric = (cb: (m: VitalMetric) => void, opts?: { reportAllChanges?: boolean }) => void;
export interface WebVitalsLib {
  onLCP: OnMetric;
  onCLS: OnMetric;
  onINP: OnMetric;
  onFCP: OnMetric;
  onTTFB: OnMetric;
}

const NAMES: readonly string[] = ['LCP', 'CLS', 'INP', 'FCP', 'TTFB'];

export function netType(nav: Navigator | undefined): string {
  const t = (nav as Navigator & { connection?: { effectiveType?: string } } | undefined)?.connection?.effectiveType;
  return t && (VITAL_NET_TYPES as readonly string[]).includes(t) ? t : 'unknown';
}

/** Một sự kiện `web_vital`: không mã ẩn danh, không mã phiên, không nguồn vào; chỉ số đo, mẫu route của trang mở đầu, nhóm khung nhìn và khách đã đăng nhập hay chưa. */
export function vitalEvent(m: VitalMetric, ctx: { route: string; vp: string; et: string; auth: boolean }, id: string, at: string) {
  const name = m.name as VitalName;
  const value = name === 'CLS' ? Math.round(m.value * 10_000) / 10_000 : Math.round(m.value);
  const nav = m.navigationType && (VITAL_NAV_TYPES as readonly string[]).includes(m.navigationType) ? { nav: m.navigationType } : {};
  return {
    eventId: id,
    eventName: 'web_vital' as const,
    occurredAt: at,
    platform: 'web' as const,
    props: {
      name,
      value,
      rating: m.done === false ? ('poor' as const) : vitalRating(name, value),
      route: ctx.route,
      vp: ctx.vp,
      et: ctx.et,
      auth: ctx.auth,
      ...nav,
      ...(m.done === undefined ? {} : { done: m.done }),
    },
  };
}

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (+c ^ ((Math.random() * 16) >> (+c / 4))).toString(16));

let started = false;
let stopNav: (() => void) | undefined;

function post(events: ReturnType<typeof vitalEvent>[]): void {
  try {
    if (localStorage.getItem(LAB_KEY)) return;
  } catch {
    /* trình duyệt chặn localStorage: không phải máy đo */
  }
  const body = new URLSearchParams({ payload: JSON.stringify({ events }) });
  try {
    if (navigator.sendBeacon?.(BEACON_URL, body)) return;
  } catch {
    /* lùi về fetch */
  }
  void fetch(BEACON_URL, { method: 'POST', body, keepalive: true, credentials: 'omit', mode: 'no-cors' }).catch(() => undefined);
}

/**
 * Đo LCP, CLS, INP, FCP, TTFB của lượt xem trang này và gửi MỘT gói (sendBeacon, lùi về fetch keepalive) lần đầu trang bị ẩn hay đóng. Số đo
 * thuộc trang mở đầu (chuyển trang trong app không phải lượt xem mới với trình duyệt). Lấy mẫu một lần mỗi lượt tải; DNT, trình duyệt tự động
 * và trang xem trước không đo. Thư viện đo chỉ được tải khi lượt này được chọn. Gói luôn kèm lần khoá luồng chính dài nhất (`BLOCK`); khách thoát khi chưa có số đo
 * nào khác thì chỉ gửi nếu máy đã khoá quá 2 giây, vì trang đứng là lúc thư viện đo cũng không tải nổi.
 *
 * Các lượt chuyển trang trong app (`NAV`) đi gói riêng ở mỗi lần ẩn trang, vì khách còn chuyển trang sau khi gói trên đã gửi.
 */
export function startWebVitals(
  samplePct: number,
  opts: { rand?: () => number; load?: () => Promise<WebVitalsLib>; watch?: () => MainThreadWatch } = {},
): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  if (trackingDisabled() || !((opts.rand ?? Math.random)() * 100 < samplePct)) return;
  const ctx = { route: routeTemplate(window.location.pathname), vp: vitalViewport(window.innerWidth), et: netType(navigator), auth: hasSessionMarker() };
  const latest = new Map<string, VitalMetric>();
  // Trước trình nghe ẩn trang bên dưới, để lần khoá đang diễn ra được chốt trước khi gửi.
  const block = (opts.watch ?? watchMainThread)();
  const navs: ReturnType<typeof vitalEvent>[] = [];
  const sendNavs = () => {
    if (navs.length > 0) post(navs.splice(0));
  };
  // Cũng trước trình nghe bên dưới: rời trang lúc đang chờ thì lượt đó được chốt là không xong rồi mới gửi.
  stopNav = watchNavWait((path, ms, done) => {
    navs.push(vitalEvent({ name: 'NAV', value: ms, done }, { ...ctx, route: routeTemplate(path), auth: hasSessionMarker() }, newId(), new Date().toISOString()));
    if (navs.length >= NAV_BATCH) sendNavs();
  });
  let sent = false;
  const send = () => {
    sendNavs();
    if (sent) return;
    const at = new Date().toISOString();
    const blockEvent = vitalEvent({ name: 'BLOCK', value: block.longest() }, ctx, newId(), at);
    if (latest.size === 0 && blockEvent.props.rating !== 'poor') return;
    sent = true;
    block.stop();
    post([...Array.from(latest.values(), (m) => vitalEvent(m, ctx, newId(), at)), blockEvent]);
  };
  const add = (m: VitalMetric) => {
    if (!sent && NAMES.includes(m.name) && Number.isFinite(m.value)) latest.set(m.name, m);
  };
  const onHide = () => document.visibilityState === 'hidden' && send();
  const listen = () => {
    document.addEventListener('visibilitychange', onHide, true);
    window.addEventListener('pagehide', send, true);
  };
  listen();
  const load =
    opts.load ??
    (() => import('next/dist/compiled/web-vitals').then((m) => ((m as Partial<WebVitalsLib>).onLCP ? m : (m as unknown as { default: WebVitalsLib }).default) as WebVitalsLib));
  load()
    .then((lib) => {
      // LCP, CLS, INP: báo MỌI lần đổi giá trị. Không có cờ này thư viện chỉ báo chúng trong trình nghe ẩn trang của chính nó, mà trình nghe CLS
      // chỉ được gắn sau FCP (sau trình nghe dưới đây) nên gói gửi lúc ẩn trang sẽ thiếu CLS/INP, và LCP chỉ có khi khách đã bấm hay gõ.
      for (const on of [lib.onLCP, lib.onCLS, lib.onINP]) on(add, { reportAllChanges: true });
      lib.onFCP(add);
      lib.onTTFB(add);
      // Gắn lại để đứng SAU trình nghe của thư viện: lúc ẩn trang nó chốt INP trước, rồi gói mới đi.
      document.removeEventListener('visibilitychange', onHide, true);
      window.removeEventListener('pagehide', send, true);
      listen();
    })
    .catch(() => undefined);
}

export function __resetWebVitalsForTest(): void {
  stopNav?.();
  started = false;
}
