// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

// mv-order: hub tài khoản giống Mini App ở điện thoại. Gốc: chép ý profile-hub.spec.tsx, profile-brand-owner.spec.tsx và profile.spec.ts (Mini App): thẻ danh tính, hai số dư,
// hàng bốn trạng thái đơn, một thẻ danh sách dòng.

const mocks = vi.hoisted(() => ({
  auth: {
    user: { id: 'u1', fullName: 'Nguyễn An', avatarUrl: null as string | null, role: 'CUSTOMER', referralCode: 'AN1', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0 } as Record<string, unknown>,
    status: 'authenticated',
    initialized: true,
    sessionUnavailable: false,
    logout: vi.fn(),
    retrySession: vi.fn(),
  },
  routes: {} as Record<string, () => unknown>,
  calls: [] as string[],
  notReady: new Set<string>(),
  meName: 'Nguyễn An' as string | null,
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/route-map', () => ({ isWebRouteReady: (p: string) => !mocks.notReady.has(p) }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: async (path: string) => {
      mocks.calls.push(path);
      const h = mocks.routes[path];
      if (!h) throw new Error(`no route ${path}`);
      return h();
    },
  },
}));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getMe: async () => ({ fullName: mocks.meName, phone: '0912345678', pointsBalance: 1800, pointsConvertedBalance: 0, walletBalance: 50000 }),
  fetchOrdersPage: async () => ({ data: [], meta: { page: 1, limit: 20, total: 0 } }),
}));

vi.mock('@/lib/shell-pathname', () => ({ useShellPathname: () => '/tai-khoan' }));
const claimOn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/guest-checkout/claim', () => ({ useGuestOrderClaim: (on: boolean) => claimOn(on) }));

import { QueryClient } from '@tanstack/react-query';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { AccountShell } from '@/components/account/account-shell';
import AccountPage from './page';
import { ApiError } from '@/lib/client-api';

const defaults = (): Record<string, () => unknown> => ({
  '/me/loyalty': () => ({ tier: { name: 'Hạt Giống' }, pointsBalance: 1800, pointsConvertedBalance: 0 }),
  '/me/coupons': () => [{ id: 'c1' }, { id: 'c2' }],
  '/me/notifications/unread-count': () => ({ count: 2 }),
  '/config/public': () => ({ aiAdvisorEnabled: false, loyalty: { marketplaceClaimEnabled: false } }),
  '/brand/owner/me': () => {
    throw new ApiError('Không tìm thấy', 404);
  },
  '/dealer/me': () => ({ status: 'NONE', isDealer: false }),
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<AccountPage />);
  mounted.push(r);
  await flush(8);
  return r.container;
};
const link = (c: HTMLElement, href: string) => c.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
const headings2 = (c: HTMLElement) => Array.from(c.querySelectorAll('h2')).map((h) => h.textContent);

beforeEach(() => {
  mocks.auth.user = { id: 'u1', fullName: 'Nguyễn An', avatarUrl: null, role: 'CUSTOMER', referralCode: 'AN1', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0 };
  mocks.auth.status = 'authenticated';
  mocks.auth.logout.mockReset();
  mocks.routes = defaults();
  mocks.calls = [];
  mocks.notReady = new Set();
  mocks.meName = 'Nguyễn An';
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

describe('hub /tai-khoan như Mini App (điện thoại)', () => {
  it('cờ mời bạn cho khách vãng lai bật: đăng nhập từ đâu mở trang này cũng đưa đơn về; cờ tắt thì như cũ', async () => {
    await mount();
    expect(claimOn).not.toHaveBeenCalledWith(true);
    mocks.routes['/config/public'] = () => ({ aiAdvisorEnabled: false, loyalty: { marketplaceClaimEnabled: false }, guestInviteEnabled: true });
    await mount();
    expect(claimOn).toHaveBeenLastCalledWith(true);
  });

  it('h1 chỉ cho trình đọc màn hình; không có dòng "← Trang chủ" ở điện thoại; không dải tiêu đề', async () => {
    const c = await mount();
    expect(c.querySelector('h1')!.className).toContain('sr-only');
    expect(c.querySelector('main')!.hasAttribute('data-page-bleed')).toBe(false);
    const back = Array.from(c.querySelectorAll('a')).find((a) => a.textContent?.includes('Trang chủ'))!;
    expect(back.closest('.max-md\\:hidden')).not.toBeNull();
  });

  it('dải xanh chuyển màu tràn ngang ôm tên và hạng, không bấm được; hai ô số dư là thẻ trắng nổi đè mép dưới', async () => {
    const c = await mount();
    const band = c.querySelector<HTMLElement>('[data-surface="inverse"]')!;
    expect(band.className).toContain('bg-[linear-gradient(');
    expect(band.closest('a')).toBeNull();
    expect(band.querySelector('a')).toBeNull();
    expect(band.textContent).toContain('Nguyễn An');
    expect(c.querySelector('a[href="/tai-khoan/ho-so"]')).toBeNull();
    const tiles = Array.from(c.querySelectorAll('a')).filter((a) => /(Điểm Xanh|Ví Tubu|Mã giảm giá)$/.test(a.textContent ?? '') && a.className.includes('min-h-11'));
    expect(tiles.map((t) => t.getAttribute('href'))).toEqual(['/tai-khoan/diem-xanh', '/tai-khoan/vi-tubu']);
    for (const t of tiles) {
      expect(t.className).toContain('bg-[var(--color-bg-surface)]');
      expect(t.className).toContain('text-center');
    }
    expect(tiles[0]!.parentElement!.className).toContain('-mt-5');
    expect(tiles[0]!.parentElement!.className).toContain('grid-cols-2');
  });

  it('hàng trạng thái đơn có bốn ô (không còn Định kỳ) ở điện thoại và khối "Đơn hàng của tôi" có ô tìm chỉ từ md', async () => {
    const c = await mount();
    const row = c.querySelector('section[aria-label="Đơn của tôi"]')!;
    expect(row.querySelectorAll('a.tubu-press').length).toBe(5);
    expect(row.querySelector('.grid-cols-4')!.children).toHaveLength(4);
    expect(row.querySelector('.grid-cols-5')).toBeNull();
  });

  describe('dòng vòng quay (cờ event_wheel.entry_enabled)', () => {
    const wheelLinks = (c: HTMLElement) => [...c.querySelectorAll<HTMLAnchorElement>('a[href^="/quay-qua"]')];
    beforeEach(() => {
      mocks.routes['/event-wheel/active'] = () => ({ slug: 'noel' });
      mocks.routes['/event-wheel/gifts'] = () => ({ gifts: [] });
    });

    it('cờ bật, sự kiện mở: dòng CUỐI thẻ danh sách, chỉ dưới md (từ md mục nằm ở cột trái)', async () => {
      mocks.routes['/config/public'] = () => ({ eventWheelEntryEnabled: true });
      const c = await mount();
      const [row] = wheelLinks(c);
      expect(row!.getAttribute('href')).toBe('/quay-qua?src=tai-khoan');
      const li = row!.closest('li')!;
      expect(li.className).toContain('md:hidden');
      expect(li.parentElement!.lastElementChild).toBe(li);
      expect(li.parentElement!.querySelector('a[href="/tai-khoan/cai-dat"]')).not.toBeNull();
    });

    it('cờ tắt: không có dòng, không gọi API vòng quay', async () => {
      mocks.routes['/config/public'] = () => ({ eventWheelEnabled: true });
      const c = await mount();
      expect(wheelLinks(c)).toHaveLength(0);
      expect(mocks.calls.filter((p) => p.startsWith('/event-wheel/'))).toEqual([]);
    });

    it('trang thật có cả cột trái: hai nơi hiện dùng chung một lượt gọi API', async () => {
      mocks.routes['/config/public'] = () => ({ eventWheelEntryEnabled: true });
      const r = render(<AccountShell><AccountPage /></AccountShell>);
      mounted.push(r);
      await flush(8);
      expect(wheelLinks(r.container)).toHaveLength(2);
      expect(mocks.calls.filter((p) => p.startsWith('/event-wheel/')).sort()).toEqual(['/event-wheel/active', '/event-wheel/gifts']);
    });

    it('khách chưa đăng nhập, cấu hình đã có sẵn trong bộ nhớ đệm: không hỏi API vòng quay cho màn mời đăng nhập', async () => {
      mocks.auth.status = 'idle';
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      qc.setQueryData(publicConfigQuery({} as never).queryKey, { eventWheelEntryEnabled: true } as never);
      const r = render(<AccountPage />, qc);
      mounted.push(r);
      await flush(8);
      expect(mocks.calls.filter((p) => p.startsWith('/event-wheel/'))).toEqual([]);
    });

    it('API lỗi: không để lại dòng trống trong thẻ', async () => {
      mocks.routes['/config/public'] = () => ({ eventWheelEntryEnabled: true });
      mocks.routes['/event-wheel/gifts'] = () => {
        throw new ApiError('Lỗi', 500);
      };
      const c = await mount();
      expect(wheelLinks(c)).toHaveLength(0);
      const list = link(c, '/tai-khoan/cai-dat')!.closest('ul')!;
      expect([...list.children].every((li) => (li.textContent ?? '') !== '')).toBe(true);
    });
  });

  it('khối "Đơn hàng của tôi" ẩn ở điện thoại (Mini App không có)', async () => {
    const c = await mount();
    const h = Array.from(c.querySelectorAll('h2')).find((e) => e.textContent?.includes('Đơn hàng của tôi'))!;
    expect(h.closest('div.max-md\\:hidden')).not.toBeNull();
  });
});
