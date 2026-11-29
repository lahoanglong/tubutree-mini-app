// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ pathname: '/uu-dai', replace: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname, useRouter: () => ({ push: vi.fn(), replace: mocks.replace }) }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ status: 'authenticated' }) }));
vi.mock('@/lib/route-map', async (orig) => ({ ...(await orig<object>()), isWebRouteReady: () => true }));
vi.mock('@/lib/use-offers-dot', () => ({ useOffersDot: () => null }));
vi.mock('@/lib/use-engagement-dots', () => ({ useEngagementDots: () => ({ garden: false, profile: false, checkInElsewhere: false }) }));

import BottomNav from './bottom-nav';

let mounted: Rendered | null = null;
let scrollTo: ReturnType<typeof vi.fn>;

const click = (href: string) => {
  const link = mounted!.container.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)!;
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  link.dispatchEvent(ev);
  return ev;
};

beforeEach(() => {
  mocks.pathname = '/uu-dai';
  scrollTo = vi.fn();
  vi.stubGlobal('scrollTo', scrollTo);
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  mounted = render(<BottomNav />);
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

describe('BottomNav web — bấm lại tab đang mở', () => {
  it('cuộn mượt về đầu trang và chặn điều hướng lại cùng đường dẫn', () => {
    const ev = click('/uu-dai');
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    expect(ev.defaultPrevented).toBe(true);
  });

  it('bấm tab khác thì không cuộn, để liên kết điều hướng như thường', () => {
    click('/san-pham');
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('khách bật giảm chuyển động thì nhảy thẳng về đầu, không cuộn mượt', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    click('/uu-dai');
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });

  // Bản gốc của trình duyệt (không qua lớp đóng dấu): mục vào thẳng, độ sâu 0, không mang trang trước của ca trên.
  const enterAt = (path: string) => Object.getPrototypeOf(window.history).replaceState.call(window.history, { __NA: true }, '', path);

  it('đang sâu một mục trong web: lùi thật về mục đầu rồi thay bằng tab đích, không chồng thêm mục cùng tab', () => {
    vi.useFakeTimers();
    mocks.replace.mockClear();
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    enterAt('/san-pham?category=rau');
    window.history.pushState({ __NA: true }, '', '/uu-dai');
    const ev = click('/san-pham');
    expect(ev.defaultPrevented).toBe(true);
    expect(go).toHaveBeenCalledWith(-1);
    // go() bị giả nên popstate không tới: hẹn giờ dự phòng vẫn thay mục bằng tab trần.
    vi.advanceTimersByTime(600);
    expect(mocks.replace).toHaveBeenCalledTimes(1);
    expect(mocks.replace).toHaveBeenCalledWith('/san-pham');
    go.mockRestore();
    vi.useRealTimers();
  });

  it('sâu hai mục: lùi đúng hai mục', () => {
    vi.useFakeTimers();
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    enterAt('/');
    window.history.pushState({ __NA: true }, '', '/san-pham/abc');
    window.history.pushState({ __NA: true }, '', '/uu-dai');
    click('/tai-khoan');
    expect(go).toHaveBeenCalledWith(-2);
    vi.advanceTimersByTime(600);
    go.mockRestore();
    vi.useRealTimers();
  });

  it('vào thẳng (độ sâu 0): để Link replace như thường', () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    enterAt('/uu-dai');
    const ev = click('/tai-khoan');
    expect(ev.defaultPrevented).toBe(false);
    expect(go).not.toHaveBeenCalled();
    go.mockRestore();
  });
});
