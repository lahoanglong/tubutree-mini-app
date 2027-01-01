import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';
import { captureScrollAnchor, holdScrollAnchor, loadScrollAnchor, saveScrollAnchor } from '@tubutree/app-core/scroll-anchor';
import { useNavigationType, usePreviousPathname } from './use-navigation-type';

export const SCROLL_KEY_PREFIX = 'tubu_scroll:';
const ANCHOR_KEY_PREFIX = 'tubu_scroll_at:';
const CLICK_HOLD_MS = 1500;
// touchmove: khách có thể đã đặt tay vuốt từ trước lúc khôi phục, touchstart khi đó đã qua.
const INPUTS = ['touchstart', 'touchmove', 'pointerdown', 'wheel', 'keydown', 'click'] as const;
const SAVE_DEBOUNCE_MS = 100;
const RESTORE_RETRY_MS = 50;
const RESTORE_MAX_MS = 1000;
/** Về đúng chỗ rồi còn canh thêm chừng này kể từ khung hình đầu tiên đã vẽ. */
const SETTLE_MS = 300;
const WATCH_MAX_MS = 4000;

function scrollerOf(anchor: HTMLElement | null): HTMLElement | null {
  return (anchor?.closest('.zaui-page') as HTMLElement | null) ?? null;
}

function save(key: string, y: number): void {
  try {
    sessionStorage.setItem(SCROLL_KEY_PREFIX + key, String(Math.round(y)));
  } catch {
    /* storage bị chặn — chỉ mất tính năng khôi phục */
  }
}

function load(key: string): number | null {
  try {
    const raw = sessionStorage.getItem(SCROLL_KEY_PREFIX + key);
    const y = raw == null ? NaN : Number(raw);
    return Number.isFinite(y) && y > 0 ? y : null;
  } catch {
    return null;
  }
}

/**
 * Giữ vị trí cuộn của trang danh sách theo khoá URL (spec 5b.2) — quay lại từ PDP về đúng chỗ.
 * Không dùng `restoreScrollOnBack` của zmp Page: nó khoá theo `location.key`, mà mỗi lần đổi bộ
 * lọc bằng `replace` lại sinh key mới. `anchorRef` phải nằm TRONG `<Page>` (scroller = .zaui-page).
 *
 * Quy tắc khôi phục: CHỈ khi trang được mở bằng điều hướng kiểu POP (nút Back/forward — hoặc tải
 * lại trang) tới khoá đó. Mở mới bằng PUSH/REPLACE (bấm link vào Duyệt) luôn bắt đầu từ đầu trang
 * dù sessionStorage còn vị trí cũ của cùng URL. Loại điều hướng chốt ở lần mount (thay đổi khoá
 * khi đang ở trang là `replace` đổi bộ lọc → không bao giờ khôi phục). Khôi phục MỘT lần mỗi khoá,
 * và chỉ khi danh sách đã có dữ liệu (`ready`).
 *
 * Đổi khoá ngay trong trang (hub ↔ danh sách; trang không bị gỡ): loại điều hướng của LẦN ĐỔI ĐÓ quyết định. PUSH (chạm ô danh
 * mục) → đầu trang; POP (Back) → khôi phục vị trí đã lưu của khoá mới; REPLACE (đổi sắp xếp, gỡ chip) → giữ nguyên vị trí.
 *
 * Trang có khối mang `data-home-block` (Trang chủ) còn nhớ khối vừa chạm nằm đâu trên màn hình và khôi phục theo khối đó (app-core/scroll-anchor);
 * số px đã lưu chỉ để dùng khi không có neo.
 */
export function useScrollRestoration(key: string, ready: boolean): { anchorRef: RefObject<HTMLDivElement> } {
  const anchorRef = useRef<HTMLDivElement>(null);
  const navType = useNavigationType();
  // Khoá được phép khôi phục: chỉ khoá lúc mount, và chỉ khi mount bằng POP.
  const eligibleKey = useRef<string | null>(navType === 'POP' ? key : null);
  const restoredFor = useRef<string | null>(null);
  // Vị trí cuộn gần nhất đã thấy — phòng khi phần tử đã bị gỡ khỏi DOM lúc cleanup (scrollTop = 0).
  const lastY = useRef(0);
  // Vị trí đọc ngay khi khoá đổi, TRƯỚC khi commit: nội dung mới có thể ngắn hơn và trình duyệt kẹp `scrollTop` về cuối trang mới.
  const prevKey = useRef(key);
  const leavingY = useRef<number | null>(null);
  if (prevKey.current !== key) {
    leavingY.current = scrollerOf(anchorRef.current)?.scrollTop ?? null;
    prevKey.current = key;
  }

  // Layout effect (không phải useEffect) để cleanup khi unmount chạy TRƯỚC khi React gỡ DOM của trang.
  useLayoutEffect(() => {
    const scroller = scrollerOf(anchorRef.current);
    if (!scroller) return;
    lastY.current = scroller.scrollTop;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Trang cũ còn trượt ra khi URL đã đổi: đệm 48px của nút lùi (trang đích) đẩy `scrollTop` thêm đúng 48, không phải chỗ khách đã đứng.
    const here = location.pathname;
    const left = () => location.pathname !== here;
    const onScroll = () => {
      if (left()) return;
      lastY.current = scroller.scrollTop;
      clearTimeout(timer);
      timer = setTimeout(() => save(key, lastY.current), SAVE_DEBOUNCE_MS);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      scroller.removeEventListener('scroll', onScroll);
      // Rời trang / đổi khoá: lưu vị trí của khoá CŨ ngay.
      save(key, leavingY.current ?? (scroller.isConnected && !left() ? scroller.scrollTop : lastY.current));
      leavingY.current = null;
    };
  }, [key]);

  // Neo của lần chạm gần nhất. Nghe trên khung cuộn, không trên window: trang đang trượt ra mà khách chạm trang mới thì neo vừa ghi phải còn nguyên.
  useLayoutEffect(() => {
    const scroller = scrollerOf(anchorRef.current);
    if (!scroller) return;
    if (eligibleKey.current !== key) saveScrollAnchor(ANCHOR_KEY_PREFIX + key, null);
    let hold: ReturnType<typeof setTimeout> | undefined;
    // Đã sang trang khác mà trang này còn trượt ra (~400ms) thì nó vẫn nhận chạm: các cú chạm đó không được đụng tới neo vừa ghi.
    const here = location.pathname;
    const leaving = () => location.pathname !== here;
    const forget = () => {
      if (leaving()) return;
      clearTimeout(hold);
      saveScrollAnchor(ANCHOR_KEY_PREFIX + key, null);
    };
    const onClick = (e: Event) => {
      const target = e.target as Element | null;
      const capture = () => saveScrollAnchor(ANCHOR_KEY_PREFIX + key, captureScrollAnchor(target, scroller.getBoundingClientRect().top));
      if (leaving()) return;
      capture();
      clearTimeout(hold);
      // Vẫn ở lại trang: cú chạm có thể đã làm trang tự cuộn chỗ khác. Đã sang trang khác thì đệm nút lùi đang làm lệch khối, đo lại là sai.
      hold = setTimeout(() => {
        if (!leaving() && target?.isConnected) capture();
      }, CLICK_HOLD_MS);
    };
    scroller.addEventListener('click', onClick, true);
    scroller.addEventListener('touchstart', forget, { passive: true });
    scroller.addEventListener('wheel', forget, { passive: true });
    return () => {
      clearTimeout(hold);
      scroller.removeEventListener('click', onClick, true);
      scroller.removeEventListener('touchstart', forget);
      scroller.removeEventListener('wheel', forget);
    };
  }, [key]);

  // Theo từng lượt điều hướng (`location.key`), không chỉ theo khoá: zmp-ui khoá phần tử trang theo pathname, nên PUSH lại đúng URL
  // lúc trang cũ còn đang trượt ra (Back rồi chạm ngay) dùng lại chính phần tử đó với scrollTop cũ, khoá không đổi.
  const { key: navKey, pathname } = useLocation();
  const cameFrom = usePreviousPathname();
  const seenNav = useRef<string | null>(null);
  useLayoutEffect(() => {
    const first = seenNav.current === null;
    seenNav.current = navKey;
    if (first) return;
    restoredFor.current = null;
    if (navType === 'POP') {
      eligibleKey.current = key;
      return;
    }
    // Thanh đáy mở tab bằng REPLACE: từ trang khác về mà gặp lại phần tử cũ chưa trượt ra hết thì vẫn là mở mới, chỉ REPLACE trong cùng trang mới giữ chỗ.
    if (navType !== 'PUSH' && (cameFrom === null || cameFrom === pathname)) return;
    const scroller = scrollerOf(anchorRef.current);
    if (scroller) scroller.scrollTop = 0;
    lastY.current = 0;
    saveScrollAnchor(ANCHOR_KEY_PREFIX + key, null);
    // navType, cameFrom cố ý không nằm trong deps: chỉ đọc chúng đúng lúc điều hướng.
  }, [key, navKey]);

  // Layout effect của trang chạy SAU layout effect của <Page> con (Page tự cuộn về 0 khi mount).
  useLayoutEffect(() => {
    if (!ready || restoredFor.current === key) return;
    restoredFor.current = key;
    if (eligibleKey.current !== key) return;
    const scroller = scrollerOf(anchorRef.current);
    const y = load(key);
    if (!scroller || y == null) return;
    const anchor = loadScrollAnchor(ANCHOR_KEY_PREFIX + key);
    if (anchor) {
      const end = () => INPUTS.forEach((type) => window.removeEventListener(type, cancel, true));
      const release = holdScrollAnchor(
        {
          root: scroller,
          top: () => scroller.getBoundingClientRect().top,
          y: () => scroller.scrollTop,
          maxY: () => scroller.scrollHeight - scroller.clientHeight,
          scrollTo: (to) => {
            scroller.scrollTop = to;
            lastY.current = scroller.scrollTop;
          },
        },
        anchor,
        y,
        end,
      );
      function cancel() {
        release();
        end();
      }
      INPUTS.forEach((type) => window.addEventListener(type, cancel, { capture: true, passive: true }));
      return cancel;
    }
    scroller.scrollTop = y;
    lastY.current = y;
    // Kiểm lại sau một nhịp và thử lại tới khi đạt hoặc quá RESTORE_MAX_MS: trang còn ngắn hơn lúc rời đi (lưới Gợi ý vẽ sau) làm trình duyệt kẹp
    // scrollTop, và <Page> của zmp tự cuộn về 0 ở layout effect của nó (chạy sau hook này khi hook nằm trong con của Page). Khách chạm/cuộn thì thôi.
    // Đạt rồi vẫn chưa xong: máy chậm thì đệm 48px của nút lùi còn được gỡ sau nhịp kiểm này, và trình duyệt chỉ kéo lệch 48px ở khung hình kế tiếp.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let reached = false;
    let height = -1;
    // Lúc khung hình đầu tiên sau lần đổi gần nhất đã vẽ xong và cú kéo của trình duyệt đã được sửa; `null` thì vị trí lệch còn có thể do trình duyệt.
    let paintedAt: number | null = null;
    const started = Date.now();
    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      INPUTS.forEach((type) => window.removeEventListener(type, stop, true));
    };
    INPUTS.forEach((type) => window.addEventListener(type, stop, { capture: true, passive: true }));
    const isOff = () => Math.abs(scroller.scrollTop - y) >= 1;
    /** Trả về vị trí có đổi thật không: trang ngắn hơn `y` thì trình duyệt kẹp lại, đặt bao nhiêu lần cũng vậy. */
    const put = () => {
      const before = scroller.scrollTop;
      if (!reached || isOff()) scroller.scrollTop = y;
      lastY.current = scroller.scrollTop;
      return scroller.scrollTop !== before;
    };
    const awaitPaint = () => {
      paintedAt = null;
      cancelAnimationFrame(frame);
      // Lượt gọi đầu chạy TRƯỚC khi khung hình đó vẽ, lượt sau mới chắc nó đã vẽ, và vị trí lệch lúc này là do trình duyệt kéo.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          put();
          paintedAt = Date.now();
        });
      });
    };
    const tick = () => {
      if (stopped) return;
      const relaid = scroller.scrollHeight !== height;
      if (reached && isOff() && !relaid && paintedAt !== null) return stop();
      height = scroller.scrollHeight;
      const moved = put();
      reached ||= scroller.scrollTop >= y - 1;
      if (relaid || moved) awaitPaint();
      const now = Date.now();
      if (now - started >= (reached ? WATCH_MAX_MS : RESTORE_MAX_MS) || (paintedAt !== null && now - paintedAt >= SETTLE_MS && reached)) return stop();
      timer = setTimeout(tick, RESTORE_RETRY_MS);
    };
    timer = setTimeout(tick, RESTORE_RETRY_MS);
    return stop;
  }, [key, ready]);

  return { anchorRef };
}
