import { useCallback } from 'react';
import { useLocation, useNavigate } from 'zmp-ui';
import { isRootPath } from '../components/nav-config';

export { isRootPath };

/** Phần dùng chung của `NavigateFunction` (react-router): đi tới đường dẫn, hoặc lùi/tiến theo số bước. */
export interface NavigateLike {
  (to: string, options?: { replace?: boolean; state?: unknown }): void;
  (delta: number): void;
}

export interface SmartNavigateOptions {
  replace?: boolean;
  state?: unknown;
  /** Trang ngay trước trang hiện tại trong lịch sử. Bỏ trống thì đọc từ vết `recordVisit`. */
  prevPath?: string;
}

/** Vị trí của mục lịch sử hiện tại do react-router ghi vào `history.state.idx`; 0 = mục đầu của phiên (mở thẳng link Zalo/QR). */
export function historyIdx(): number {
  if (typeof window === 'undefined') return 0;
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === 'number' && idx > 0 ? idx : 0;
}

export const canPop = (): boolean => historyIdx() > 0;

// Vết đường dẫn theo `idx`. Chỉ nằm trong bộ nhớ: nạp lại trang mất vết thì `smartNavigate` rơi về đẩy trang mới, không sai gì thêm.
const trail = new Map<number, string>();

export function recordVisit(fullPath: string): void {
  trail.set(historyIdx(), fullPath);
  const key = entryKey();
  if (climbNext && key !== undefined) climbed.add(key);
  climbNext = false;
}

export function previousPath(): string | undefined {
  const idx = historyIdx();
  return idx > 0 ? trail.get(idx - 1) : undefined;
}

/**
 * Số mục phải lùi để về lại `pathname` nếu nó nằm ngay trong hai mục trước (1 hoặc 2), không thì 0. Thanh đáy dùng để lùi thật về tab đã có trong
 * lịch sử thay vì thay mục (để lại hai mục liền nhau cùng một tab); nút lùi dùng để nhận ra lùi sẽ quay về chính màn đang đứng. `exact`: mục đó phải
 * đúng là đường dẫn trần, không kèm query, để chạm tab "Danh mục" không lùi về một danh sách đang lọc.
 */
export function stepsBackTo(pathname: string, exact = false): 0 | 1 | 2 {
  const idx = historyIdx();
  for (const n of [1, 2] as const) {
    const p = idx >= n ? trail.get(idx - n) : undefined;
    if (p !== undefined && (exact ? p : pathOnly(p)) === pathname) return n;
  }
  return 0;
}

/**
 * Chạm một tab gốc của thanh đáy: đặt lại ngăn xếp. Đang ở mục đầu của phiên thì thay mục đó; đang sâu `n` mục (trang khám phá, hoặc một tab gốc
 * do trang con đẩy lên) thì lùi thật `n` mục rồi mới thay, để tab gốc luôn nằm ở mục đầu: Back không dừng lại ở một bản sao của chính tab đó và
 * không rơi về trang con cũ. Mục đầu đã đúng là tab đích (đường dẫn trần) thì chỉ lùi.
 */
export function resetToRootTab(navigate: NavigateLike, tabPath: string): void {
  const depth = historyIdx();
  if (depth === 0) {
    navigate(tabPath, { replace: true });
    return;
  }
  if (trail.get(0) === tabPath) {
    navigate(-depth);
    return;
  }
  let done = false;
  const land = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', onPop);
    clearTimeout(timer);
    navigate(tabPath, { replace: true });
  };
  // react-router xử lý popstate trước (đăng ký từ lúc dựng router); thay mục ở lượt sau để nó đã đứng yên ở mục đầu.
  const onPop = () => setTimeout(land, 0);
  const timer = setTimeout(land, 600);
  window.addEventListener('popstate', onPop);
  navigate(-depth);
}

// Mục lịch sử (theo `key` react-router cấp cho từng mục) mà nút lùi đã thay bằng trang cha để thoát vòng: lùi tiếp ở đó phải leo lên trang cha kế,
// không `navigate(-1)` ngược vào đoạn vòng vừa thoát. Trang mới đẩy lên cùng vị trí mang key khác nên không dính.
const climbed = new Set<string>();
let climbNext = false;
const entryKey = (): string | undefined => {
  const key = typeof window === 'undefined' ? undefined : (window.history.state as { key?: unknown } | null)?.key;
  return typeof key === 'string' ? key : undefined;
};

/** Xoá vết (dùng cho test). */
export function resetNavTrail(): void {
  trail.clear();
  climbed.clear();
  climbNext = false;
}

function pathOnly(p: string): string {
  return p.split(/[?#]/)[0] ?? p;
}

/** Đích không kèm `?query` khớp trang trước theo pathname; đích có query phải khớp đủ để không lùi nhầm sang tab khác của cùng trang. */
function sameTarget(prev: string, target: string): boolean {
  if (prev === target) return true;
  return !/[?#]/.test(target) && pathOnly(prev) === target;
}

/**
 * Nút lùi: có lịch sử trước đó trong phiên thì lùi THẬT một mục (`navigate(-1)`), không đẩy thêm mục mới (Hồ sơ → Ví → Lùi không được thành
 * Hồ sơ → Ví → Hồ sơ). Mở thẳng trang con (idx 0) thì đi tới `fallbackPath` bằng `replace` để bấm tiếp còn leo lên được. Lùi mà chỉ đưa về chính
 * `currentPath` (mục trước cùng trang, khác tab/bộ lọc; hoặc vòng A → B → A) thì đi tới `parentPath` bằng `replace`, không lùi vòng.
 */
export function smartBack(navigate: NavigateLike, fallbackPath = '/', loop?: { currentPath: string; parentPath: string }): void {
  const key = entryKey();
  if (loop && canPop() && ((key !== undefined && climbed.has(key)) || stepsBackTo(loop.currentPath) !== 0)) {
    climbNext = true;
    navigate(loop.parentPath, { replace: true });
  } else if (canPop()) navigate(-1);
  else navigate(fallbackPath, { replace: true });
}

/**
 * Đi tới `targetPath` mà không chồng bản sao vào lịch sử:
 * - đích là tab gốc của thanh đáy và đang ở một tab gốc khác (hoặc cùng trang): thay mục hiện tại;
 * - đích chính là trang ngay trước (Giỏ → Thanh toán → Giỏ, Học viện → CTV → Học viện) và còn lịch sử: lùi một mục;
 * - còn lại đẩy trang mới như thường. Có `state` hoặc `replace` tường minh thì giữ đúng ý người gọi.
 */
export function smartNavigate(navigate: NavigateLike, currentPath: string, targetPath: string, options: SmartNavigateOptions = {}): void {
  const { prevPath = previousPath(), ...nav } = options;
  const target = pathOnly(targetPath);
  if (nav.replace === undefined && (target === currentPath || (isRootPath(target) && isRootPath(currentPath)))) {
    navigate(targetPath, { ...nav, replace: true });
    return;
  }
  if (nav.replace === undefined && nav.state === undefined && canPop() && prevPath !== undefined && sameTarget(prevPath, targetPath)) {
    navigate(-1);
    return;
  }
  // Không có tuỳ chọn thì gọi đúng như `navigate(to)` trần (mock và nhật ký điều hướng cũ không phải đổi).
  if (Object.keys(nav).length === 0) navigate(targetPath);
  else navigate(targetPath, nav);
}

/** `navigate` của zmp-ui đã bọc `smartNavigate`: `go('/cart')`. */
export function useSmartNavigate(): (targetPath: string, options?: SmartNavigateOptions) => void {
  const navigate = useNavigate() as unknown as NavigateLike;
  const { pathname } = useLocation();
  return useCallback((targetPath, options) => smartNavigate(navigate, pathname, targetPath, options), [navigate, pathname]);
}
