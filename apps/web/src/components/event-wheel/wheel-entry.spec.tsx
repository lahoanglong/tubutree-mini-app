// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import type { OrderDTO } from '@/lib/shop-client';

// Lối vào vòng quay của web (cờ event_wheel.entry_enabled): một dòng cuối màn Đặt hàng thành công và mục cuối cột trái Tài khoản từ md.
// Dòng trong thẻ danh sách Tài khoản ở điện thoại có spec ở app/tai-khoan/hub-mini.spec.tsx.

const m = vi.hoisted(() => ({ get: vi.fn(), phase: 'authenticated', cfg: {} as Record<string, unknown>, path: '/tai-khoan' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => m.cfg }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: m.phase === 'authenticated' ? { id: 'u1' } : null }) }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => m.phase, useAuthRestoring: () => false }));
vi.mock('@/lib/shell-pathname', () => ({ useShellPathname: () => m.path }));
vi.mock('@/components/newsletter-optin', () => ({ NewsletterOptIn: () => <p>nhận tin ưu đãi</p> }));

import { wheelEntryQuery } from '@tubutree/app-core/commerce/wheel-entry';
import { AccountShell } from '@/components/account/account-shell';
import { OrderSuccess } from '@/components/checkout/order-success';
import { WheelEntry } from './wheel-entry';

const gift = { id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: '' };
const ORDER = {
  id: 'o1', code: 'TB-9', status: 'CONFIRMED', subtotal: 100000, discount: 0, shippingFee: 30000, total: 130000, pointsEarned: 0,
  paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', createdAt: '2026-10-19T00:00:00Z', items: [],
} as unknown as OrderDTO;
let world: { slug: string | null; gifts: object[] };
let mounted: Rendered[] = [];
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const mount = async (ui: React.ReactElement, qc = client()) => {
  const r = render(ui, qc);
  mounted.push(r);
  await flush(6);
  return r.container;
};
const paths = () => m.get.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith('/event-wheel/')).sort();
const links = (c: ParentNode) => [...c.querySelectorAll<HTMLAnchorElement>('a[href^="/quay-qua"]')];

beforeEach(() => {
  m.phase = 'authenticated';
  m.path = '/tai-khoan';
  m.cfg = { isLoaded: true, subscribeDiscountPct: 0.12, eventWheelEntryEnabled: true };
  world = { slug: 'noel', gifts: [] };
  m.get.mockReset().mockImplementation(async (p: string) => (p === '/event-wheel/active' ? { slug: world.slug } : { gifts: world.gifts }));
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
});

describe('WheelEntry (web)', () => {
  it('sự kiện mở: một liên kết tới trang quay kèm nguồn của màn', async () => {
    const c = await mount(<WheelEntry />);
    expect(links(c).map((a) => a.getAttribute('href'))).toEqual(['/quay-qua?src=dat-hang-xong']);
    expect(c.textContent).toContain('Vòng quay quà tặng');
  });

  it('sự kiện đóng mà còn quà: Quà của tôi', async () => {
    world = { slug: null, gifts: [gift, { ...gift, id: 'c2' }] };
    const c = await mount(<WheelEntry />);
    expect(links(c)[0]!.textContent).toContain('Quà của tôi');
    expect(links(c)[0]!.textContent).toContain('2 quà còn hạn');
  });

  it('không có gì hoặc API lỗi: không vẽ gì, kể cả khung', async () => {
    world = { slug: null, gifts: [] };
    expect((await mount(<WheelEntry />)).innerHTML).toBe('');
    m.get.mockRejectedValue(new Error('500'));
    expect((await mount(<WheelEntry />)).innerHTML).toBe('');
  });

  it('khách chưa đăng nhập đặt hàng: chỉ hỏi sự kiện đang mở, không gọi đường đọc quà (401)', async () => {
    m.phase = 'guest';
    const c = await mount(<WheelEntry />);
    expect(links(c)).toHaveLength(1);
    expect(paths()).toEqual(['/event-wheel/active']);
  });

  it('phiên còn đang khôi phục: chưa hỏi gì', async () => {
    m.phase = 'loading';
    expect((await mount(<WheelEntry />)).innerHTML).toBe('');
    expect(paths()).toEqual([]);
  });

  describe('câu trả lời về lúc chân trang đang trong màn', () => {
    class FakeObserver {
      static all: FakeObserver[] = [];
      targets: Element[] = [];
      live = true;
      constructor(readonly cb: IntersectionObserverCallback) {
        FakeObserver.all.push(this);
      }
      observe(el: Element) {
        this.targets.push(el);
      }
      disconnect() {
        this.live = false;
      }
      report(visible: Element[], changed = this.targets) {
        act(() => this.cb(changed.map((target) => ({ target, isIntersecting: visible.includes(target) }) as unknown as IntersectionObserverEntry), this as never));
      }
    }
    let phone: HTMLElement;
    let desk: HTMLElement;
    beforeEach(() => {
      FakeObserver.all = [];
      vi.stubGlobal('IntersectionObserver', FakeObserver);
      phone = document.createElement('footer');
      desk = document.createElement('footer');
      document.body.append(phone, desk);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      phone.remove();
      desk.remove();
    });

    it('chưa chèn dòng vì chèn là đẩy chân trang; chân trang ra khỏi màn thì hiện rồi ở lại', async () => {
      const c = await mount(<WheelEntry />);
      expect(c.innerHTML).toBe('');
      const io = FakeObserver.all[0]!;
      io.report([phone]);
      expect(c.innerHTML).toBe('');
      io.report([], [desk]);
      expect(c.innerHTML).toBe('');
      io.report([], [phone]);
      expect(links(c)).toHaveLength(1);
      expect(io.live).toBe(false);
    });

    it('chân trang ở ngoài màn: hiện ngay', async () => {
      const c = await mount(<WheelEntry />);
      expect(FakeObserver.all).toHaveLength(1);
      FakeObserver.all[0]!.report([]);
      expect(links(c)).toHaveLength(1);
    });
  });
});

describe('Màn Đặt hàng thành công (web)', () => {
  it('cờ bật: chỉ khổ điện thoại cao ít nhất bằng khung nhìn (thanh công cụ trình duyệt thu lại vẫn không lộ chân trang); máy tính và cờ tắt giữ chiều cao cũ', async () => {
    const tall = (c: ParentNode) => ['mobile', 'desktop'].map((id) => c.querySelector(`[data-testid="order-success-${id}"]`)!.classList.contains('min-h-screen'));
    expect(tall(await mount(<OrderSuccess order={ORDER} etaLabel={null} continueHref="/" />))).toEqual([true, false]);
    m.cfg = { isLoaded: true, subscribeDiscountPct: 0.12 };
    expect(tall(await mount(<OrderSuccess order={ORDER} etaLabel={null} continueHref="/" />))).toEqual([false, false]);
  });

  it('cờ bật: mỗi khổ một dòng, đứng cuối màn; hai khổ dùng chung một lượt gọi API', async () => {
    const c = await mount(<OrderSuccess order={ORDER} etaLabel={null} continueHref="/" />);
    for (const id of ['order-success-mobile', 'order-success-desktop']) {
      const view = c.querySelector(`[data-testid="${id}"]`)!;
      expect(links(view)).toHaveLength(1);
      const last = [...view.querySelectorAll('p')].find((p) => p.textContent === 'nhận tin ưu đãi')!;
      expect(last.compareDocumentPosition(links(view)[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(paths()).toEqual(['/event-wheel/active', '/event-wheel/gifts']);
  });

  it('cờ tắt: không dòng nào, không gọi API vòng quay', async () => {
    m.cfg = { isLoaded: true, subscribeDiscountPct: 0.12, eventWheelEnabled: true };
    const c = await mount(<OrderSuccess order={ORDER} etaLabel={null} continueHref="/" />);
    expect(links(c)).toHaveLength(0);
    expect(paths()).toEqual([]);
  });
});

describe('Cột trái Tài khoản (từ md)', () => {
  const shell = (
    <AccountShell>
      <main>nội dung</main>
    </AccountShell>
  );

  const known = (userId: string) => {
    const qc = client();
    qc.setQueryData(wheelEntryQuery({} as never, userId).queryKey, { open: true, gifts: 0 });
    return qc;
  };

  it('câu trả lời trang Tổng quan đã lấy: mục vòng quay là mục CUỐI cột nên hiện muộn không đẩy mục nào; cột không tự gọi API', async () => {
    const c = await mount(shell, known('u1'));
    const all = [...c.querySelectorAll('nav a')];
    expect(all[all.length - 1]!.getAttribute('href')).toBe('/quay-qua?src=tai-khoan');
    expect(paths()).toEqual([]);
  });

  it('câu trả lời còn lại của tài khoản khác: không hiện', async () => {
    expect(links(await mount(shell, known('u-khac')))).toHaveLength(0);
  });

  it('cờ tắt: không có mục, không gọi API', async () => {
    m.cfg = { isLoaded: true };
    const c = await mount(shell);
    expect(links(c)).toHaveLength(0);
    expect(paths()).toEqual([]);
  });
});
