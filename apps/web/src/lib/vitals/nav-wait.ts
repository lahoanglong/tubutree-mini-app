import { VITAL_MAX } from '@tubutree/shared-types';
import { NAV_FAILED_EVENT } from '@/lib/notice';

/** Quá chừng này mà trang mới chưa hiện thì ghi là không xong (cùng mức `NAV_STUCK_MS` của thanh chuyển trang). */
export const NAV_LIMIT_MS = 15_000;
/** Khung chờ che từ một phần tám màn hình trở lên thì khách vẫn đang chờ; ít hơn là một khối phụ của trang đã hiện. */
const WAITING_SHARE = 1 / 8;
const WAITING = '[data-skeleton],.tubu-skeleton,[aria-busy="true"]:not(button)';

/** Trang mới đã có nội dung và màn hình đầu không còn khung chờ đáng kể. */
function mainShown(main: Element): boolean {
  if (!main.textContent?.trim() && !main.querySelector('img,svg,canvas')) return false;
  const height = window.innerHeight;
  const spans = Array.from(document.querySelectorAll(WAITING), (el): [number, number] => {
    if (el.closest('[role="dialog"],[hidden]')) return [0, 0];
    const box = el.getBoundingClientRect();
    return box.width ? [Math.max(0, box.top), Math.min(height, box.bottom)] : [0, 0];
  }).sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let reached = 0;
  for (const [top, bottom] of spans) {
    if (bottom <= Math.max(top, reached)) continue;
    covered += bottom - Math.max(top, reached);
    reached = bottom;
  }
  return covered < height * WAITING_SHARE;
}

/**
 * Đo mỗi lượt chuyển trang từ `tubu:nav-start` tới khung hình đầu tiên có nội dung chính của trang mới. `report` nhận đường dẫn thật: nơi gọi phải đổi sang
 * mẫu đường dẫn trước khi gửi đi. Không xong (`done` false): quá 15 giây, thanh chuyển trang báo hỏng, trang lỗi hiện ra, hoặc trang bị tải lại hay đóng lúc còn chờ.
 * Khách ẩn trang hay bấm lùi giữa chừng thì bỏ lượt đó, vì trình duyệt ngừng vẽ nên không biết khách đã chờ bao lâu.
 */
export function watchNavWait(report: (path: string, ms: number, done: boolean) => void): () => void {
  let nav: { from: string; to: string; at: number } | null = null;
  let frame = 0;

  const end = (done: boolean) => {
    if (!nav) return;
    const ms = performance.now() - nav.at;
    const path = window.location.pathname === nav.from ? nav.to : window.location.pathname;
    nav = null;
    // Lớn hơn trần là máy đã ngủ giữa chừng.
    if (ms <= VITAL_MAX.NAV) report(path, ms, done);
  };
  const look = () => {
    frame = 0;
    if (!nav) return;
    if (performance.now() - nav.at > NAV_LIMIT_MS) return end(false);
    const main = window.location.pathname === nav.from ? null : document.getElementById('main-content');
    if (main?.querySelector('[data-page-error]')) return end(false);
    if (main && mainShown(main)) {
      const mine = nav;
      // Khung hình này còn chưa vẽ xong: việc kế tiếp trong hàng đợi chạy sau khi trình duyệt vẽ.
      setTimeout(() => nav === mine && end(true));
      return;
    }
    frame = requestAnimationFrame(look);
  };
  const onStart = (e: Event) => {
    let url: URL;
    try {
      url = new URL(String((e as CustomEvent).detail), window.location.href);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin) return;
    const from = window.location.pathname;
    if (url.pathname === from) {
      // Còn ở trang cũ thì Next bỏ lượt đang chờ. Đã sang trang mới thì đây chỉ là trang đó tự ghi thêm tham số.
      if (nav?.from === from) nav = null;
      return;
    }
    // Cùng một lần chờ của khách: bấm lại đúng link đó, hoặc trang vừa tới còn khung chờ đã tự chuyển tiếp.
    const same = nav && (nav.from === from ? nav.to === url.pathname : (e as Event & { replace?: boolean }).replace);
    nav = { from, to: url.pathname, at: same ? nav!.at : performance.now() };
    frame ||= requestAnimationFrame(look);
  };
  const drop = () => {
    nav = null;
  };
  const onVisibility = () => document.visibilityState === 'hidden' && drop();
  const onFail = () => end(false);

  window.addEventListener('tubu:nav-start', onStart);
  window.addEventListener(NAV_FAILED_EVENT, onFail);
  window.addEventListener('pagehide', onFail, true);
  window.addEventListener('popstate', drop);
  document.addEventListener('visibilitychange', onVisibility, true);
  return () => {
    drop();
    cancelAnimationFrame(frame);
    window.removeEventListener('tubu:nav-start', onStart);
    window.removeEventListener(NAV_FAILED_EVENT, onFail);
    window.removeEventListener('pagehide', onFail, true);
    window.removeEventListener('popstate', drop);
    document.removeEventListener('visibilitychange', onVisibility, true);
  };
}
