import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureScrollAnchor, holdScrollAnchor, loadScrollAnchor, saveScrollAnchor, scrollAnchorDelta, type AnchorElementLike, type ScrollBox } from './scroll-anchor';

/** Khối giả: chỉ có những gì hàm đọc (app-core chạy test không có DOM). */
const block = (attrs: Record<string, string>, top: number | (() => number)): AnchorElementLike => ({
  getAttribute: (n) => attrs[n] ?? null,
  getBoundingClientRect: () => ({ top: typeof top === 'number' ? top : top() }),
});
const inside = (parent: AnchorElementLike | null) => ({ closest: () => parent });
const root = (...els: AnchorElementLike[]) => ({ querySelectorAll: () => els });

describe('captureScrollAnchor', () => {
  it('ghi tên khối chứa chỗ chạm và khoảng cách từ đỉnh khung cuộn tới đỉnh khối', () => {
    expect(captureScrollAnchor(inside(block({ 'data-home-block': 'suggest' }, -120.5)), 56)).toEqual({ id: 'suggest', top: -176.5 });
  });
  it('vùng không phải khối được theo dõi thì dùng data-scroll-anchor', () => {
    expect(captureScrollAnchor(inside(block({ 'data-scroll-anchor': 'more-shelves' }, 40)), 0)).toEqual({ id: 'more-shelves', top: 40 });
  });
  it('khối dính đầu trang (ô tìm, chuông, giỏ) luôn ở một chỗ trên màn hình dù cuộn tới đâu: không làm neo được', () => {
    const header = block({ 'data-home-block': 'search' }, 0);
    vi.stubGlobal('getComputedStyle', (el: unknown) => ({ position: el === header ? 'sticky' : 'static' }));
    expect(captureScrollAnchor(inside(header), 0)).toBeNull();
    expect(captureScrollAnchor(inside(block({ 'data-home-block': 'suggest' }, 40)), 0)).toEqual({ id: 'suggest', top: 40 });
    vi.unstubAllGlobals();
  });
  it('chạm ngoài mọi khối, hay không có phần tử: không có neo', () => {
    expect(captureScrollAnchor(inside(null), 0)).toBeNull();
    expect(captureScrollAnchor(null, 0)).toBeNull();
  });
});

describe('scrollAnchorDelta', () => {
  const anchor = { id: 'suggest', top: 100 };
  it('khối bị đẩy xuống 292px thì phải cuộn thêm 292px', () => {
    expect(scrollAnchorDelta(root(block({ 'data-home-block': 'purchased' }, 0), block({ 'data-home-block': 'suggest' }, 392)), anchor, 0)).toBe(292);
  });
  it('lệch dưới 1px coi như đúng chỗ (không giằng vì số lẻ)', () => {
    expect(scrollAnchorDelta(root(block({ 'data-home-block': 'suggest' }, 100.6)), anchor, 0)).toBe(0);
  });
  it('khối chưa dựng: null', () => {
    expect(scrollAnchorDelta(root(block({ 'data-home-block': 'purchased' }, 0)), anchor, 0)).toBeNull();
  });
});

describe('lưu và đọc neo', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('đọc lại đúng giá trị đã ghi; ghi null là xoá', () => {
    saveScrollAnchor('k', { id: 'suggest', top: -176.53 });
    expect(loadScrollAnchor('k')).toEqual({ id: 'suggest', top: -176.53 });
    saveScrollAnchor('k', null);
    expect(store.has('k')).toBe(false);
    expect(loadScrollAnchor('k')).toBeNull();
  });
  it.each(['', 'abc', '12', '|suggest', 'x|suggest', '12|'])('giá trị hỏng %j: không có neo', (raw) => {
    store.set('k', raw);
    expect(loadScrollAnchor('k')).toBeNull();
  });
  it('storage bị chặn: không ném lỗi', () => {
    vi.stubGlobal('sessionStorage', undefined);
    expect(() => saveScrollAnchor('k', { id: 'a', top: 1 })).not.toThrow();
    expect(loadScrollAnchor('k')).toBeNull();
  });
});

describe('holdScrollAnchor', () => {
  let y = 0;
  let maxY = 5000;
  let blockAt = 1000;
  let built = true;
  let sets = 0;
  const el = block({ 'data-home-block': 'suggest' }, () => blockAt - y);
  const box: ScrollBox = {
    root: { querySelectorAll: () => (built ? [el] : []) },
    top: () => 0,
    y: () => y,
    maxY: () => maxY,
    scrollTo: (to) => {
      sets += 1;
      y = Math.max(0, Math.min(to, maxY));
    },
  };
  const anchor = { id: 'suggest', top: 158 };
  beforeEach(() => {
    vi.useFakeTimers();
    y = 0;
    maxY = 5000;
    blockAt = 1000;
    built = true;
    sets = 0;
  });
  afterEach(() => vi.useRealTimers());

  it('khối chưa dựng thì dùng vị trí px; dựng xong thì về đúng chỗ', () => {
    built = false;
    holdScrollAnchor(box, anchor, 900, vi.fn());
    expect(y).toBe(900);
    built = true;
    vi.advanceTimersByTime(50);
    expect(blockAt - y).toBe(158);
  });

  it('trang còn ngắn (bị kẹp) thì thử lại tới khi đủ cao', () => {
    maxY = 300;
    holdScrollAnchor(box, anchor, 842, vi.fn());
    expect(y).toBe(300);
    vi.advanceTimersByTime(1000);
    maxY = 5000;
    vi.advanceTimersByTime(50);
    expect(y).toBe(842);
  });

  it('trang co lại nên trình duyệt kẹp vị trí khi đã đứng yên: không coi là khách cuộn', () => {
    const onEnd = vi.fn();
    holdScrollAnchor(box, anchor, 842, onEnd);
    vi.advanceTimersByTime(600);
    maxY = 500;
    y = 500;
    vi.advanceTimersByTime(100);
    maxY = 5000;
    vi.advanceTimersByTime(50);
    expect(onEnd).not.toHaveBeenCalled();
    expect(y).toBe(842);
  });

  it('khung chờ dưới khối thu lại 240px, trình duyệt neo theo phần bên dưới nên kéo trang lên 240px: không coi là khách cuộn, đưa về đúng chỗ', () => {
    const onEnd = vi.fn();
    holdScrollAnchor(box, anchor, 842, onEnd);
    vi.advanceTimersByTime(600);
    maxY -= 240;
    y -= 240;
    vi.advanceTimersByTime(50);
    expect(onEnd).not.toHaveBeenCalled();
    expect(y).toBe(842);
  });

  it('trang co lại ở nhịp này, trình duyệt kéo vị trí cuộn ở nhịp sau: vẫn không coi là khách cuộn', () => {
    const onEnd = vi.fn();
    holdScrollAnchor(box, anchor, 842, onEnd);
    vi.advanceTimersByTime(600);
    maxY -= 240;
    vi.advanceTimersByTime(50);
    y -= 212;
    vi.advanceTimersByTime(50);
    expect(onEnd).not.toHaveBeenCalled();
    expect(y).toBe(842);
  });

  it('thẻ bên trong khối đổi cao nên trình duyệt đẩy trang 28px, khối và chiều cao trang không đổi: không coi là khách cuộn, đưa về đúng chỗ', () => {
    const onEnd = vi.fn();
    holdScrollAnchor(box, anchor, 842, onEnd);
    vi.advanceTimersByTime(700);
    y += 28;
    vi.advanceTimersByTime(100);
    expect(onEnd).not.toHaveBeenCalled();
    expect(y).toBe(842);
    maxY -= 240;
    y -= 240;
    vi.advanceTimersByTime(50);
    expect(y).toBe(842);
  });

  it('trang trôi liên tiếp về đầu (chạm thanh trạng thái iPhone): là khách cuộn, thôi canh và không kéo ngược lần nào', () => {
    const onEnd = vi.fn();
    holdScrollAnchor(box, anchor, 842, onEnd);
    vi.advanceTimersByTime(700);
    sets = 0;
    for (const to of [700, 420]) {
      y = to;
      vi.advanceTimersByTime(50);
    }
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(sets).toBe(0);
    expect(y).toBe(420);
  });

  it('trang nhảy thẳng về đỉnh khi đã đứng yên: là khách cuộn', () => {
    const onEnd = vi.fn();
    holdScrollAnchor(box, anchor, 842, onEnd);
    vi.advanceTimersByTime(700);
    y = 0;
    vi.advanceTimersByTime(200);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(y).toBe(0);
  });

  it('trang còn trôi theo quán tính của cú vuốt trước lúc hook gắn (không có sự kiện chạm nào nữa): thôi canh sau vài nhịp, không giằng', () => {
    const onEnd = vi.fn();
    holdScrollAnchor(box, anchor, 842, onEnd);
    for (let i = 0; i < 6; i++) {
      y += 24;
      vi.advanceTimersByTime(50);
    }
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(sets).toBeLessThanOrEqual(3);
  });

  it('khối của neo không còn trên trang: giữ vị trí px tới khi đứng yên rồi thôi ép', () => {
    built = false;
    holdScrollAnchor(box, anchor, 842, vi.fn());
    vi.advanceTimersByTime(600);
    expect(y).toBe(842);
    maxY += 292;
    y += 292;
    vi.advanceTimersByTime(500);
    expect(y).toBe(1134);
  });

  it('trang mới ngắn hơn chỗ cũ: đứng ở đáy; khách về đỉnh thì không bị kéo xuống lại', () => {
    const onEnd = vi.fn();
    maxY = 500;
    holdScrollAnchor(box, anchor, 842, onEnd);
    vi.advanceTimersByTime(700);
    expect(y).toBe(500);
    y = 0;
    vi.advanceTimersByTime(200);
    expect(y).toBe(0);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('trang còn ngắn mà trình duyệt đặt lại vị trí cũ của nó một lần: kéo về, và tới đích khi trang đủ cao', () => {
    const onEnd = vi.fn();
    maxY = 700;
    holdScrollAnchor(box, anchor, 842, onEnd);
    vi.advanceTimersByTime(500);
    y = 380;
    vi.advanceTimersByTime(150);
    expect(y).toBe(700);
    maxY = 5000;
    vi.advanceTimersByTime(50);
    expect(y).toBe(842);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('đứng yên đúng chỗ thì không ghi vị trí cuộn lần nào nữa, và tự dừng sau 4 giây', () => {
    const onEnd = vi.fn();
    holdScrollAnchor(box, anchor, 842, onEnd);
    vi.advanceTimersByTime(3900);
    expect(sets).toBe(1);
    expect(onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onEnd).toHaveBeenCalledTimes(1);
    blockAt += 100;
    vi.advanceTimersByTime(1000);
    expect(sets).toBe(1);
  });

  it('gọi hàm dừng thì thôi canh, không báo onEnd', () => {
    const onEnd = vi.fn();
    holdScrollAnchor(box, anchor, 842, onEnd)();
    blockAt += 100;
    vi.advanceTimersByTime(5000);
    expect(y).toBe(842);
    expect(onEnd).not.toHaveBeenCalled();
  });
});
