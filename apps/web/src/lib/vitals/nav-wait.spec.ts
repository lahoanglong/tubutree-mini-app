// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NAV_FAILED_EVENT } from '@/lib/notice';
import { onRouterTransitionStart } from '../../instrumentation-client';
import { NAV_LIMIT_MS, watchNavWait } from './nav-wait';

type Got = [path: string, ms: number, done: boolean];
let got: Got[];
let stop: () => void;

const main = () => document.getElementById('main-content')!;
const show = (html: string) => {
  main().innerHTML = html;
  // jsdom không dựng bố cục: chỗ cần kích thước khai bằng data-box="trên,dưới".
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-box]'))) {
    const [top, bottom] = el.dataset.box!.split(',').map(Number) as [number, number];
    el.getBoundingClientRect = () => ({ top, bottom, width: 300, height: bottom - top }) as DOMRect;
  }
};
const arrive = (path: string, html = '<h1>Trang mới</h1>') => {
  window.history.pushState(null, '', path);
  show(html);
};
const tap = (path: string) => onRouterTransitionStart(path, 'push');
const wait = (ms: number) => vi.advanceTimersByTime(ms);
const setHidden = (v: boolean) => {
  Object.defineProperty(document, 'visibilityState', { value: v ? 'hidden' : 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  got = [];
  document.body.innerHTML = '<div id="main-content"><h1>Trang cũ</h1></div>';
  window.history.replaceState(null, '', '/');
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  setHidden(false);
  stop = watchNavWait((...a) => got.push(a));
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('watchNavWait: từ lúc chạm tới lúc trang mới hiện', () => {
  it('đo từ nav-start tới khi địa chỉ đổi và nội dung đã vẽ, mỗi lượt một số', () => {
    tap('/san-pham/nuoc-giat?ref=an');
    wait(1_200);
    expect(got).toEqual([]);
    arrive('/san-pham/nuoc-giat');
    wait(100);
    expect(got).toHaveLength(1);
    const [path, ms, done] = got[0]!;
    expect([path, done]).toEqual(['/san-pham/nuoc-giat', true]);
    expect(ms).toBeGreaterThanOrEqual(1_200);
    expect(ms).toBeLessThan(1_300);
    wait(60_000);
    expect(got).toHaveLength(1);
  });

  it.each([
    ['khung chờ cả trang (aria-busy)', '<div aria-busy="true" data-box="60,700"><span>Đang tải…</span></div>'],
    ['khung chờ rời kèm tiêu đề thật', '<h1>Đơn hàng</h1><div data-skeleton data-box="100,170"></div><div data-skeleton data-box="180,250"></div>'],
    ['khung chờ của bộ mini', '<div class="tubu-skeleton" data-box="80,300"></div><p>Tiêu đề</p>'],
    ['trang chưa có gì', ''],
  ])('%s: chưa tính là trang mới đã hiện', (_, html) => {
    tap('/don-hang');
    wait(300);
    arrive('/don-hang', html);
    wait(2_000);
    expect(got).toEqual([]);
    show('<h1>Đơn hàng</h1><p>Nước giặt</p>');
    wait(100);
    expect(got[0]![1]).toBeGreaterThanOrEqual(2_300);
    expect(got[0]![2]).toBe(true);
  });

  it.each([
    ['nằm dưới màn hình đầu', '<div data-skeleton data-box="900,1400"></div>'],
    ['một dòng nhỏ', '<div data-skeleton data-box="300,340"></div>'],
    ['nút đang bận', '<button aria-busy="true" data-box="100,500">Mua</button>'],
    ['trong tấm trượt', '<div role="dialog"><div data-skeleton data-box="100,500"></div></div>'],
  ])('khung chờ phụ %s: không giữ số đo lại', (_, html) => {
    tap('/gio-hang');
    arrive('/gio-hang', `<h1>Giỏ hàng</h1>${html}`);
    wait(100);
    expect(got.map((g) => g[2])).toEqual([true]);
  });

  it('trang vừa tới tự chuyển tiếp: một số, tính từ lần khách chạm, ghi cho trang cuối', () => {
    tap('/don-cu');
    wait(4_000);
    arrive('/don-cu', '<div aria-busy="true" data-box="0,800"></div>');
    wait(1_000);
    onRouterTransitionStart('/gio-hang', 'replace');
    wait(200);
    arrive('/gio-hang');
    wait(100);
    expect(got.map((g) => [g[0], g[2]])).toEqual([['/gio-hang', true]]);
    expect(got[0]![1]).toBeGreaterThanOrEqual(5_200);
  });

  it('khách chạm sang trang khác khi trang vừa tới còn khung chờ: tính lại từ lần chạm đó', () => {
    tap('/don-cu');
    wait(4_000);
    arrive('/don-cu', '<div aria-busy="true" data-box="0,800"></div>');
    wait(1_000);
    tap('/gio-hang');
    arrive('/gio-hang');
    wait(100);
    expect(got).toHaveLength(1);
    expect(got[0]![1]).toBeLessThan(200);
  });

  it('máy chủ chuyển hướng: ghi trang khách thật sự tới', () => {
    tap('/link-cu');
    arrive('/link-moi');
    wait(100);
    expect(got.map((g) => g[0])).toEqual(['/link-moi']);
  });

  it('khung chờ đang ẩn không giữ số đo lại; khung chờ không theo thứ tự trên màn hình vẫn tính đủ', () => {
    tap('/gio-hang');
    arrive('/gio-hang', '<h1>Giỏ</h1><div hidden><div data-skeleton data-box="0,800"></div></div>');
    wait(100);
    expect(got).toHaveLength(1);
    tap('/uu-dai');
    arrive('/uu-dai', '<h1>Ưu đãi</h1><div data-skeleton data-box="700,760"></div><div data-skeleton data-box="100,160"></div>');
    wait(1_000);
    expect(got).toHaveLength(1);
  });

  it('hai khung chờ chồng lên nhau chỉ tính phần màn hình bị che, không cộng đôi', () => {
    tap('/gio-hang');
    arrive('/gio-hang', '<h1>Giỏ</h1><div data-skeleton data-box="100,160"></div><div data-skeleton data-box="100,160"></div>');
    wait(100);
    expect(got).toHaveLength(1);
  });
});

describe('watchNavWait: không xong', () => {
  it('quá 15 giây: ghi một lần là không xong; trang về muộn sau đó không ghi thêm', () => {
    tap('/uu-dai');
    wait(NAV_LIMIT_MS + 100);
    expect(got.map((g) => [g[0], g[2]])).toEqual([['/uu-dai', false]]);
    arrive('/uu-dai');
    wait(1_000);
    expect(got).toHaveLength(1);
  });

  it('địa chỉ đã đổi mà khung chờ còn quá 15 giây cũng là không xong', () => {
    tap('/uu-dai');
    arrive('/uu-dai', '<div aria-busy="true" data-box="0,800"></div>');
    wait(NAV_LIMIT_MS + 100);
    expect(got.map((g) => g[2])).toEqual([false]);
  });

  it('thanh chuyển trang báo hỏng (mất mạng), trang lỗi hiện ra, hay trình duyệt phải tải lại cả trang', () => {
    tap('/uu-dai');
    wait(500);
    window.dispatchEvent(new Event(NAV_FAILED_EVENT));
    tap('/gio-hang');
    arrive('/gio-hang', '<main data-page-error><h1>Có chút trục trặc</h1></main>');
    wait(100);
    tap('/san-pham');
    wait(200);
    window.dispatchEvent(new Event('pagehide'));
    wait(1_000);
    expect(got.map((g) => [g[0], g[2]])).toEqual([['/uu-dai', false], ['/gio-hang', false], ['/san-pham', false]]);
  });
});

describe('watchNavWait: không phải một lượt chờ trang mới', () => {
  it('đổi bộ lọc trên cùng trang, link sang trang khác nguồn, địa chỉ hỏng', () => {
    tap('/?loc=a');
    tap('https://zalo.me/x');
    tap('http://[');
    wait(NAV_LIMIT_MS + 1_000);
    expect(got).toEqual([]);
  });

  it('bấm lại đúng trang đang đứng thì Next bỏ lượt đang chờ: bỏ theo', () => {
    tap('/uu-dai');
    wait(100);
    tap('/');
    wait(NAV_LIMIT_MS + 1_000);
    expect(got).toEqual([]);
  });

  it('trang mới tự ghi thêm tham số vào địa chỉ trong lúc còn khung chờ: lượt đo vẫn chạy', () => {
    tap('/san-pham');
    arrive('/san-pham', '<div aria-busy="true" data-box="0,800"></div>');
    wait(500);
    tap('/san-pham?sap-xep=moi');
    show('<h1>Danh mục</h1>');
    wait(100);
    expect(got.map((g) => [g[0], g[2]])).toEqual([['/san-pham', true]]);
    expect(got[0]![1]).toBeGreaterThanOrEqual(500);
  });

  it('khách ẩn trang hoặc bấm lùi giữa chừng: không biết đã chờ bao lâu nên không ghi', () => {
    tap('/uu-dai');
    wait(100);
    setHidden(true);
    setHidden(false);
    wait(NAV_LIMIT_MS + 1_000);
    tap('/gio-hang');
    window.dispatchEvent(new PopStateEvent('popstate'));
    wait(NAV_LIMIT_MS + 1_000);
    expect(got).toEqual([]);
  });

  it('sốt ruột bấm lại cùng link: tính từ lần chạm đầu; đổi ý sang trang khác: tính lại từ lần chạm sau', () => {
    tap('/uu-dai');
    wait(2_000);
    tap('/uu-dai');
    wait(500);
    arrive('/uu-dai');
    wait(100);
    tap('/gio-hang');
    wait(3_000);
    tap('/san-pham');
    wait(400);
    arrive('/san-pham');
    wait(100);
    expect(got.map((g) => g[0])).toEqual(['/uu-dai', '/san-pham']);
    expect(got[0]![1]).toBeGreaterThanOrEqual(2_500);
    expect(got[1]![1]).toBeLessThan(600);
  });

  it('máy ngủ giữa chừng (đồng hồ nhảy quá một phút): không ghi', () => {
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1_000);
    tap('/uu-dai');
    now.mockReturnValue(1_000 + 3_600_000);
    wait(100);
    now.mockRestore();
    wait(NAV_LIMIT_MS);
    expect(got).toEqual([]);
  });
});
