// Độ sâu điều hướng trong web, ghi thẳng vào history.state của từng mục lịch sử.
// history.length không dùng được (tính cả các mục trước khi khách vào site) và bộ đếm popstate không phân biệt Back với Forward hay replace với push.
// Mỗi pushState/replaceState đi qua đây đều được đóng dấu: push = độ sâu hiện tại + 1, replace = giữ nguyên. Back/Forward/F5 đứng lại đúng mục
// đã đóng dấu nên không cần đoán. Mục chưa có dấu (vào thẳng link, tab mới, trang ngoài Next) tính độ sâu 0.
// Cùng lúc push, đường dẫn trang đang đứng (pathname + query) được ghi thành `tubuPrev` trên mục MỚI: đó là "trang ngay trước" trong lịch sử, để
// liên kết như "Về giỏ hàng" biết khi nào nên lùi thật (router.back) thay vì đẩy thêm một bản sao của trang trước (Giỏ → Thanh toán → Giỏ). replace giữ nguyên
// `tubuPrev` của mục hiện tại vì mục đứng trước nó trong lịch sử không đổi. Bản Mini App làm việc này bằng vết trong bộ nhớ (lib/smart-nav.ts).
// `tubuPrev2` là trang đứng trước `tubuPrev` (hai mục về trước): đủ để nút lùi và thanh đáy nhận ra vòng A → B → A mà không cần giữ cả vết lịch sử.
const KEY = 'tubuDepth';
const PREV = 'tubuPrev';
const PREV2 = 'tubuPrev2';
// `tubuStep`: mục do trang tự đẩy cho một bước trong chính nó (`shallowPush`, vd mở một khối của trình dựng gian hàng) để Back đóng bước đó.
const STEP = 'tubuStep';

function currentState(): Record<string, unknown> | null {
  const s: unknown = typeof window === 'undefined' ? null : window.history.state;
  return s && typeof s === 'object' ? (s as Record<string, unknown>) : null;
}

export function historyDepth(): number {
  const n = currentState()?.[KEY];
  return typeof n === 'number' && n > 0 ? n : 0;
}

/** Trang ngay trước trang hiện tại trong lịch sử web (pathname + query), chỉ khi mục hiện tại có độ sâu; mở thẳng link, F5 mục chưa dấu thì không có. */
export function previousPath(): string | undefined {
  if (historyDepth() === 0) return undefined;
  const p = currentState()?.[PREV];
  return typeof p === 'string' && p !== '' ? p : undefined;
}

/** Trang đứng trước trang ngay trước (hai mục về trước), chỉ khi lịch sử trong web đủ sâu. */
export function previousPath2(): string | undefined {
  if (historyDepth() < 2) return undefined;
  const p = currentState()?.[PREV2];
  return typeof p === 'string' && p !== '' ? p : undefined;
}

const pathOnly = (p: string): string => p.split(/[?#]/)[0] ?? p;

/**
 * Số mục phải lùi để về lại `pathname` nếu nó nằm ngay trong hai mục trước (1 hoặc 2), không thì 0. Thanh đáy và link giữa các tab gốc dùng số này
 * để lùi thật thay vì chồng thêm một bản sao của tab đã có trong lịch sử. `exact`: mục đó phải đúng là đường dẫn trần, không kèm query, để chạm tab
 * "Danh mục" không lùi về một danh sách đang lọc.
 */
export function stepsBackTo(pathname: string, exact = false): 0 | 1 | 2 {
  const hit = (p: string | undefined) => p !== undefined && (exact ? p : pathOnly(p)) === pathname;
  if (hit(previousPath())) return 1;
  return hit(previousPath2()) ? 2 : 0;
}

/**
 * Lùi một mục có đưa khách về chính màn đang đứng không: trang trước cùng pathname (chỉ đổi tab, bộ lọc, hash), hoặc trang trước nữa là màn này
 * (A → B → A, lùi tới B rồi B lại lùi về A). Gặp vậy nút lùi đi thẳng tới trang cha thay vì lùi. Mục do trang tự đẩy cho một bước của chính nó
 * (`tubuStep`) thì không tính: lùi một mục ở đó là đóng bước, đúng ý trang.
 */
export function backWouldLoop(pathname: string): boolean {
  const steps = stepsBackTo(pathname);
  return steps === 2 || (steps === 1 && currentState()?.[STEP] !== true);
}

let climbTo: string | null = null;

/**
 * Gọi ngay trước `router.replace(target)` khi nút lùi thoát vòng: mục thay thế được đóng dấu độ sâu 0 (bỏ luôn trang trước), nên bấm lùi tiếp
 * sẽ leo dần lên trang cha chứ không lùi ngược vào đoạn lịch sử vòng vừa thoát. Chỉ áp cho replaceState tới đúng `target`; khách kịp bấm sang trang
 * khác (pushState) trước khi replace xong thì bỏ.
 */
export function climbOnNextReplace(target: string): void {
  climbTo = pathOnly(target);
}

/**
 * Đích khớp trang trước theo pathname. Đích có `?query` hay `#` phải khớp đủ để không lùi nhầm sang tab khác của cùng trang
 * (`/uu-dai?tab=wallet` khác `/uu-dai`); đích trần chấp nhận trang trước có query.
 */
export function pathMatchesPrevious(target: string): boolean {
  const prev = previousPath();
  if (prev === undefined) return false;
  if (prev === target) return true;
  return !/[?#]/.test(target) && pathOnly(prev) === target;
}

/**
 * `router.push(href)` nhưng nếu `href` chính là trang ngay trước và còn lịch sử trong web thì lùi một mục: Giỏ → Thanh toán → "Về giỏ" không thành
 * Giỏ → Thanh toán → Giỏ (bản sao), nút Back sau đó không bị dội về Thanh toán.
 */
export function pushOrBack(router: { back: () => void; push: (href: string) => void }, href: string): void {
  if (historyDepth() > 0 && pathMatchesPrevious(href)) router.back();
  else router.push(href);
}

/**
 * Chạm một tab gốc của thanh đáy: đặt lại ngăn xếp trong web. Độ sâu 0 thì thay mục hiện tại; sâu `n` mục thì lùi thật `n` mục (về mục đầu của
 * lượt vào site) rồi mới thay, để tab gốc luôn nằm ở mục đầu: Back không dừng ở bản sao của chính tab đó và không rơi về trang con cũ.
 * Mục đầu đã đúng là tab đích (đường dẫn trần) thì chỉ lùi.
 */
export function resetToRootTab(replace: (href: string) => void, href: string): void {
  const depth = historyDepth();
  if (depth === 0) {
    replace(href);
    return;
  }
  let done = false;
  const land = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', onPop);
    clearTimeout(timer);
    if (`${window.location.pathname}${window.location.search}` !== href) replace(href);
  };
  // App Router xử lý popstate của nó trước; thay mục ở lượt sau để không chen vào lượt khôi phục trang đó.
  const onPop = () => setTimeout(land, 0);
  const timer = setTimeout(land, 600);
  window.addEventListener('popstate', onPop);
  window.history.go(-depth);
}

// Chỉ đóng dấu state dạng object (Next luôn truyền object); state null/ngoài ý muốn giữ nguyên để không làm Next hiểu sai mục lịch sử.
const stamp = (state: unknown, depth: number, prev: string | undefined, prev2: string | undefined, step = false) =>
  state && typeof state === 'object'
    ? { ...(state as object), [KEY]: depth, [PREV]: prev ?? '', [PREV2]: prev2 ?? '', ...(step ? { [STEP]: true } : {}) }
    : state;

const targetPath = (url: string | URL | null | undefined): string | null => {
  if (url === null || url === undefined) return null;
  try {
    return new URL(String(url), window.location.href).pathname;
  } catch {
    return null;
  }
};

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

const PATCHED = Symbol.for('tubu.history.depth');

export function trackHistoryDepth(): void {
  if (typeof window === 'undefined') return;
  const h = window.history as History & { [PATCHED]?: true };
  if (h[PATCHED]) return;
  h[PATCHED] = true;
  const push = h.pushState;
  const replace = h.replaceState;
  h.pushState = function pushState(this: History, state, unused, url) {
    climbTo = null;
    const here = `${window.location.pathname}${window.location.search}`;
    return push.call(this, stamp(state, historyDepth() + 1, here, historyDepth() > 0 ? str(currentState()?.[PREV]) : undefined), unused, url);
  };
  h.replaceState = function replaceState(this: History, state, unused, url) {
    if (climbTo !== null && targetPath(url) === climbTo) {
      climbTo = null;
      return replace.call(this, stamp(state, 0, undefined, undefined), unused, url);
    }
    const cur = currentState();
    return replace.call(this, stamp(state, historyDepth(), str(cur?.[PREV]), str(cur?.[PREV2]), cur?.[STEP] === true), unused, url);
  };
}

// Cài ngay khi module được nạp (trước khi React hydrate): lúc hydrate, App Router của Next ghi lại state của mục hiện tại bằng replaceState,
// nếu cài muộn hơn (trong effect) thì F5 ở trang sâu làm mất dấu và nút lùi tưởng chưa có lịch sử.
trackHistoryDepth();
