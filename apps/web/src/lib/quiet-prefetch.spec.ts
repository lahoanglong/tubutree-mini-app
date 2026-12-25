// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_BYTE_WAIT_MS, installQuietPrefetch, NAV_WAIT_MS, QUIET_MS } from './quiet-prefetch';

const AUTO = { kind: 'auto' } as never;
const url = (path: string) => new URL(path, window.location.origin).href;
const navStart = (path: string) => window.dispatchEvent(new CustomEvent('tubu:nav-start', { detail: path }));

let finishResource: () => void;
class FakeObserver {
  constructor(cb: () => void) {
    finishResource = cb;
  }
  observe() {}
  disconnect() {}
}

/** Mạng nhanh: tệp của lượt vừa gọi về ngay, rồi mạng im. */
function settle(times: number) {
  for (let i = 0; i < times; i++) {
    finishResource();
    vi.advanceTimersByTime(QUIET_MS * 1.5);
  }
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

  it('mạng chậm, lượt đang tải chưa có tệp nào về: chưa gọi trang sau, nhưng cũng không kẹt mãi', () => {
    const t = setup(['/uu-dai', '/tai-khoan']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    t.router.prefetch(url('/tai-khoan'), AUTO);
    vi.advanceTimersByTime(QUIET_MS * 1.5);
    vi.advanceTimersByTime(FIRST_BYTE_WAIT_MS - QUIET_MS);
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
    settle(6);
    expect(t.called()).toEqual(['/san-pham', '/gio-hang']);
  });

  it('khách bấm sang trang khác thì ngừng tải trước cho tới khi trang mới lên', () => {
    const t = setup(['/uu-dai', '/tai-khoan']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    t.router.prefetch(url('/tai-khoan'), AUTO);
    navStart('/danh-muc/cho-be');
    settle(5);
    expect(t.called()).toEqual([]);
    window.history.replaceState(null, '', '/danh-muc/cho-be');
    // Trang mới không còn link Ưu đãi: không tải thứ khách không còn thấy.
    document.body.innerHTML = '<a href="/tai-khoan">x</a>';
    vi.advanceTimersByTime(QUIET_MS);
    settle(4);
    expect(t.called()).toEqual(['/tai-khoan']);
  });

  it('trang có khung chờ: địa chỉ đổi trước khi dữ liệu về thì vẫn nhường đường', () => {
    const t = setup(['/uu-dai']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    navStart('/tai-khoan');
    window.history.replaceState(null, '', '/tai-khoan');
    vi.advanceTimersByTime(FIRST_BYTE_WAIT_MS - QUIET_MS);
    expect(t.called()).toEqual([]);
    settle(2);
    expect(t.called()).toEqual(['/uu-dai']);
  });

  it('sang trang món rồi Back ngay: không coi là còn đang rời Trang chủ mà khoá hàng đợi', () => {
    const t = setup(['/uu-dai']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    navStart('/san-pham/mat-ong');
    window.history.replaceState(null, '', '/san-pham/mat-ong');
    window.history.replaceState(null, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    settle(3);
    expect(t.called()).toEqual(['/uu-dai']);
  });

  it('món chưa lên mà khách bấm link về đúng Trang chủ đang đứng: Next bỏ lượt chờ đó, hàng đợi chạy lại ngay', () => {
    const t = setup(['/uu-dai']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    navStart('/san-pham/mat-ong');
    settle(3);
    expect(t.called()).toEqual([]);
    navStart('/');
    settle(3);
    expect(t.called()).toEqual(['/uu-dai']);
  });

  it('về lại trang đang đứng rồi bấm ngay món khác: vẫn nhường đường cho món mới', () => {
    const t = setup(['/uu-dai']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    navStart('/san-pham/mat-ong');
    navStart('/');
    navStart('/san-pham/tra-xanh');
    settle(5);
    expect(t.called()).toEqual([]);
  });

  it('chuyển trang hỏng, khách vẫn ở trang cũ: hết giờ chờ thì tải tiếp', () => {
    const t = setup(['/uu-dai']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    navStart('/x');
    vi.advanceTimersByTime(NAV_WAIT_MS - QUIET_MS);
    expect(t.called()).toEqual([]);
    vi.advanceTimersByTime(FIRST_BYTE_WAIT_MS + QUIET_MS * 3);
    expect(t.called()).toEqual(['/uu-dai']);
  });

  it('bấm link về đúng trang đang đứng hay chỉ đổi #hash thì không khoá hàng đợi', () => {
    const t = setup(['/uu-dai']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    navStart('/#danh-gia');
    settle(2);
    expect(t.called()).toEqual(['/uu-dai']);
  });

  it('trang vừa tải trước xong không chiếm lượt khi link hiện lại', () => {
    const t = setup(['/uu-dai', '/tai-khoan']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    settle(2);
    t.router.prefetch(url('/uu-dai'), AUTO);
    t.router.prefetch(url('/tai-khoan'), AUTO);
    settle(2);
    expect(t.called()).toEqual(['/uu-dai', '/tai-khoan']);
  });

  it('ngón tay vừa đặt lên link thì tải ngay, không xếp hàng', () => {
    const t = setup(['/uu-dai']);
    stop = t.stop;
    const a = document.querySelector('a')!;
    a.addEventListener('touchstart', () => t.router.prefetch(url('/uu-dai'), AUTO));
    t.router.prefetch(url('/uu-dai'), AUTO);
    a.dispatchEvent(new Event('touchstart', { bubbles: true }));
    expect(t.called()).toEqual(['/uu-dai']);
    settle(4);
    expect(t.called()).toEqual(['/uu-dai']);
  });

  it('mã trang gọi tải trước có chủ ý (giỏ sang thanh toán) chạy ngay', () => {
    const t = setup([]);
    stop = t.stop;
    t.router.prefetch('/thanh-toan');
    expect(t.real).toHaveBeenCalledWith('/thanh-toan', undefined);
  });

  it('WebView cũ không nhận observe({ type }): không làm hỏng trang, vẫn tải trước theo giờ', () => {
    vi.stubGlobal(
      'PerformanceObserver',
      class extends FakeObserver {
        override observe() {
          throw new TypeError('entryTypes required');
        }
      },
    );
    const t = setup(['/uu-dai']);
    stop = t.stop;
    t.router.prefetch(url('/uu-dai'), AUTO);
    vi.advanceTimersByTime(QUIET_MS * 2);
    expect(t.called()).toEqual(['/uu-dai']);
  });

  it('gỡ ra thì trả router như cũ và bỏ hàng đợi', () => {
    const t = setup(['/uu-dai']);
    t.router.prefetch(url('/uu-dai'), AUTO);
    t.stop();
    settle(4);
    expect(t.called()).toEqual([]);
    expect(t.router.prefetch).toBe(t.real);
  });
});

describe('chỗ nối với Next', () => {
  it('khung trang có gắn hàng đợi', () => {
    const shell = readFileSync(join(__dirname, '../app/layout-shell.tsx'), 'utf8');
    expect(shell).toContain('installQuietPrefetch(router)');
    expect(shell).toContain('<QuietPrefetch />');
  });

  it('Link của Next vẫn tải trước qua router.prefetch kèm kind; nâng Next mà đổi thì hàng đợi mất tác dụng', () => {
    const next = createRequire(import.meta.url).resolve('next/package.json');
    const links = readFileSync(join(next, '../dist/client/components/links.js'), 'utf8');
    expect(links).toMatch(/instance\.router\.prefetch\(instance\.prefetchHref, \{\s*kind: prefetchKind/);
    const config = readFileSync(join(__dirname, '../../next.config.mjs'), 'utf8');
    expect(config).not.toMatch(/clientSegmentCache|cacheComponents/);
  });
});
