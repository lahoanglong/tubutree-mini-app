// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installQuietPrefetch, NAV_WAIT_MS, QUIET_MS } from './quiet-prefetch';

const AUTO = { kind: 'auto' } as never;
const url = (path: string) => new URL(path, window.location.origin).href;

let finishResource: () => void;
class FakeObserver {
  constructor(cb: () => void) {
    finishResource = cb;
  }
  observe() {}
  disconnect() {}
}

function setup(paths: string[]) {
  document.body.innerHTML = paths.map((p) => `<a href="${p}">x</a>`).join('');
  const real = vi.fn();
  const router = { prefetch: real };
  const stop = installQuietPrefetch(router);
  const called = () => real.mock.calls.map((c) => String(c[0]).replace(window.location.origin, ''));
  return { real, router, stop, called };
}

describe('installQuietPrefetch', () => {
  let stop: (() => void) | undefined;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('PerformanceObserver', FakeObserver);
    window.history.replaceState(null, '', '/');
  });
  afterEach(() => {
    stop?.();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('link hiện trên màn không tải cùng lúc: từng trang một, mạng nghỉ rồi mới tới trang sau', () => {
    const t = setup(['/uu-dai', '/tai-khoan']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    t.router.prefetch(url('/tai-khoan'), AUTO);
    expect(t.called()).toEqual([]);
    vi.advanceTimersByTime(QUIET_MS * 1.5);
    expect(t.called()).toEqual(['/uu-dai']);
    for (let i = 0; i < 5; i++) {
      finishResource();
      vi.advanceTimersByTime(QUIET_MS / 2);
    }
    expect(t.called()).toEqual(['/uu-dai']);
    vi.advanceTimersByTime(QUIET_MS * 2);
    expect(t.called()).toEqual(['/uu-dai', '/tai-khoan']);
  });

  it('Danh mục tải trước hết, và ô tìm cùng đường dẫn không chiếm mất lượt của nó', () => {
    const t = setup(['/san-pham?focus=search', '/gio-hang', '/san-pham']);
    stop = t.stop;
    t.router.prefetch(url('/gio-hang'), AUTO);
    t.router.prefetch(url('/san-pham?focus=search'), AUTO);
    t.router.prefetch(url('/san-pham'), AUTO);
    vi.advanceTimersByTime(QUIET_MS * 10);
    expect(t.called()).toEqual(['/san-pham', '/gio-hang']);
  });

  it('khách bấm sang trang khác thì ngừng tải trước cho tới khi trang mới lên', () => {
    const t = setup(['/uu-dai', '/tai-khoan']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    t.router.prefetch(url('/tai-khoan'), AUTO);
    window.dispatchEvent(new CustomEvent('tubu:nav-start', { detail: '/danh-muc/cho-be' }));
    vi.advanceTimersByTime(NAV_WAIT_MS - QUIET_MS);
    expect(t.called()).toEqual([]);
    window.history.replaceState(null, '', '/danh-muc/cho-be');
    // Trang mới không còn link Ưu đãi: không tải thứ khách không còn thấy.
    document.body.innerHTML = '<a href="/tai-khoan">x</a>';
    vi.advanceTimersByTime(QUIET_MS * 10);
    expect(t.called()).toEqual(['/tai-khoan']);
  });

  it('chuyển trang hỏng, khách vẫn ở trang cũ: hết giờ chờ thì tải tiếp', () => {
    const t = setup(['/uu-dai']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    window.dispatchEvent(new CustomEvent('tubu:nav-start', { detail: '/x' }));
    vi.advanceTimersByTime(NAV_WAIT_MS + QUIET_MS * 3);
    expect(t.called()).toEqual(['/uu-dai']);
  });

  it('ngón tay vừa đặt lên link thì tải ngay, không xếp hàng', () => {
    const t = setup(['/uu-dai']);
    stop = t.stop;
    const a = document.querySelector('a')!;
    a.addEventListener('touchstart', () => t.router.prefetch(url('/uu-dai'), AUTO));
    t.router.prefetch(url('/uu-dai'), AUTO);
    a.dispatchEvent(new Event('touchstart', { bubbles: true }));
    expect(t.called()).toEqual(['/uu-dai']);
    vi.advanceTimersByTime(QUIET_MS * 10);
    expect(t.called()).toEqual(['/uu-dai']);
  });

  it('mã trang gọi tải trước có chủ ý (giỏ sang thanh toán) chạy ngay', () => {
    const t = setup([]);
    stop = t.stop;
    t.router.prefetch('/thanh-toan');
    expect(t.real).toHaveBeenCalledWith('/thanh-toan', undefined);
  });

  it('gỡ ra thì trả router như cũ và bỏ hàng đợi', () => {
    const t = setup(['/uu-dai']);
    t.router.prefetch(url('/uu-dai'), AUTO);
    t.stop();
    vi.advanceTimersByTime(QUIET_MS * 10);
    expect(t.called()).toEqual([]);
    expect(t.router.prefetch).toBe(t.real);
  });
});
