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

export function captureScrollAnchor(target: AnchorTargetLike | null, viewportTop: number): ScrollAnchor | null {
  const el = target?.closest(SELECTOR);
  const id = el && idOf(el);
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
  // Vị trí cuộn đổi khi trang đứng yên chưa chắc là khách: thẻ BÊN TRONG khối đổi cao thì trình duyệt cũng tự đẩy vài chục px mà khối và chiều cao trang
  // không đổi. Cú đẩy đó nhảy một lần rồi thôi; khách cuộn thì trôi tiếp cùng chiều hoặc về tới đỉnh. Nên thấy lệch thì chờ thêm một nhịp (`drift`) rồi mới kéo.
  let drift = 0;
  let lastOffset = 0;
  let lastMaxY = 0;
  let lastY = 0;
  const step = () => {
    const delta = scrollAnchorDelta(box.root, anchor, box.top());
    const y = box.y();
    if (delta === null) {
      steadySince = null;
      if (Math.abs(y - fallbackY) >= 1) box.scrollTo(fallbackY);
    } else {
      const offset = delta + y;
      // Trang vừa đổi thì đếm lại từ đầu: trình duyệt có thể kéo vị trí cuộn ở khung hình sau, không cùng nhịp với lần đổi chiều cao.
      if (Math.abs(offset - lastOffset) >= 1 || Math.abs(box.maxY() - lastMaxY) >= 1) steadySince = null;
      const steady = steadySince !== null && Date.now() - steadySince >= SETTLE_MS;
      const moved = steady ? y - lastY : 0;
      if (delta === 0) {
        steadySince ??= Date.now();
        drift = 0;
      } else if (steady && (y < 1 || moved * drift > 0)) {
        return onEnd();
      } else if (Math.abs(moved) >= 1) {
        drift = moved;
      } else {
        steadySince = null;
        drift = 0;
        box.scrollTo(y + delta);
      }
      lastOffset = offset;
    }
    lastY = box.y();
    lastMaxY = box.maxY();
    if (Date.now() - started >= HOLD_MS) return onEnd();
    timer = setTimeout(step, TICK_MS);
  };
  step();
  return () => clearTimeout(timer);
}
