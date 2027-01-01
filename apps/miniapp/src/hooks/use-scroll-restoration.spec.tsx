import { useState } from 'react';
import { act, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NavigationTypeProvider } from './use-navigation-type';
import { SCROLL_KEY_PREFIX, useScrollRestoration } from './use-scroll-restoration';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;

function Harness({ k, ready }: { k: string; ready: boolean }) {
  const { anchorRef } = useScrollRestoration(k, ready);
  return (
    <div className="zaui-page" data-testid="scroller">
      <div ref={anchorRef} />
    </div>
  );
}

let navigate: NavigateFunction;
function NavProbe() {
  navigate = useNavigate();
  return null;
}

/** Trang Browse (có hook) + một trang khác giả lập PDP; `index` chọn mục lịch sử hiện tại. */
function renderApp(entries: string[], index: number, props: { k: string; ready: boolean }) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={index} future={FUTURE}>
      <NavProbe />
      <Routes>
        <Route path="/browse" element={<Harness {...props} />} />
        <Route path="/pdp" element={<div data-testid="pdp" />} />
      </Routes>
    </MemoryRouter>,
  );
}

const scroller = () => document.querySelector('.zaui-page') as HTMLElement;
const stored = (k: string) => sessionStorage.getItem(`${SCROLL_KEY_PREFIX}${k}`);

/** jsdom không có layout: scrollTop mặc định luôn 0 và không ghi được — thay bằng giá trị ghi/đọc được theo phần tử. */
const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
beforeEach(() => {
  sessionStorage.clear();
  const values = new WeakMap<Element, number>();
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) { return this.isConnected ? values.get(this) ?? 0 : 0; }, // như trình duyệt: phần tử đã gỡ khỏi DOM → 0
    set(this: Element, v: number) { values.set(this, v); },
  });
});
afterEach(() => {
  if (original) Object.defineProperty(Element.prototype, 'scrollTop', original);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useScrollRestoration — lưu', () => {
  it('lưu vị trí cuộn (debounce 100ms) vào sessionStorage theo khoá URL', () => {
    vi.useFakeTimers();
    renderApp(['/browse'], 0, { k: 'q=nuoc', ready: true });
    scroller().scrollTop = 640;
    scroller().dispatchEvent(new Event('scroll'));
    expect(stored('q=nuoc')).toBeNull();
    act(() => { vi.advanceTimersByTime(99); });
    expect(stored('q=nuoc')).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(stored('q=nuoc')).toBe('640');
  });

  it('cuộn liên tục chỉ ghi giá trị cuối (mỗi lần cuộn đặt lại debounce)', () => {
    vi.useFakeTimers();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    renderApp(['/browse'], 0, { k: 'q=nuoc', ready: true });
    for (const y of [100, 200, 300]) {
      scroller().scrollTop = y;
      scroller().dispatchEvent(new Event('scroll'));
      act(() => { vi.advanceTimersByTime(60); });
    }
    expect(setItem).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(100); });
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(stored('q=nuoc')).toBe('300');
  });

  it('rời trang (unmount) → lưu ngay vị trí hiện tại và không còn timer treo', () => {
    vi.useFakeTimers();
    const { unmount } = renderApp(['/browse'], 0, { k: 'sort=newest', ready: true });
    scroller().scrollTop = 300;
    scroller().dispatchEvent(new Event('scroll')); // timer đang chờ
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    unmount();
    expect(stored('sort=newest')).toBe('300');
    expect(setItem).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(setItem).toHaveBeenCalledTimes(1); // timer debounce đã bị huỷ, không ghi thêm sau unmount
  });

  it('phần tử đã bị gỡ khỏi DOM trước cleanup → lưu vị trí cuộn gần nhất đã thấy, không phải 0', () => {
    const { unmount } = render(<MemoryRouter future={FUTURE}><Harness k="q=gone" ready /></MemoryRouter>);
    const el = scroller();
    el.scrollTop = 410;
    el.dispatchEvent(new Event('scroll'));
    Object.defineProperty(el, 'isConnected', { configurable: true, get: () => false }); // như khi React đã gỡ DOM
    expect(el.scrollTop).toBe(0);
    unmount();
    expect(stored('q=gone')).toBe('410');
  });

  it('đổi bộ lọc (đổi khoá) → vị trí được lưu cho khoá CŨ', () => {
    const { rerender } = render(
      <MemoryRouter future={FUTURE}><Harness k="q=a" ready /></MemoryRouter>,
    );
    scroller().scrollTop = 500;
    rerender(<MemoryRouter future={FUTURE}><Harness k="q=b" ready /></MemoryRouter>);
    expect(stored('q=a')).toBe('500');
  });
});

describe('useScrollRestoration — trang đang trượt ra', () => {
  it('URL đã sang trang khác: đệm nút lùi đẩy cuộn thêm 48px thì không ghi đè vị trí đã lưu', () => {
    vi.useFakeTimers();
    renderApp(['/browse'], 0, { k: 'home', ready: true });
    const scrollTo = (y: number) => act(() => {
      scroller().scrollTop = y;
      scroller().dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(200);
    });
    scrollTo(900);
    window.history.pushState({}, '', '/cart');
    try {
      scrollTo(948);
      act(() => { navigate('/pdp'); });
      expect(stored('home')).toBe('900');
    } finally {
      window.history.back();
      window.history.replaceState({}, '', '/');
    }
  });
});

describe('useScrollRestoration — khôi phục chỉ khi quay lại (Back/forward = POP)', () => {
  it('Back từ trang khác về khoá đã lưu → khôi phục vị trí', () => {
    sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=nuoc`, '480');
    renderApp(['/browse', '/pdp'], 1, { k: 'q=nuoc', ready: true });
    expect(document.querySelector('.zaui-page')).toBeNull(); // đang ở PDP
    act(() => { navigate(-1); });
    expect(scroller().scrollTop).toBe(480);
  });

  it('điều hướng MỚI (PUSH) tới cùng URL → bắt đầu từ đầu trang dù đã có vị trí cũ', () => {
    sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=nuoc`, '480');
    renderApp(['/pdp'], 0, { k: 'q=nuoc', ready: true });
    act(() => { navigate('/browse?q=nuoc'); });
    expect(scroller().scrollTop).toBe(0);
  });

  it('REPLACE tới Browse → không khôi phục', () => {
    sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=nuoc`, '480');
    renderApp(['/pdp'], 0, { k: 'q=nuoc', ready: true });
    act(() => { navigate('/browse?q=nuoc', { replace: true }); });
    expect(scroller().scrollTop).toBe(0);
  });

  it('đi PUSH rồi rời trang, Back về → khôi phục đúng vị trí đã cuộn lúc rời (vòng đời đầy đủ)', () => {
    renderApp(['/pdp'], 0, { k: 'q=nuoc', ready: true });
    act(() => { navigate('/browse?q=nuoc'); });
    scroller().scrollTop = 720;
    act(() => { navigate('/pdp'); }); // unmount Browse → lưu 720
    expect(stored('q=nuoc')).toBe('720');
    act(() => { navigate(-1); });
    expect(scroller().scrollTop).toBe(720);
    act(() => { navigate(1); }); // forward cũng là POP nhưng sang trang khác
    act(() => { navigate('/browse?q=nuoc'); }); // PUSH mới → từ đầu
    expect(scroller().scrollTop).toBe(0);
  });

  it('replace cùng khoá trước khi có dữ liệu (vd. bỏ ?focus) không làm mất khôi phục của lần quay lại', () => {
    sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=nuoc`, '480');
    let setReady!: (v: boolean) => void;
    function Gate() {
      const [ready, set] = useState(false);
      setReady = set;
      return <Harness k="q=nuoc" ready={ready} />;
    }
    render(
      <MemoryRouter initialEntries={['/browse?q=nuoc&focus=search']} future={FUTURE}>
        <NavProbe />
        <Routes><Route path="/browse" element={<Gate />} /></Routes>
      </MemoryRouter>,
    );
    act(() => { navigate('/browse?q=nuoc', { replace: true }); });
    expect(scroller().scrollTop).toBe(0);
    act(() => { setReady(true); });
    expect(scroller().scrollTop).toBe(480);
  });

  it('khôi phục khi danh sách đã có dữ liệu (ready), không khôi phục sớm', () => {
    sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=nuoc`, '480');
    const ui = (ready: boolean) => (
      <MemoryRouter future={FUTURE}><Harness k="q=nuoc" ready={ready} /></MemoryRouter>
    );
    const { rerender } = render(ui(false));
    expect(scroller().scrollTop).toBe(0);
    rerender(ui(false));
    expect(scroller().scrollTop).toBe(0);
    rerender(ui(true));
    expect(scroller().scrollTop).toBe(480);
  });

  it('trang còn ngắn lúc khôi phục (trình duyệt kẹp scrollTop) → thử lại tới khi đủ cao, rồi dừng', () => {
    vi.useFakeTimers();
    sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=a`, '4529');
    let maxTop = 2200;
    const values = new WeakMap<Element, number>();
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get(this: Element) { return this.isConnected ? values.get(this) ?? 0 : 0; },
      set(this: Element, v: number) { values.set(this, Math.min(v, maxTop)); },
    });
    render(<MemoryRouter future={FUTURE}><Harness k="q=a" ready /></MemoryRouter>);
    expect(scroller().scrollTop).toBe(2200);
    maxTop = 6000;
    act(() => { vi.advanceTimersByTime(100); });
    expect(scroller().scrollTop).toBe(4529);
  });

  it('lần gán đầu bị <Page> cuộn về 0 ngay sau đó (hook nằm trong con của Page) → kiểm lại sau một nhịp và gán lại', () => {
    vi.useFakeTimers();
    sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=a`, '4529');
    const values = new WeakMap<Element, number>();
    let sets = 0;
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get(this: Element) { return this.isConnected ? values.get(this) ?? 0 : 0; },
      set(this: Element, v: number) { sets += 1; values.set(this, sets === 1 ? v : v); if (sets === 1) queueMicrotask(() => values.set(this, 0)); },
    });
    render(<MemoryRouter future={FUTURE}><Harness k="q=a" ready /></MemoryRouter>);
    return Promise.resolve().then(() => {
      expect(scroller().scrollTop).toBe(0);
      act(() => { vi.advanceTimersByTime(100); });
      expect(scroller().scrollTop).toBe(4529);
    });
  });

  it('thử lại khôi phục dừng khi khách chạm vào trang (không giằng lại)', () => {
    vi.useFakeTimers();
    sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=a`, '4529');
    let maxTop = 2200;
    const values = new WeakMap<Element, number>();
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get(this: Element) { return this.isConnected ? values.get(this) ?? 0 : 0; },
      set(this: Element, v: number) { values.set(this, Math.min(v, maxTop)); },
    });
    render(<MemoryRouter future={FUTURE}><Harness k="q=a" ready /></MemoryRouter>);
    scroller().dispatchEvent(new Event('touchstart'));
    maxTop = 6000;
    act(() => { vi.advanceTimersByTime(300); });
    expect(scroller().scrollTop).toBe(2200);
  });

  /** Máy chậm: đã kiểm lại một nhịp mà chưa khung hình nào kịp vẽ. `page.height` đổi như khi đệm nút lùi được gỡ. */
  const restoreThenCheckBeforeFirstFrame = () => {
    vi.useFakeTimers();
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    const page = { height: 2155 };
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => page.height);
    sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=a`, '842');
    render(<MemoryRouter future={FUTURE}><Harness k="q=a" ready /></MemoryRouter>);
    act(() => { vi.advanceTimersByTime(50); });
    expect(scroller().scrollTop).toBe(842);
    const paint = () => act(() => { frames.splice(0).forEach((cb) => cb(0)); });
    return { page, paint };
  };

  it('đệm nút lùi 48px gỡ sau nhịp kiểm lại, khung hình đầu tới trễ và trình duyệt kéo lệch 48px → đưa về đúng chỗ', () => {
    const { page, paint } = restoreThenCheckBeforeFirstFrame();
    page.height -= 48;
    act(() => { vi.advanceTimersByTime(1200); });
    scroller().scrollTop = 794;
    paint();
    act(() => { vi.advanceTimersByTime(100); });
    expect(scroller().scrollTop).toBe(842);
  });

  it('một nhịp kiểm rơi vào giữa lúc gỡ đệm và khung hình kế tiếp → vẫn đưa về đúng chỗ', () => {
    const { page, paint } = restoreThenCheckBeforeFirstFrame();
    page.height -= 48;
    act(() => { vi.advanceTimersByTime(50); });
    paint();
    scroller().scrollTop = 794;
    paint();
    act(() => { vi.advanceTimersByTime(500); });
    expect(scroller().scrollTop).toBe(842);
  });

  it('đã về đúng chỗ, trang không đổi cao mà vị trí đổi (khách chạm thanh trạng thái iPhone) → không giằng lại', () => {
    const { paint } = restoreThenCheckBeforeFirstFrame();
    paint();
    paint();
    scroller().scrollTop = 0;
    act(() => { vi.advanceTimersByTime(1500); });
    expect(scroller().scrollTop).toBe(0);
  });

  it('chỉ khôi phục MỘT lần cho mỗi khoá (khách cuộn tiếp không bị kéo về)', () => {
    sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=a`, '200');
    const ui = (ready: boolean) => (
      <MemoryRouter future={FUTURE}><Harness k="q=a" ready={ready} /></MemoryRouter>
    );
    const { rerender } = render(ui(false));
    rerender(ui(true));
    expect(scroller().scrollTop).toBe(200);
    scroller().scrollTop = 50;
    rerender(ui(true));
    expect(scroller().scrollTop).toBe(50);
  });

  it('giá trị đã lưu hỏng / không phải số / âm → bỏ qua, không đặt scrollTop', () => {
    for (const bad of ['abc', '-5', '', 'NaN']) {
      sessionStorage.setItem(`${SCROLL_KEY_PREFIX}q=bad`, bad);
      const { unmount } = render(<MemoryRouter future={FUTURE}><Harness k="q=bad" ready /></MemoryRouter>);
      expect(scroller().scrollTop).toBe(0);
      unmount();
    }
  });
});

describe('useScrollRestoration — sessionStorage không dùng được', () => {
  it('getItem ném lỗi → không vỡ trang, không đặt scrollTop', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(() => render(<MemoryRouter future={FUTURE}><Harness k="q=x" ready /></MemoryRouter>)).not.toThrow();
    expect(scroller().scrollTop).toBe(0);
  });

  it('setItem ném lỗi (cuộn và unmount) → không vỡ trang', () => {
    vi.useFakeTimers();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    const { unmount } = render(<MemoryRouter future={FUTURE}><Harness k="q=x" ready /></MemoryRouter>);
    scroller().scrollTop = 90;
    scroller().dispatchEvent(new Event('scroll'));
    expect(() => act(() => { vi.advanceTimersByTime(200); })).not.toThrow();
    expect(() => unmount()).not.toThrow();
  });

  it('truy cập sessionStorage tự ném (bị chặn hẳn) → vẫn không vỡ', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error('blocked'); });
    const { unmount } = render(<MemoryRouter future={FUTURE}><Harness k="q=x" ready /></MemoryRouter>);
    expect(() => unmount()).not.toThrow();
  });
});

/** Khoá lấy từ URL như trang Danh mục: mỗi lần đổi `?…` là đổi khoá ngay trong trang đang mở. */
function LocationHarness() {
  const { search } = useLocation();
  return <Harness k={search} ready />;
}

function renderInPage(initial: string[], index = initial.length - 1) {
  return render(
    <MemoryRouter initialEntries={initial} initialIndex={index} future={FUTURE}>
      <NavProbe />
      <Routes>
        <Route path="/browse" element={<LocationHarness />} />
        <Route path="/pdp" element={<div data-testid="pdp" />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('useScrollRestoration — đổi khoá ngay trong trang (hub ↔ danh sách)', () => {
  it('PUSH sang khoá khác (chạm ô danh mục ở hub) → danh sách bắt đầu từ đầu trang, vị trí hub được lưu', () => {
    renderInPage(['/browse']);
    scroller().scrollTop = 640;
    act(() => { navigate('/browse?category=a'); });
    expect(stored('')).toBe('640');
    expect(scroller().scrollTop).toBe(0);
  });

  it('Back (POP) về khoá đã lưu → khôi phục vị trí của khoá đó dù trang không bị gỡ và được mở bằng PUSH', () => {
    renderInPage(['/pdp'], 0);
    act(() => { navigate('/browse'); });
    scroller().scrollTop = 640;
    act(() => { navigate('/browse?category=a'); });
    scroller().scrollTop = 90;
    act(() => { navigate(-1); });
    expect(stored('?category=a')).toBe('90');
    expect(scroller().scrollTop).toBe(640);
  });

  it('Back rồi tiến PUSH tới khoá đã từng xem → vẫn từ đầu trang (không khôi phục khi không phải POP)', () => {
    renderInPage(['/browse']);
    scroller().scrollTop = 640;
    act(() => { navigate('/browse?category=a'); });
    act(() => { navigate(-1); });
    act(() => { navigate('/browse?category=a'); });
    expect(scroller().scrollTop).toBe(0);
  });

  it('PUSH lại đúng URL khi trang vẫn còn gắn (Back rồi chạm ngay lúc trang cũ chưa trượt ra hết, zmp-ui dùng lại phần tử) → về đầu trang', () => {
    renderInPage(['/browse?sort=best_seller']);
    scroller().scrollTop = 900;
    act(() => { navigate('/browse?sort=best_seller'); });
    expect(scroller().scrollTop).toBe(0);
  });

  it('REPLACE đúng URL hiện tại → giữ nguyên vị trí cuộn', () => {
    renderInPage(['/browse?sort=best_seller']);
    scroller().scrollTop = 900;
    act(() => { navigate('/browse?sort=best_seller', { replace: true }); });
    expect(scroller().scrollTop).toBe(900);
  });

  it('REPLACE sang khoá khác (đổi sắp xếp, gỡ chip) → giữ nguyên vị trí cuộn', () => {
    renderInPage(['/browse?all=1']);
    scroller().scrollTop = 300;
    act(() => { navigate('/browse?sort=newest', { replace: true }); });
    expect(scroller().scrollTop).toBe(300);
  });

  it('nội dung mới ngắn hơn làm trình duyệt kẹp scrollTop → vẫn lưu vị trí đọc TRƯỚC khi đổi, không phải giá trị đã bị kẹp', () => {
    let maxScroll = 10_000;
    const base = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get(this: Element) { return Math.min(base.get!.call(this) as number, maxScroll); },
      set(this: Element, v: number) { base.set!.call(this, v); },
    });
    function ShorterContent() {
      const { search } = useLocation();
      maxScroll = search ? 100 : 10_000; // nội dung của khoá mới chỉ cao 100px
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/browse']} future={FUTURE}>
        <NavProbe />
        <Routes>
          <Route path="/browse" element={<><LocationHarness /><ShorterContent /></>} />
        </Routes>
      </MemoryRouter>,
    );
    scroller().scrollTop = 640;
    act(() => { navigate('/browse?category=a'); });
    expect(stored('')).toBe('640');
  });
});

describe('useScrollRestoration — neo theo khối đã chạm (Trang chủ)', () => {
  /** Vị trí khối trong nội dung trang: khối phía trên mọc thêm hay đệm đầu trang đổi thì số này đổi. */
  let blockAt = 1000;
  function HomeHarness() {
    const { anchorRef } = useScrollRestoration('home', true);
    return (
      <div className="zaui-page">
        <div ref={anchorRef} />
        <div data-home-block="suggest"><button>món</button></div>
      </div>
    );
  }
  const onScreen = () => blockAt - scroller().scrollTop;
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const go = (to: string | number) => act(() => { navigate(to as string); });
  const tapAt = (y: number) => {
    scroller().scrollTop = y;
    act(() => { document.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  };
  const touch = () => act(() => { scroller().dispatchEvent(new Event('touchstart', { bubbles: true })); });

  beforeEach(() => {
    vi.useFakeTimers();
    blockAt = 1000;
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => 5000);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return { top: this.hasAttribute('data-home-block') ? onScreen() : 0 } as DOMRect;
    });
    render(
      <MemoryRouter initialEntries={['/']} future={FUTURE}>
        <NavProbe />
        <Routes>
          <Route path="/" element={<HomeHarness />} />
          <Route path="/pdp" element={<div data-testid="pdp" />} />
        </Routes>
      </MemoryRouter>,
    );
  });

  it('khối phía trên mọc thêm 292px sau cú chạm → Back đưa món về đúng chỗ trên màn hình, không phải đúng số px', () => {
    tapAt(842);
    go('/pdp');
    blockAt += 292;
    go(-1);
    expect(onScreen()).toBe(158);
  });

  it('đệm 48px của nút lùi gỡ muộn, sau khi đã khôi phục → tự kéo về đúng chỗ', () => {
    tapAt(842);
    go('/pdp');
    blockAt += 48;
    go(-1);
    expect(onScreen()).toBe(158);
    wait(1500);
    blockAt -= 48;
    wait(100);
    expect(onScreen()).toBe(158);
  });

  it('khách chạm vào trang → thôi canh', () => {
    tapAt(842);
    go('/pdp');
    go(-1);
    touch();
    scroller().scrollTop = 300;
    wait(500);
    expect(scroller().scrollTop).toBe(300);
  });

  it('khách vuốt từ trước lúc khôi phục (chỉ còn touchmove) → thôi canh', () => {
    tapAt(842);
    go('/pdp');
    go(-1);
    act(() => { scroller().dispatchEvent(new Event('touchmove', { bubbles: true })); });
    scroller().scrollTop = 300;
    wait(500);
    expect(scroller().scrollTop).toBe(300);
  });

  it('đã sang trang sản phẩm mà Trang chủ cũ còn đang trượt ra: chạm thêm lên nó không xoá, không ghi đè neo', () => {
    tapAt(842);
    const saved = sessionStorage.getItem('tubu_scroll_at:home');
    expect(saved).toBe('158.00|suggest');
    window.history.pushState({}, '', '/product/x');
    try {
      touch();
      blockAt += 48;
      tapAt(842);
      expect(sessionStorage.getItem('tubu_scroll_at:home')).toBe(saved);
    } finally {
      window.history.back();
      window.history.replaceState({}, '', '/');
    }
  });

  it('trang cuộn mà không có cú chạm (chạm thanh trạng thái iPhone để về đầu trang) khi đã đứng yên → không giằng lại', () => {
    tapAt(842);
    go('/pdp');
    go(-1);
    wait(600);
    scroller().scrollTop = 0;
    wait(500);
    expect(scroller().scrollTop).toBe(0);
  });

  it('chạm rồi ở lại trang và cuộn tiếp → Back dùng vị trí cuối, không dùng neo cũ', () => {
    tapAt(842);
    touch();
    scroller().scrollTop = 400;
    go('/pdp');
    go(-1);
    wait(500);
    expect(scroller().scrollTop).toBe(400);
  });

  it('chạm một nút làm trang tự cuộn chỗ khác → hết nhịp giữ thì neo theo chỗ mới', () => {
    tapAt(842);
    scroller().scrollTop = 500;
    wait(1600);
    go('/pdp');
    go(-1);
    expect(scroller().scrollTop).toBe(500);
  });

  it('mở mới bằng PUSH bỏ neo cũ: lần Back sau không dùng lại', () => {
    tapAt(842);
    go('/pdp');
    go('/');
    expect(scroller().scrollTop).toBe(0);
    scroller().scrollTop = 300;
    go('/pdp');
    go(-1);
    wait(500);
    expect(scroller().scrollTop).toBe(300);
  });
});

describe('useScrollRestoration — REPLACE quay lại phần tử trang còn gắn', () => {
  /** zmp-ui giữ phần tử trang cũ lúc trượt ra: location của trang đứng yên tới khi URL về lại đúng pathname của nó. */
  function Frozen() {
    const live = useLocation();
    const [own, setOwn] = useState(live);
    if (live.pathname === own.pathname && live.key !== own.key) setOwn(live);
    return <Routes location={own}><Route path="*" element={<Harness k="home" ready />} /></Routes>;
  }
  const renderFrozen = (entry: string) =>
    render(
      <MemoryRouter initialEntries={[entry]} future={FUTURE}>
        <NavigationTypeProvider><NavProbe /><Frozen /></NavigationTypeProvider>
      </MemoryRouter>,
    );

  it('từ trang khác về (chạm Danh mục rồi Trang chủ ngay) → về đầu trang', () => {
    renderFrozen('/');
    scroller().scrollTop = 900;
    act(() => { navigate('/browse'); });
    expect(scroller().scrollTop).toBe(900);
    act(() => { navigate('/', { replace: true }); });
    expect(scroller().scrollTop).toBe(0);
  });

  it('cùng pathname (đổi bộ lọc) → giữ nguyên vị trí', () => {
    renderFrozen('/browse');
    scroller().scrollTop = 900;
    act(() => { navigate('/browse?sort=newest', { replace: true }); });
    expect(scroller().scrollTop).toBe(900);
  });
});
