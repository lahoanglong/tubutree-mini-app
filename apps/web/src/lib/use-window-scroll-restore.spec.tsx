// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@/test-utils/render-hook';
import { useWindowScrollRestore } from './use-window-scroll-restore';

let y = 0;
let maxY = 6000;
beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  y = 0;
  maxY = 6000;
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => y });
  window.scrollTo = ((_x: number, to: number) => {
    y = Math.min(to, maxY);
  }) as typeof window.scrollTo;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const back = () => window.dispatchEvent(new PopStateEvent('popstate'));

describe('useWindowScrollRestore', () => {
  it('Back (popstate) rồi mount: khôi phục vị trí đã lưu, thử lại khi trang còn ngắn', () => {
    sessionStorage.setItem('tubu_scroll_web:home', '4529');
    maxY = 2200;
    back();
    renderHook(() => useWindowScrollRestore('home'));
    expect(y).toBe(2200);
    maxY = 6000;
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(y).toBe(4529);
  });

  it('mở mới bằng link (không có popstate gần đây): bắt đầu từ đầu trang dù còn vị trí cũ', () => {
    sessionStorage.setItem('tubu_scroll_web:home', '4529');
    vi.setSystemTime(Date.now() + 10_000);
    renderHook(() => useWindowScrollRestore('home'));
    expect(y).toBe(0);
  });

  it('cuộn thì lưu (debounce) và lưu lại khi rời trang', () => {
    vi.setSystemTime(Date.now() + 10_000);
    const { unmount } = renderHook(() => useWindowScrollRestore('home'));
    y = 1200;
    window.dispatchEvent(new Event('scroll'));
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('1200');
    y = 1300;
    window.dispatchEvent(new Event('scroll'));
    unmount();
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('1300');
  });

  it('khách chạm trang thì thôi thử lại', () => {
    sessionStorage.setItem('tubu_scroll_web:home', '4529');
    maxY = 2200;
    back();
    renderHook(() => useWindowScrollRestore('home'));
    maxY = 6000;
    window.dispatchEvent(new Event('touchstart'));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(y).toBe(2200);
  });

  it('rời trang giữa lúc đang khôi phục (bị kẹp) không ghi đè vị trí đã lưu', () => {
    sessionStorage.setItem('tubu_scroll_web:home', '4529');
    maxY = 2200;
    back();
    const { unmount } = renderHook(() => useWindowScrollRestore('home'));
    window.dispatchEvent(new Event('scroll'));
    unmount();
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('4529');
  });

  it('tài liệu mới nạp bằng Back/Forward (không có popstate): khôi phục một lần, thử lại tới khi đủ cao', async () => {
    vi.setSystemTime(Date.now() + 10_000);
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'back_forward', name: `${location.origin}/` } as PerformanceNavigationTiming]);
    vi.resetModules();
    const { useWindowScrollRestore: fresh } = await import('./use-window-scroll-restore');
    sessionStorage.setItem('tubu_scroll_web:home', '8400');
    maxY = 3000;
    const first = renderHook(() => fresh('home'));
    expect(y).toBe(3000);
    for (let i = 0; i < 8; i++) {
      maxY += 1000;
      act(() => {
        vi.advanceTimersByTime(300);
      });
    }
    expect(y).toBe(8400);
    first.unmount();
    y = 0;
    renderHook(() => fresh('home'));
    expect(y).toBe(0);
  });

  it('tài liệu nạp lại thường (không phải Back/Forward): bắt đầu từ đầu trang', async () => {
    vi.setSystemTime(Date.now() + 10_000);
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'navigate' } as PerformanceNavigationTiming]);
    vi.resetModules();
    const { useWindowScrollRestore: fresh } = await import('./use-window-scroll-restore');
    sessionStorage.setItem('tubu_scroll_web:home', '8400');
    renderHook(() => fresh('home'));
    expect(y).toBe(0);
  });

  it('tài liệu nạp bằng Back vào trang khác (nav.name khác pathname): không khôi phục', async () => {
    vi.setSystemTime(Date.now() + 10_000);
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'back_forward', name: `${location.origin}/dang-nhap` } as PerformanceNavigationTiming]);
    vi.resetModules();
    const { useWindowScrollRestore: fresh } = await import('./use-window-scroll-restore');
    sessionStorage.setItem('tubu_scroll_web:home', '8400');
    renderHook(() => fresh('home'));
    expect(y).toBe(0);
  });

  it('hết giờ mà chưa tới đích rồi rời trang: ghi vị trí đang đứng, không giữ giá trị cũ', () => {
    sessionStorage.setItem('tubu_scroll_web:home', '8400');
    maxY = 3000;
    back();
    const { unmount } = renderHook(() => useWindowScrollRestore('home'));
    maxY = 7000;
    act(() => {
      vi.advanceTimersByTime(4200);
    });
    expect(y).toBe(7000);
    unmount();
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('7000');
  });

  it('pointerdown (kéo thanh cuộn, bấm chip) thì thôi thử lại', () => {
    sessionStorage.setItem('tubu_scroll_web:home', '4529');
    maxY = 2200;
    back();
    renderHook(() => useWindowScrollRestore('home'));
    maxY = 6000;
    window.dispatchEvent(new Event('pointerdown'));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(y).toBe(2200);
  });

  it('bấm link rồi trang co lại và cuộn về đầu trước khi gỡ hook: lưu vị trí lúc bấm', () => {
    vi.setSystemTime(Date.now() + 10_000);
    const { unmount } = renderHook(() => useWindowScrollRestore('home'));
    y = 6000;
    window.dispatchEvent(new Event('scroll'));
    act(() => {
      vi.advanceTimersByTime(150);
    });
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    y = 5900;
    window.dispatchEvent(new Event('scroll'));
    y = 0;
    window.dispatchEvent(new Event('scroll'));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    unmount();
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('6000');
  });

  it('bấm nhưng ở lại trang (chip): hết nhịp giữ thì lưu vị trí hiện tại', () => {
    vi.setSystemTime(Date.now() + 10_000);
    const { unmount } = renderHook(() => useWindowScrollRestore('home'));
    y = 6000;
    window.dispatchEvent(new Event('scroll'));
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    y = 2500;
    window.dispatchEvent(new Event('scroll'));
    act(() => {
      vi.advanceTimersByTime(1600);
    });
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('2500');
    unmount();
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('2500');
  });

  it('tới đích rồi trình duyệt tự khôi phục vị trí cũ kéo ngược: kéo lại về đích', () => {
    sessionStorage.setItem('tubu_scroll_web:home', '6091');
    maxY = 7000;
    back();
    renderHook(() => useWindowScrollRestore('home'));
    expect(y).toBe(6091);
    y = 5938;
    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(y).toBe(6091);
  });

  it('rời trang không qua bấm (Back trình duyệt) khi scrollY đã đổi: vẫn lưu vị trí đã ghi nhận', () => {
    vi.setSystemTime(Date.now() + 10_000);
    const { unmount } = renderHook(() => useWindowScrollRestore('home'));
    y = 5000;
    window.dispatchEvent(new Event('scroll'));
    act(() => {
      vi.advanceTimersByTime(150);
    });
    y = 0;
    unmount();
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('5000');
  });

  it('bấm ở 5000, cuộn tới 6000 trong nhịp giữ, bấm tiếp: lưu 6000', () => {
    vi.setSystemTime(Date.now() + 10_000);
    const { unmount } = renderHook(() => useWindowScrollRestore('home'));
    y = 5000;
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    y = 6000;
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    y = 0;
    unmount();
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('6000');
  });

  it('bấm là ghi ngay (nạp cứng không có cleanup)', () => {
    vi.setSystemTime(Date.now() + 10_000);
    renderHook(() => useWindowScrollRestore('home'));
    y = 4200;
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('4200');
  });

  it('trình duyệt kéo ngược ở ~200ms (sau nhịp ổn định đầu): vẫn kéo lại về đích', () => {
    sessionStorage.setItem('tubu_scroll_web:home', '6091');
    maxY = 7000;
    back();
    renderHook(() => useWindowScrollRestore('home'));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(y).toBe(6091);
    y = 5938;
    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(y).toBe(6091);
  });
});

describe('useWindowScrollRestore — neo theo khối đã bấm', () => {
  let blockAt = 5000;
  let link: HTMLElement;
  const wait = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  const tapAt = (at: number) => {
    y = at;
    link.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  };
  /** Bấm món ở 4600, rời trang, khối phía trên đổi `shift` px, rồi Back. */
  const leaveAndBack = (shift: number) => {
    const first = renderHook(() => useWindowScrollRestore('home'));
    tapAt(4600);
    y = 0;
    first.unmount();
    blockAt += shift;
    back();
    return renderHook(() => useWindowScrollRestore('home'));
  };
  beforeEach(() => {
    blockAt = 5000;
    maxY = 9000;
    document.body.innerHTML = '<div data-home-block="suggest"><a>món</a></div>';
    link = document.querySelector('a')!;
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => maxY + window.innerHeight);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: blockAt - y }) as DOMRect);
    vi.setSystemTime(Date.now() + 10_000);
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('khối phía trên mọc thêm 292px: món về đúng chỗ trên màn hình', () => {
    leaveAndBack(292);
    expect(blockAt - y).toBe(400);
  });

  it('khối phía trên thu lại 240px hơn một giây sau khi về: tự kéo theo', () => {
    leaveAndBack(0);
    wait(1200);
    blockAt -= 240;
    wait(100);
    expect(blockAt - y).toBe(400);
  });

  it('khách lăn chuột thì thôi canh', () => {
    leaveAndBack(0);
    window.dispatchEvent(new Event('wheel'));
    y = 1000;
    wait(500);
    expect(y).toBe(1000);
  });

  it('khách đã vuốt từ trước lúc trang gắn JS (chỉ còn touchmove): thôi canh', () => {
    leaveAndBack(0);
    window.dispatchEvent(new Event('touchmove'));
    y = 1000;
    wait(500);
    expect(y).toBe(1000);
  });

  it('bấm giỏ ở thanh đầu trang dính rồi Back: về đúng số px đã cuộn, không bị coi là đã đúng chỗ', () => {
    document.querySelector<HTMLElement>('[data-home-block]')!.style.position = 'sticky';
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: 0 }) as DOMRect);
    leaveAndBack(0);
    expect(y).toBe(4600);
  });

  it('chỉ có click (bàn phím, trình đọc màn hình) lúc còn đang canh: thôi canh và ghi vị trí của cú bấm đó', () => {
    const second = leaveAndBack(100);
    expect(y).toBe(4700);
    link.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    y = 0;
    wait(300);
    expect(y).toBe(0);
    second.unmount();
    expect(sessionStorage.getItem('tubu_scroll_web:home')).toBe('4700');
  });

  it('mở mới bằng link thì bỏ neo cũ: lần Back sau không dùng lại', () => {
    leaveAndBack(0).unmount();
    vi.setSystemTime(Date.now() + 10_000);
    y = 0;
    const third = renderHook(() => useWindowScrollRestore('home'));
    y = 700;
    window.dispatchEvent(new Event('scroll'));
    third.unmount();
    back();
    renderHook(() => useWindowScrollRestore('home'));
    expect(y).toBe(700);
  });
});
