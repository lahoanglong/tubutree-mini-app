import { useEffect } from 'react';
import { captureScrollAnchor, holdScrollAnchor, loadScrollAnchor, saveScrollAnchor, type ScrollAnchor } from '@tubutree/app-core/scroll-anchor';

const PREFIX = 'tubu_scroll_web:';
const ANCHOR_PREFIX = 'tubu_scroll_web_at:';
// touchmove: tài liệu nạp lại thì khách có thể đã vuốt từ trước lúc hook gắn, touchstart khi đó đã qua.
const INPUTS = ['touchstart', 'touchmove', 'pointerdown', 'wheel', 'keydown'] as const;
const SAVE_DEBOUNCE_MS = 100;
const RETRY_MS = 50;
// Cuộn vô tận nạp từng trang: tới được độ sâu cũ cần vài vòng tải, máy chậm mất vài giây.
const MAX_MS = 4000;
const POP_WINDOW_MS = 2000;
// Trình duyệt tự khôi phục vị trí cũ của nó đè lên khoảng 30ms sau scrollTo (đo ở Chromium, CPU x5); 300ms là hơn mười lần số đó cho máy chậm.
const SETTLE_MS = 300;
// Sau một cú bấm, chuyển trang mềm co chiều cao trang và cuộn cửa sổ về đầu trước khi hook này gỡ: các cú cuộn đó không phải vị trí khách rời đi.
// Vị trí lúc bấm được giữ; hết nhịp này mà vẫn ở lại trang (bấm chip, mở hộp thoại) thì lấy lại vị trí hiện tại.
const CLICK_HOLD_MS = 1500;

// Mốc popstate gần nhất (Back/Forward). Trang mount ngay sau đó là quay lại; mở mới bằng link không có popstate nên luôn từ đầu trang.
let lastPopAt = 0;
if (typeof window !== 'undefined') window.addEventListener('popstate', () => (lastPopAt = Date.now()));

// Back/Forward về một tài liệu mới (trình duyệt không giữ trang trong bộ nhớ đệm back/forward): không có popstate, loại điều hướng nói lên điều đó.
// Chỉ lần mount đầu của tài liệu được dùng; chuyển trang mềm sau đó không phải Back.
let docNavChecked = false;
function consumeBackForwardLoad(): boolean {
  if (docNavChecked) return false;
  docNavChecked = true;
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    // Tài liệu nạp bằng Back vào trang khác (vd. /dang-nhap) rồi chuyển mềm sang đây không phải Back về trang này.
    return nav?.type === 'back_forward' && new URL(nav.name, location.href).pathname === location.pathname;
  } catch {
    return false;
  }
}

function read(key: string): number | null {
  try {
    const y = Number(sessionStorage.getItem(PREFIX + key));
    return Number.isFinite(y) && y > 0 ? y : null;
  } catch {
    return null;
  }
}

function write(key: string, y: number): void {
  try {
    sessionStorage.setItem(PREFIX + key, String(Math.round(y)));
  } catch {
    /* storage bị chặn: chỉ mất khôi phục cuộn */
  }
}

/**
 * Giữ vị trí cuộn của trang dài tải nội dung ở client (Trang chủ): Back từ PDP về đúng chỗ. Trang còn ngắn lúc mount nên trình duyệt kẹp
 * vị trí; thử lại tới khi đủ cao hoặc quá 4 giây, dừng ngay khi khách chạm/cuộn/gõ phím. Chỉ khôi phục khi mount ngay sau Back/Forward
 * (popstate, hoặc tài liệu mới nạp bằng Back/Forward khi trình duyệt không giữ trang trong bộ nhớ đệm).
 *
 * Rời trang bằng cách bấm vào một khối thì khôi phục theo chỗ của khối đó trên màn hình (app-core/scroll-anchor); số px chỉ để dùng khi không có neo.
 */
export function useWindowScrollRestore(key: string): void {
  useEffect(() => {
    let lastY = window.scrollY;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let restoring = false;
    let clickY: number | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      // Cú cuộn do chính lần khôi phục gây ra (có thể đang bị kẹp) hoặc do chuyển trang sau cú bấm không ghi đè vị trí đã lưu.
      if (restoring || clickY != null) return;
      lastY = window.scrollY;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => write(key, lastY), SAVE_DEBOUNCE_MS);
    };
    const anchorKey = ANCHOR_PREFIX + key;
    // Lăn chuột bắn sự kiện liên tục: chỉ đụng sessionStorage khi thật sự có neo để xoá.
    let anchored = true;
    const keepAnchor = (anchor: ScrollAnchor | null) => {
      if (anchor || anchored) saveScrollAnchor(anchorKey, anchor);
      anchored = anchor != null;
    };
    const onClick = (e: Event) => {
      // Bàn phím và trình đọc màn hình chỉ phát click, không có pointerdown: bấm lúc đang khôi phục cũng là khách đã chọn chỗ.
      stop();
      const target = e.target as Element | null;
      clickY = window.scrollY;
      // Ghi ngay: nạp cứng sang trang khác không chạy cleanup.
      write(key, clickY);
      keepAnchor(captureScrollAnchor(target, 0));
      clearTimeout(saveTimer);
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => {
        clickY = null;
        lastY = window.scrollY;
        write(key, lastY);
        // Khách đã tự cuộn trong nhịp này thì neo bị xoá rồi, đừng dựng lại.
        if (anchored) keepAnchor(target?.isConnected ? captureScrollAnchor(target, 0) : null);
      }, CLICK_HOLD_MS);
    };

    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let release: (() => void) | undefined;
    let stopped = false;
    const stop = () => {
      stopped = true;
      // Chỉ lúc đang khôi phục mới lấy vị trí hiện tại (onScroll bỏ qua các cú cuộn đó); rời trang không qua khôi phục thì giữ vị trí đã ghi nhận.
      if (restoring) lastY = window.scrollY;
      restoring = false;
      clearTimeout(retryTimer);
      release?.();
    };
    // Khách tự cuộn từ đây nên chỗ của lần bấm trước hết đúng. Cú bấm (nếu có) tới sau các sự kiện này và ghi neo mới.
    const onInput = () => {
      stop();
      keepAnchor(null);
    };
    const viaBackDoc = consumeBackForwardLoad();
    const y = viaBackDoc || Date.now() - lastPopAt < POP_WINDOW_MS ? read(key) : null;
    const anchor = y != null ? loadScrollAnchor(anchorKey) : null;
    if (y == null) keepAnchor(null);
    if (y != null && anchor) {
      restoring = true;
      release = holdScrollAnchor(
        {
          root: document,
          top: () => 0,
          y: () => window.scrollY,
          maxY: () => document.documentElement.scrollHeight - window.innerHeight,
          scrollTo: (to) => window.scrollTo(0, to),
        },
        anchor,
        y,
        stop,
      );
    } else if (y != null) {
      const started = Date.now();
      window.scrollTo(0, y);
      lastY = window.scrollY;
      restoring = true;
      let stableMs = 0;
      const tick = () => {
        if (stopped) return;
        window.scrollTo(0, y);
        // Tới đích chưa đủ: trình duyệt còn có thể tự khôi phục vị trí cũ của nó sau popstate và kéo ngược. Giữ thêm một nhịp ngắn.
        stableMs = window.scrollY >= y - 1 ? stableMs + RETRY_MS : 0;
        if (stableMs >= SETTLE_MS || Date.now() - started >= MAX_MS) return stop();
        retryTimer = setTimeout(tick, RETRY_MS);
      };
      retryTimer = setTimeout(tick, RETRY_MS);
    }
    for (const type of INPUTS) window.addEventListener(type, onInput, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('click', onClick, true);
    return () => {
      const interrupted = restoring;
      stop();
      clearTimeout(saveTimer);
      clearTimeout(holdTimer);
      for (const type of INPUTS) window.removeEventListener(type, onInput);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('click', onClick, true);
      // Rời trang giữa lúc đang khôi phục: giữ vị trí đã lưu, không ghi vị trí bị kẹp.
      if (!interrupted) write(key, clickY ?? lastY);
    };
  }, [key]);
}
