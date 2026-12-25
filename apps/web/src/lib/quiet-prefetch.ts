/** Mạng im chừng này mới tải trước trang kế. */
export const QUIET_MS = 500;
/** Chuyển trang quá chừng này mà địa chỉ chưa đổi thì coi như hỏng (cùng mức `NAV_STUCK_MS`), tải trước tiếp. */
export const NAV_WAIT_MS = 15_000;
const TICK_MS = 100;
/** Tab khách hay bấm nhất từ Trang chủ: luôn đi đầu hàng. */
const FIRST_PATH = '/san-pham';

type Options = { kind?: unknown };
type Prefetcher = { prefetch: (href: string, options?: never) => void };

const here = () => window.location.pathname + window.location.search;

/**
 * Next tải trước MỌI link lọt vào khung nhìn cùng một lúc. Trên 4G chậm, Trang chủ vì thế bận mạng thêm hơn 5 giây (khoảng 500 KB mã của các trang chưa ai bấm),
 * và mã của trang khách vừa bấm phải chia băng thông với đống đó. Ở đây các lượt tự động xếp hàng: từng trang một, chỉ khi mạng im, và dừng khi khách đã bấm đi đâu.
 *
 * Chỉ giữ lại lượt do `<Link>` tự gọi (có `kind`) lúc link hiện ra. Lượt gọi trong một sự kiện (ngón tay vừa đặt lên link) và lượt mã trang gọi có chủ ý thì chạy ngay.
 * Hàng đợi khoá theo đường dẫn, vì Next cũng vậy: `/san-pham?focus=search` (ô tìm) nằm trong bộ nhớ thì `/san-pham` (tab Danh mục) bị coi là đã tải rồi.
 */
export function installQuietPrefetch(router: Prefetcher): () => void {
  const real = router.prefetch;
  const queue = new Map<string, { href: string; hrefs: Set<string>; options: never }>();
  let lastActivity = Date.now();
  let leaving: { from: string; at: number } | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  const busy = () => {
    lastActivity = Date.now();
  };
  const sleep = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const tick = () => {
    if (leaving) {
      if (here() === leaving.from && Date.now() - leaving.at < NAV_WAIT_MS) return;
      leaving = null;
      busy();
    }
    if (document.readyState !== 'complete' || Date.now() - lastActivity < QUIET_MS) return;
    const shown = new Set(Array.from(document.links, (a) => a.href));
    for (const path of [FIRST_PATH, ...queue.keys()]) {
      const item = queue.get(path);
      if (!item) continue;
      queue.delete(path);
      if (![...item.hrefs].some((h) => shown.has(h))) continue;
      busy();
      real.call(router, item.href, item.options);
      break;
    }
    if (queue.size === 0) sleep();
  };

  const quiet = (href: string, options?: never) => {
    const auto = (options as Options | undefined)?.kind !== undefined && window.event === undefined;
    const url = new URL(href, window.location.href);
    if (!auto) {
      queue.delete(url.pathname);
      real.call(router, href, options);
      return;
    }
    const item = queue.get(url.pathname);
    if (item) {
      item.hrefs.add(url.href);
      if (!url.search) item.href = href;
    } else queue.set(url.pathname, { href, hrefs: new Set([url.href]), options: options as never });
    timer ??= setInterval(tick, TICK_MS);
  };
  const onNavStart = () => {
    leaving = { from: here(), at: Date.now() };
  };

  const watch = typeof PerformanceObserver === 'undefined' ? null : new PerformanceObserver(busy);
  watch?.observe({ type: 'resource' });
  window.addEventListener('tubu:nav-start', onNavStart);
  router.prefetch = quiet;
  return () => {
    if (router.prefetch === quiet) router.prefetch = real;
    window.removeEventListener('tubu:nav-start', onNavStart);
    watch?.disconnect();
    sleep();
    queue.clear();
  };
}
