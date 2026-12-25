/** Mạng im chừng này mới tải trước trang kế. */
export const QUIET_MS = 500;
/** Trình duyệt chỉ báo khi một tệp đã tải XONG: vừa gọi một trang mà chưa có tệp nào về thì chờ tối đa chừng này rồi mới coi là mạng im. */
export const FIRST_BYTE_WAIT_MS = 4_000;
/** Chuyển trang quá chừng này mà địa chỉ chưa đổi thì coi như hỏng (cùng mức `NAV_STUCK_MS`), tải trước tiếp. */
export const NAV_WAIT_MS = 15_000;
/** Next giữ trang tĩnh đã tải trước 5 phút; trong khoảng đó gọi lại không ra mạng, nên không cho chiếm lượt. */
const KEPT_MS = 5 * 60_000;
const TICK_MS = 100;
/** Tab khách hay bấm nhất từ Trang chủ: luôn đi đầu hàng. */
const FIRST_PATH = '/san-pham';

type Options = { kind?: unknown };
type Prefetcher = { prefetch: (href: string, options?: never) => void };

const here = () => window.location.pathname + window.location.search;

/** WebView Android trước 74 và Safari trước 13 ném lỗi với `observe({ type })`: khi đó chỉ còn đếm giờ. */
function watchDownloads(onDone: () => void): PerformanceObserver | null {
  try {
    const watch = new PerformanceObserver(onDone);
    watch.observe({ type: 'resource' });
    return watch;
  } catch {
    return null;
  }
}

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
  const kept = new Map<string, number>();
  let lastActivity = Date.now();
  let waitUntil = 0;
  let leaving: { from: string; at: number } | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  const watch = watchDownloads(() => {
    lastActivity = Date.now();
    waitUntil = 0;
  });
  const expectDownload = () => {
    lastActivity = Date.now();
    waitUntil = watch ? lastActivity + FIRST_BYTE_WAIT_MS : 0;
  };
  const sleep = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const tick = () => {
    const now = Date.now();
    if (leaving) {
      if (here() === leaving.from && now - leaving.at < NAV_WAIT_MS) return;
      leaving = null;
      // Trang có khung chờ (`loading.tsx`) đổi địa chỉ ngay, dữ liệu của nó còn đang về.
      expectDownload();
    }
    if (document.readyState !== 'complete' || now < waitUntil || now - lastActivity < QUIET_MS) return;
    const shown = new Set(Array.from(document.links, (a) => a.href));
    for (const path of [FIRST_PATH, ...queue.keys()]) {
      const item = queue.get(path);
      if (!item) continue;
      queue.delete(path);
      if (![...item.hrefs].some((h) => shown.has(h))) continue;
      kept.set(path, now);
      expectDownload();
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
    if (Date.now() - (kept.get(url.pathname) ?? -KEPT_MS) < KEPT_MS) return;
    const item = queue.get(url.pathname);
    if (item) {
      item.hrefs.add(url.href);
      if (!url.search) item.href = href;
    } else queue.set(url.pathname, { href, hrefs: new Set([url.href]), options: options as never });
    timer ??= setInterval(tick, TICK_MS);
  };
  // Lượt chuyển đã thôi mà địa chỉ vẫn (hoặc lại) là trang vừa rời: `tick` không nhận ra được, không nhả ở đây là khoá tới hết giờ chờ.
  const stay = () => {
    if (!leaving) return;
    leaving = null;
    expectDownload();
  };
  const onNavStart = (e: Event) => {
    const to = new URL(String((e as CustomEvent).detail), window.location.href);
    // Bấm về đúng trang đang đứng: Next bỏ lượt đang chờ mà địa chỉ không đổi.
    if (to.pathname + to.search === here()) stay();
    else leaving = { from: here(), at: Date.now() };
  };

  // Khách Back về trước khi `tick` kịp thấy địa chỉ mới, hay lúc hàng đợi trống, đồng hồ đang nghỉ.
  window.addEventListener('popstate', stay);
  window.addEventListener('tubu:nav-start', onNavStart);
  router.prefetch = quiet;
  return () => {
    if (router.prefetch === quiet) router.prefetch = real;
    window.removeEventListener('popstate', stay);
    window.removeEventListener('tubu:nav-start', onNavStart);
    watch?.disconnect();
    sleep();
    queue.clear();
  };
}
