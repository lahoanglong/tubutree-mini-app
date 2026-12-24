/**
 * Neo cuộn của Trang chủ, dùng chung Mini App và web: nhớ khối khách vừa chạm đang ở đâu TRÊN MÀN HÌNH, không chỉ nhớ số px đã cuộn.
 *
 * Số px một mình không đủ. Chạm vào một món là dải "Đã xem gần đây" mọc ra phía trên lưới (292px), đệm nút lùi của Mini App (48px) còn đó hay đã gỡ tuỳ máy
 * nhanh chậm: Back về cùng số px thì khách thấy chỗ khác. Trình duyệt tự giữ neo chỉ đỡ được một phần, và Safari đời cũ không có.
 */
export interface ScrollAnchor {
  /** Tên khối (`data-home-block`, hoặc `data-scroll-anchor` cho vùng không phải khối được theo dõi). */
  id: string;
  /** Đỉnh khối so với đỉnh khung cuộn, px. */
  top: number;
}

const SELECTOR = '[data-home-block],[data-scroll-anchor]';
const TICK_MS = 50;
/** Lưới cuộn vô tận nạp từng trang và API chậm: tới được độ sâu cũ, hết đổi chiều cao, cần vài giây. */
const HOLD_MS = 4000;
/** Ngay sau Back trình duyệt còn tự đặt lại vị trí của nó; đứng yên đủ nhịp này rồi thì cú cuộn không do trang đổi cao là của khách. */
const SETTLE_MS = 300;

/** app-core không nạp kiểu DOM: chỉ khai những gì hàm đọc, `Element` và `ParentNode` thật đều khớp. */
export interface AnchorElementLike {
  getAttribute(name: string): string | null;
  getBoundingClientRect(): { top: number };
}
export interface AnchorTargetLike {
  closest(selector: string): AnchorElementLike | null;
}
export interface AnchorRootLike {
  querySelectorAll(selector: string): ArrayLike<AnchorElementLike>;
}

const idOf = (el: AnchorElementLike): string | null => el.getAttribute('data-home-block') ?? el.getAttribute('data-scroll-anchor');

/** Khối dính đầu trang (ô tìm, chuông, giỏ) luôn ở một chỗ trên màn hình dù cuộn tới đâu, nên không nói được khách đang ở đâu. */
function isSticky(el: AnchorElementLike): boolean {
  const style = (globalThis as { getComputedStyle?: (e: unknown) => { position: string } }).getComputedStyle;
  return style?.(el).position === 'sticky';
}

/** `null` khi chạm ngoài mọi khối hoặc trong khối dính: bên gọi dùng vị trí px như thường. */
export function captureScrollAnchor(target: AnchorTargetLike | null, viewportTop: number): ScrollAnchor | null {
  const el = target?.closest(SELECTOR);
  const id = el && !isSticky(el) && idOf(el);
  return id ? { id, top: el.getBoundingClientRect().top - viewportTop } : null;
}

/** Số px phải cuộn thêm để khối về đúng chỗ cũ; `null` khi khối chưa dựng. */
export function scrollAnchorDelta(root: AnchorRootLike, anchor: ScrollAnchor, viewportTop: number): number | null {
  const el = Array.from(root.querySelectorAll(SELECTOR)).find((e) => idOf(e) === anchor.id);
  if (!el) return null;
  const delta = el.getBoundingClientRect().top - viewportTop - anchor.top;
  return Math.abs(delta) < 1 ? 0 : delta;
}

/** Đọc và ghi neo trong sessionStorage; storage bị chặn thì chỉ mất neo, còn vị trí px. */
export function loadScrollAnchor(key: string): ScrollAnchor | null {
  try {
    const m = /^(-?\d+(?:\.\d+)?)\|(.+)$/.exec(sessionStorage.getItem(key) ?? '');
    return m ? { id: m[2]!, top: Number(m[1]) } : null;
  } catch {
    return null;
  }
}

export function saveScrollAnchor(key: string, anchor: ScrollAnchor | null): void {
  try {
    if (anchor) sessionStorage.setItem(key, `${anchor.top.toFixed(2)}|${anchor.id}`);
    else sessionStorage.removeItem(key);
  } catch {
    /* storage bị chặn */
  }
}

export interface ScrollBox {
  root: AnchorRootLike;
  /** Đỉnh khung cuộn so với màn hình. */
  top(): number;
  y(): number;
  maxY(): number;
  scrollTo(y: number): void;
}

/**
 * Đưa khối về đúng chỗ cũ rồi canh thêm tối đa 4 giây: khối phía trên đổi cao muộn thì kéo theo. Khối chưa dựng thì tạm dùng `fallbackY`.
 * Bên gọi tự dừng khi khách chạm, lăn hay gõ phím; khách cuộn không qua các cú đó (thanh trạng thái iPhone) thì hàm tự nhận ra và thôi.
 * Trả về hàm dừng; `onEnd` chỉ được gọi khi hàm tự dừng.
 */
export function holdScrollAnchor(box: ScrollBox, anchor: ScrollAnchor, fallbackY: number, onEnd: () => void): () => void {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let steadySince: number | null = null;
  // Vị trí cuộn đổi mà trang không đổi chưa chắc là khách: thẻ BÊN TRONG khối đổi cao thì trình duyệt cũng tự đẩy vài chục px, và ngay sau Back nó còn
  // đặt lại vị trí cũ của nó. Cú đó nhảy một lần rồi thôi; khách cuộn thì trôi tiếp cùng chiều (`drift` đếm số nhịp liền) hoặc về tới đỉnh.
  let drift = 0;
  let lastMoved = 0;
  let lastOffset: number | null | undefined;
  let lastMaxY = 0;
  let lastY = box.y();
  // Không thấy khối (ô khuyến mãi đổi biến thể, đợt giờ vàng đã hết): đứng yên ở số px đủ nhịp là thôi ép, chỉ còn chờ khối hiện ra.
  let fallbackDone = false;
  const step = () => {
    const now = Date.now();
    const y = box.y();
    const maxY = box.maxY();
    const delta = scrollAnchorDelta(box.root, anchor, box.top());
    const offset = delta === null ? null : delta + y;
    const relaid =
      lastOffset === undefined || (offset === null || lastOffset === null ? offset !== lastOffset : Math.abs(offset - lastOffset) >= 1) || Math.abs(maxY - lastMaxY) >= 1;
    const moved = y - lastY;
    if (relaid) {
      // Trình duyệt có thể kéo vị trí cuộn ở khung hình sau lần đổi chiều cao, nên đếm lại nhịp đứng yên từ đầu.
      steadySince = null;
      drift = 0;
    } else if (Math.abs(moved) < 1) drift = 0;
    else drift = drift > 0 && moved * lastMoved > 0 ? drift + 1 : 1;
    lastMoved = moved;

    // Trang còn ngắn thì đích là đáy trang: đứng yên ở đó cũng là đứng yên, để khách rời đi không bị kéo xuống lại.
    const target = Math.max(0, Math.min(delta === null ? fallbackY : y + delta, maxY));
    const steady = steadySince !== null && now - steadySince >= SETTLE_MS;
    if (delta === null && steady) fallbackDone = true;
    if (drift >= (steady ? 2 : 3) || (steady && drift > 0 && y < 1)) return onEnd();
    if (Math.abs(y - target) < 1) steadySince ??= now;
    else if (!(steady && drift > 0) && !(delta === null && fallbackDone)) {
      steadySince = null;
      box.scrollTo(target);
    }
    lastOffset = offset;
    lastY = box.y();
    lastMaxY = maxY;
    if (Date.now() - started >= HOLD_MS) return onEnd();
    timer = setTimeout(step, TICK_MS);
  };
  step();
  return () => clearTimeout(timer);
}
