// @vitest-environment jsdom
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, flushUntil, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { headingLevels } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  pathname: '/admin',
  auth: { user: { fullName: 'Nguyễn Văn An' } as { fullName: string; role?: string } | null, status: 'authenticated', logout: vi.fn(async () => {}) },
}));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn(), delete: vi.fn() } }));

import PortalHeader, { portalLabel } from './portal-header';

let mounted: Rendered | null = null;
const mount = (pathname: string) => {
  mocks.pathname = pathname;
  mounted = render(<PortalHeader />);
  return mounted.container;
};

beforeEach(() => {
  mocks.get.mockReset().mockResolvedValue({ orders: { pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0, active: 0 }, unreadNotifications: 7, activeSubscriptions: 0 });
  mocks.auth = { user: { fullName: 'Nguyễn Văn An' }, status: 'authenticated', logout: vi.fn(async () => {}) };
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('portalLabel', () => {
  it.each([
    ['/admin', 'Quản trị'],
    ['/admin/pos', 'Quản trị'],
    ['/merchant', 'Đối tác'],
    ['/merchant/doanh-thu', 'Đối tác'],
  ])('%s → %s', (path, label) => {
    expect(portalLabel(path)).toBe(label);
  });

  it.each(['/', '/san-pham/xa-phong', '/brand/abc', '/administrator', null, undefined])('%s không phải cổng nội bộ', (path) => {
    expect(portalLabel(path)).toBeNull();
  });
});

describe('PortalHeader', () => {
  it('trang khách: không vẽ gì (header bán hàng của khách đảm nhiệm)', () => {
    expect(mount('/').innerHTML).toBe('');
  });

  it('khu quản trị và POS: thanh đầu riêng gắn nhãn "Quản trị", có lối về cửa hàng', () => {
    for (const path of ['/admin', '/admin/pos']) {
      const root = mount(path);
      const header = root.querySelector('header')!;
      expect(header.textContent).toContain('Tubu Tree');
      expect(header.querySelector('[data-portal-label]')!.textContent).toBe('Quản trị');
      const back = Array.from(header.querySelectorAll('a')).find((a) => a.textContent?.includes('Về cửa hàng'))!;
      expect(back.getAttribute('href')).toBe('/');
      expect(back.className).toContain('min-h-[44px]');
      mounted!.unmount();
      mounted = null;
    }
  });

  it('cổng đối tác: nhãn "Đối tác"', () => {
    expect(mount('/merchant').querySelector('[data-portal-label]')!.textContent).toBe('Đối tác');
  });

  it('không có giỏ hàng, ô tìm kiếm hay lối vào tài khoản khách; không chiếm h1 của trang', () => {
    const root = mount('/admin');
    expect(root.querySelector('a[href="/gio-hang"]')).toBeNull();
    expect(root.querySelector('a[href="/tai-khoan"]')).toBeNull();
    expect(root.querySelector('[data-site-search], input')).toBeNull();
    expect(headingLevels(root)).toEqual([]);
  });

  // jsdom bỏ qua env() khi phân tích style, nên kiểm trên HTML tĩnh như site-header.spec.
  it('header dính đầu trang, chừa inset phía trên của thiết bị', () => {
    mocks.pathname = '/admin';
    const header = renderToStaticMarkup(<PortalHeader />).match(/<header[^>]*>/)?.[0] ?? '';
    expect(header).toMatch(/\bsticky\b/);
    expect(header).toContain('padding-top:env(safe-area-inset-top, 0px)');
  });

  it('đã đăng nhập: hiện tên ngắn và nút Đăng xuất cao 44px gọi logout', () => {
    const root = mount('/admin');
    expect(root.querySelector('[data-portal-user]')!.textContent).toBe('An');
    const logout = Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes('Đăng xuất'))!;
    expect(logout.className).toContain('min-h-[44px]');
    expect(logout.getAttribute('type')).toBe('button');
    click(logout);
    expect(mocks.auth.logout).toHaveBeenCalledTimes(1);
  });

  it('R70: ADMIN ở /admin có nút "Cài đặt" (bánh răng + chữ, cao 44px) trỏ ?tab=config, đứng trước Đăng xuất', () => {
    mocks.auth = { user: { fullName: 'Nguyễn Văn An', role: 'ADMIN' }, status: 'authenticated', logout: vi.fn(async () => {}) };
    const root = mount('/admin');
    const link = root.querySelector<HTMLAnchorElement>('a[data-portal-settings]')!;
    expect(link.textContent).toBe('Cài đặt');
    expect(link.getAttribute('href')).toBe('/admin?tab=config');
    expect(link.className).toContain('min-h-[44px]');
    expect(link.querySelector('svg')).not.toBeNull();
    const logout = Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes('Đăng xuất'))!;
    expect(link.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('R70: điện thoại chỉ hiện bánh răng (chữ "Cài đặt" thành sr-only dưới sm); nhãn cổng nhường chỗ dưới 360px; logo không bị bóp', () => {
    mocks.auth = { user: { fullName: 'Nguyễn Văn An', role: 'ADMIN' }, status: 'authenticated', logout: vi.fn(async () => {}) };
    const root = mount('/admin');
    const text = root.querySelector('a[data-portal-settings] span')!;
    expect(text.textContent).toBe('Cài đặt');
    expect(text.className).toContain('max-sm:sr-only');
    expect(root.querySelector('[data-portal-label]')!.className).toContain('max-[359px]:sr-only');
    const home = root.querySelector('header a[aria-label^="Tubu Tree"]')!;
    expect(home.className).toContain('min-w-[44px]');
    expect(home.className).toContain('min-h-[44px]');
    expect(home.querySelector('span')!.className).toContain('shrink-0');
  });

  it('R70: nhân viên, khách, hay ADMIN ở cổng đối tác: không có nút Cài đặt', () => {
    for (const [role, path] of [['STAFF', '/admin'], ['CUSTOMER', '/admin'], [undefined, '/admin'], ['ADMIN', '/merchant']] as const) {
      mocks.auth = { user: { fullName: 'Nguyễn Văn An', role }, status: 'authenticated', logout: vi.fn(async () => {}) };
      const root = mount(path);
      expect(root.querySelector('[data-portal-settings]'), `${role} ${path}`).toBeNull();
      mounted!.unmount();
      mounted = null;
    }
  });

  it('nút Mở MSS: chỉ ADMIN ở /admin, đứng trước Cài đặt; người khác không gọi API hỏi cờ', async () => {
    const net = mockFetch({ '/admin/mss/staff-signin': { body: { enabled: true } } });
    vi.stubGlobal('fetch', vi.fn(net.fn));
    try {
      for (const [role, path] of [['STAFF', '/admin'], ['CUSTOMER', '/admin'], ['ADMIN', '/merchant'], ['ADMIN', '/admin']] as const) {
        mocks.auth = { user: { fullName: 'Nguyễn Văn An', role }, status: 'authenticated', logout: vi.fn(async () => {}) };
        const root = mount(path);
        const allowed = role === 'ADMIN' && path === '/admin';
        await (allowed ? flushUntil(() => !!root.querySelector('[data-open-mss]')) : flush());
        const b = root.querySelector('[data-open-mss]');
        expect(!!b, `${role} ${path}`).toBe(allowed);
        expect(net.calls, `${role} ${path}`).toHaveLength(allowed ? 1 : 0);
        if (b) expect(b.compareDocumentPosition(root.querySelector('[data-portal-settings]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        mounted!.unmount();
        mounted = null;
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('nhân viên và ADMIN ở khu quản trị có chuông: số tin chưa đọc, dẫn tới trang Thông báo, đếm cả ở khổ điện thoại', async () => {
    window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    try {
      for (const role of ['STAFF', 'ADMIN']) {
        mocks.auth = { user: { fullName: 'Nguyễn Văn An', role }, status: 'authenticated', logout: vi.fn(async () => {}) };
        const root = mount('/admin');
        await flush(5);
        expect(root.querySelector('a[href="/tai-khoan/thong-bao"]')?.getAttribute('aria-label'), role).toBe('Thông báo, 7 chưa đọc');
        mounted!.unmount();
        mounted = null;
      }
      expect(new Set(mocks.get.mock.calls.map(([p]) => p))).toEqual(new Set(['/me/summary']));
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  it('khách và cổng đối tác không có chuông, không gọi API đếm', async () => {
    for (const [role, path] of [['CUSTOMER', '/admin'], ['ADMIN', '/merchant'], ['STAFF', '/merchant']] as const) {
      mocks.auth = { user: { fullName: 'Nguyễn Văn An', role }, status: 'authenticated', logout: vi.fn(async () => {}) };
      const root = mount(path);
      await flush(5);
      expect(root.querySelector('a[href="/tai-khoan/thong-bao"]'), `${role} ${path}`).toBeNull();
      mounted!.unmount();
      mounted = null;
    }
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('chưa đăng nhập: không có tên và không có nút Đăng xuất', () => {
    mocks.auth = { user: null, status: 'anonymous', logout: vi.fn(async () => {}) };
    const root = mount('/merchant');
    expect(root.querySelector('[data-portal-user]')).toBeNull();
    expect(Array.from(root.querySelectorAll('button')).some((b) => b.textContent?.includes('Đăng xuất'))).toBe(false);
  });
});

describe('PortalHeader: --portal-header-h', () => {
  const readVar = () => document.documentElement.style.getPropertyValue('--portal-header-h');
  const height = { value: 61 };
  let observers: Array<{ cb: () => void; observed: Element[]; disconnected: boolean }> = [];

  beforeEach(() => {
    height.value = 61;
    observers = [];
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ height: height.value }) as DOMRect);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        rec: (typeof observers)[number];
        constructor(cb: () => void) {
          this.rec = { cb, observed: [], disconnected: false };
          observers.push(this.rec);
        }
        observe(el: Element) {
          this.rec.observed.push(el);
        }
        disconnect() {
          this.rec.disconnected = true;
        }
      },
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.documentElement.style.removeProperty('--portal-header-h');
  });

  it('đo chiều cao thật của chính thanh đầu và đặt lên :root', () => {
    mount('/admin');
    expect(readVar()).toBe('61px');
    expect(observers).toHaveLength(1);
    expect(observers[0]!.observed[0]).toBe(document.querySelector('header'));
  });

  it('thanh đổi cao (đổi khổ chữ, xoay máy) thì biến theo kịp', () => {
    mount('/admin');
    height.value = 97;
    act(() => observers[0]!.cb());
    expect(readVar()).toBe('97px');
  });

  it('gỡ thanh thì dọn biến và ngắt theo dõi', () => {
    mount('/admin');
    mounted!.unmount();
    mounted = null;
    expect(readVar()).toBe('');
    expect(observers[0]!.disconnected).toBe(true);
  });

  it('trang khách không vẽ thanh nên không đặt biến', () => {
    mount('/');
    expect(readVar()).toBe('');
    expect(observers).toHaveLength(0);
  });

  it('trình duyệt không có ResizeObserver: vẫn đặt biến một lần và cập nhật khi đổi cỡ cửa sổ', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    mount('/admin');
    expect(readVar()).toBe('61px');
    height.value = 80;
    act(() => void window.dispatchEvent(new Event('resize')));
    expect(readVar()).toBe('80px');
    mounted!.unmount();
    mounted = null;
    expect(readVar()).toBe('');
  });
});
