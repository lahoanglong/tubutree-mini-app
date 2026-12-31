// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { affiliateDashboardQuery } from '@tubutree/app-core/queries/affiliate';
import { resetTransferLock } from '@tubutree/app-core/ctv-dashboard';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { ApiError } from '@/lib/client-api';

type Call = { method: string; path: string; body?: unknown; query?: Record<string, unknown> };

const state = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  me: null as Record<string, unknown> | null,
  config: {} as Record<string, unknown>,
  dash: null as Record<string, unknown> | null,
  links: [] as unknown[],
  commissions: [] as unknown[],
  payouts: [] as unknown[],
  tax: { year: 2026, fullName: null, taxId: null, items: [], totals: { grossAmount: 0, taxWithheld: 0, netAmount: 0 } } as Record<string, unknown>,
  tiers: null as Record<string, unknown> | null,
  milestones: null as Record<string, unknown> | null,
  storefronts: [] as unknown[],
  products: [] as unknown[],
  picker: [] as unknown[],
  fail: new Set<string>(),
  calls: [] as Call[],
  share: vi.fn(),
  copied: [] as string[],
  registerGate: null as null | Promise<unknown>,
  meGate: null as null | Promise<unknown>,
  linksGate: null as null | Promise<unknown>,
  postFail: new Set<string>(),
  postStatus: new Map<string, number>(),
  dashGate: null as null | Promise<unknown>,
  walletGate: null as null | Promise<unknown>,
  failGate: null as null | Promise<unknown>,
  routeReady: { gianHang: true },
  courses: [{ id: 'c1' }] as unknown[],
  tab: undefined as string | undefined,
  profile: null as Record<string, unknown> | null,
  startZaloLink: vi.fn(async (_returnTo: string) => undefined),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock('@/components/ui/segmented-tabs', async (importOriginal) => {
  const React = await import('react');
  return {
    ...(await importOriginal<typeof import('@/components/ui/segmented-tabs')>()),
    useTabParam: (_keys: readonly string[], fallback: string) => React.useState(state.tab ?? fallback),
  };
});
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => state.phase }));
vi.mock('@/components/affiliate/share-poster', () => ({
  SharePoster: ({ input }: { input: unknown }) => <div data-testid="poster">{JSON.stringify(input)}</div>,
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ retrySession: vi.fn(), user: { id: 'ctv1' }, startZaloLink: state.startZaloLink, logout: vi.fn() }) }));
vi.mock('@/lib/platform-bridge', () => ({ platformBridge: { share: (...a: unknown[]) => state.share(...a) } }));
vi.mock('@/lib/route-map', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/route-map')>()),
  isWebRouteReady: (p: string) => p === '/hoc-vien' || (p === '/ctv/gian-hang' && state.routeReady.gianHang),
}));
// Máy chủ giả: cắt mảng theo con trỏ id + take như API thật (mới nhất trước, mảng đã sắp sẵn).
function pageOf(rows: unknown[], query?: { take?: number; cursor?: string }) {
  const list = rows as { id: string }[];
  const start = query?.cursor ? list.findIndex((r) => r.id === query.cursor) + 1 : 0;
  return query?.take ? list.slice(start, start + query.take) : list.slice(start);
}
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: async (path: string, opts?: { query?: Record<string, unknown> }) => {
      state.calls.push({ method: 'get', path, ...(opts?.query && Object.keys(opts.query).length > 0 ? { query: opts.query } : {}) });
      if (state.fail.has(path)) {
        await state.failGate;
        if (state.fail.has(path)) throw new Error('mất mạng');
      }
      if (path === '/affiliate/me') {
        await state.meGate;
        return state.me;
      }
      if (path === '/affiliate/dashboard') {
        await state.dashGate;
        return state.dash;
      }
      if (path === '/affiliate/links') {
        await state.linksGate;
        return state.links;
      }
      if (path === '/affiliate/commissions') return pageOf(state.commissions, opts?.query);
      if (path === '/affiliate/payouts') return pageOf(state.payouts, opts?.query);
      if (path === '/affiliate/tiers') return state.tiers;
      if (path === '/affiliate/milestones') return state.milestones;
      if (path === '/academy/courses') return state.courses;
      if (path === '/affiliate/analytics/storefronts') return { storefronts: state.storefronts };
      if (path === '/affiliate/analytics/products') return state.products;
      if (path === '/storefront/me/products') return state.picker;
      if (path === '/config/public') return state.config;
      if (path === '/me') return state.profile;
      if (path === '/me/wallet') {
        await state.walletGate;
        return { walletBalance: 50_000 };
      }
      return state.tax;
    },
    post: async (path: string, body?: unknown) => {
      state.calls.push({ method: 'post', path, body });
      if (path === '/affiliate/register') await state.registerGate;
      if (state.postFail.has(path)) throw new Error('mất mạng');
      const status = state.postStatus.get(path);
      if (status) throw new ApiError('Lời từ chối của máy chủ', status);
      return { ok: true, referralCode: 'TUBU88', shortCode: 'x' };
    },
  },
}));

import AffiliatePage from './ctv-page';

let mounted: Rendered[] = [];
const mount = (client?: QueryClient) => {
  const r = render(<AffiliatePage />, client);
  mounted.push(r);
  return r;
};
const posts = () => state.calls.filter((c) => c.method === 'post');
const linkGets = () => state.calls.filter((c) => c.method === 'get' && c.path === '/affiliate/links').length;

const DASH = {
  todayCommission: 5_000,
  monthCommission: 125_000,
  pendingCommission: 30_000,
  withdrawableCommission: 80_000,
  withdrawingCommission: 20_000,
  totalClicks: 4,
  totalConversions: 1,
  monthRevenue: 0,
  autoWalletTransfer: true,
  tier: { name: 'Hạt Giống', emoji: '🌱', nextName: null, nextThreshold: null, toNext: 0 },
};

beforeEach(() => {
  resetTransferLock();
  state.phase = 'authenticated';
  state.me = { isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 };
  state.dash = DASH;
  state.config = {};
  state.links = [];
  state.commissions = [];
  state.payouts = [];
  state.tiers = null;
  state.milestones = null;
  state.storefronts = [];
  state.products = [];
  state.picker = [];
  state.fail = new Set();
  state.calls = [];
  state.share = vi.fn(async () => 'shared');
  state.registerGate = null;
  state.meGate = null;
  state.linksGate = null;
  state.postFail = new Set();
  state.postStatus = new Map();
  state.dashGate = null;
  state.walletGate = null;
  state.failGate = null;
  state.routeReady.gianHang = true;
  state.courses = [{ id: 'c1' }];
  state.tab = undefined;
  state.profile = null;
  state.startZaloLink.mockClear();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void state.copied.push(t) } });
  state.copied = [];
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/ctv — cổng vào theo phiên', () => {
  it('khách: nút đăng nhập mang returnTo=/ctv, nút quay lại về Trang chủ (/), không link sang /hoc-vien và không gọi API CTV', async () => {
    state.phase = 'guest';
    const { container } = mount();
    await flush();
    expect(container.querySelector('a[href="/dang-nhap?returnTo=%2Fctv"]')).not.toBeNull();
    expect(container.querySelector('a[href="/"]')?.textContent).toContain('Trang chủ');
    expect(container.querySelector('a[href="/tai-khoan"]')).toBeNull();
    expect(container.querySelector('a[href="/hoc-vien"]')).toBeNull();
    expect(container.querySelector('a[href="#quyen-loi-ctv"]')).not.toBeNull();
    expect(container.querySelector('#quyen-loi-ctv')).not.toBeNull();
    expect(container.querySelector('h1')?.closest('header')?.getAttribute('data-back-href')).toBe('/');
    expect(state.calls).toEqual([]);
  });

  it('đang khôi phục phiên: hiện "Đang tải…", chưa gọi API', async () => {
    state.phase = 'loading';
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('Đang tải…');
    expect(state.calls).toEqual([]);
  });

  it('mất kết nối lúc khôi phục: nói đúng chuyện đó, không mời đăng nhập', async () => {
    state.phase = 'unavailable';
    const { container } = mount();
    await flush();
    expect(container.querySelector('a[href^="/dang-nhap"]')).toBeNull();
    expect(container.textContent).toMatch(/kết nối/i);
  });

  it('lỗi tải /affiliate/me: có nút Thử lại gọi lại API', async () => {
    state.fail.add('/affiliate/me');
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('mất mạng');
    state.fail.clear();
    click(byText(container, 'button', 'Thử lại'));
    await flush();
    expect(container.textContent).toContain('Có thể chuyển vào Ví');
  });

  it('hồ sơ CTV về khi người dùng bàn phím đang đứng ở link lùi: cùng một khung trang (bảng CTV, đăng ký hay không đăng ký được), focus không rơi về <body>', async () => {
    for (const me of [
      { isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 },
      { isAffiliate: false, referralCode: '', walletBalance: 0 },
      { isAffiliate: false, canRegister: false, referralCode: '', walletBalance: 0 },
    ]) {
      state.me = me;
      const gate = deferred();
      state.meGate = gate.promise;
      const r = mount();
      await flush();
      const back = r.container.querySelector<HTMLAnchorElement>('a[href="/tai-khoan"]')!;
      const main = r.container.querySelector('main')!;
      back.focus();
      expect(document.activeElement).toBe(back);
      gate.resolve();
      await flush(10);
      expect(r.container.querySelector('main')).toBe(main);
      expect(back.isConnected).toBe(true);
      expect(document.activeElement).toBe(back);
      expect(r.container.querySelectorAll('h1')).toHaveLength(1);
      state.meGate = null;
      mounted.pop()!.unmount();
    }
  });

  it('đúng một h1 ở trạng thái đăng ký và bảng điều khiển', async () => {
    state.me = { isAffiliate: false, referralCode: '', walletBalance: 0 };
    const a = mount();
    await flush();
    expect(a.container.querySelectorAll('h1')).toHaveLength(1);
    state.me = { isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 };
    const b = mount();
    await flush();
    expect(b.container.querySelectorAll('h1')).toHaveLength(1);
  });
});

describe('/ctv — đăng ký CTV (điều khoản hoa hồng & thuế)', () => {
  beforeEach(() => {
    state.me = { isAffiliate: false, referralCode: '', walletBalance: 0 };
  });

  it('hiện điều khoản, lợi ích hoa hồng vào Ví 1:1 (không nhắc rút ngân hàng), nút bị khoá tới khi tick đồng ý, không gọi API', async () => {
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('Điều khoản hoa hồng & thuế');
    expect(container.textContent).toContain('hết thời gian đổi/trả');
    expect(container.textContent).toContain('Hoa hồng vào Ví Tubu 1:1, dùng trả tiền hàng');
    expect(container.textContent).not.toMatch(/Rút về ngân hàng|tối thiểu/);
    const btn = byText(container, 'button', 'Đăng ký miễn phí ngay') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(container.textContent).toContain('Chọn ô đồng ý điều khoản để đăng ký');
    click(btn);
    await flush();
    expect(posts()).toEqual([]);
  });

  it('tick đồng ý rồi đăng ký: POST /affiliate/register {termsVersion} đúng một lần, rồi vào bảng điều khiển', async () => {
    const { container } = mount();
    await flush();
    click(container.querySelector('input[type="checkbox"]'));
    state.me = { isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 };
    click(byText(container, 'button', 'Đăng ký miễn phí ngay'));
    await flush();
    expect(posts()).toEqual([{ method: 'post', path: '/affiliate/register', body: { termsVersion: '2026-10' } }]);
    expect(container.textContent).toContain('Có thể chuyển vào Ví');
  });

  it('bấm đăng ký hai lần trong lúc đang gửi: chỉ một POST', async () => {
    let release!: () => void;
    state.registerGate = new Promise<void>((r) => (release = r));
    const { container } = mount();
    await flush();
    click(container.querySelector('input[type="checkbox"]'));
    const btn = byText(container, 'button', 'Đăng ký miễn phí ngay');
    click(btn);
    click(btn);
    await flush();
    expect(posts()).toHaveLength(1);
    release();
    await flush();
  });

  it('tài khoản Email chưa nối Zalo: thay form bằng nút nối Zalo rồi quay lại /ctv, vì API từ chối đăng ký', async () => {
    state.me = { isAffiliate: false, canRegister: true, registerBlockedReason: null, referralCode: '', walletBalance: 0 };
    state.profile = { id: 'ctv1', zaloId: 'email_3f9a0c1d2e', phone: '0900000999', phoneVerified: false };
    const { container } = mount();
    await flush();
    await vi.waitFor(() => expect(container.textContent).toContain('Cộng tác viên cần có tài khoản Zalo'));
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(byText(container, 'button', 'Đăng ký miễn phí ngay')).toBeFalsy();
    // Từ Zalo quay về, trang mở ở đầu: nút và lời báo phải đứng trước danh sách lợi ích.
    const text = container.textContent ?? '';
    expect(text.indexOf('Cộng tác viên cần có tài khoản Zalo')).toBeLessThan(text.indexOf('Gian hàng riêng với đường dẫn'));
    click(byText(container, 'button', 'Đăng nhập bằng Zalo'));
    await flush();
    expect(state.startZaloLink).toHaveBeenCalledWith('/ctv');
    expect(posts()).toEqual([]);
  });

  it.each([
    ['tài khoản Zalo', { id: 'ctv1', zaloId: '7812345678', phone: null, phoneVerified: false }],
    ['phiên khách (API không cho nối Zalo)', { id: 'ctv1', zaloId: 'guest_abc', phone: null, phoneVerified: false }],
    ['tài khoản Email đã xác minh số',{ id: 'ctv1', zaloId: 'email_3f9a0c1d2e', phone: '0900000999', phoneVerified: true }],
  ])('%s: vẫn có form đăng ký', async (_ten, profile) => {
    state.me = { isAffiliate: false, canRegister: true, registerBlockedReason: null, referralCode: '', walletBalance: 0 };
    state.profile = profile;
    const { container } = mount();
    await flush();
    expect(container.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(container.textContent).not.toContain('cần có tài khoản Zalo');
  });

  it('tài khoản chỉ OTP (registerBlockedReason OTP_ONLY): nói rõ lý do chỉ-SMS, không có form, không hứa CSKH', async () => {
    state.me = { isAffiliate: false, canRegister: false, registerBlockedReason: 'OTP_ONLY', referralCode: '', walletBalance: 0 };
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('chỉ đăng nhập bằng mã SMS');
    expect(container.textContent).not.toContain('CSKH');
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(container.querySelector('a[href="/tai-khoan"]')).not.toBeNull();
  });

  it('đại lý/nhân viên không đăng ký được (canRegister=false): không có form, có đường về hồ sơ', async () => {
    state.me = { isAffiliate: false, canRegister: false, referralCode: '', walletBalance: 0 };
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('Tài khoản này không đăng ký CTV được');
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(container.querySelector('a[href="/tai-khoan"]')).not.toBeNull();
  });
});

describe('/ctv — bảng điều khiển', () => {
  it('thẻ hoa hồng tháng, số đang chờ, có thể chuyển vào Ví và dòng lệnh rút cũ đúng số', async () => {
    const { container } = mount();
    await flush();
    const t = container.textContent ?? '';
    expect(t).toContain('125.000đ');
    expect(t).toContain('30.000đ');
    expect(t).toContain('80.000đ');
    expect(t).toContain('Còn 20.000đ nằm trong lệnh rút ngân hàng cũ');
  });

  it('số to là "Có thể chuyển vào Ví"; hoa hồng đang chờ là dòng phụ và số tạm tính tháng nằm riêng', async () => {
    const { container } = mount();
    await flush();
    const hero = container.querySelector('section[aria-label="Hoa hồng có thể chuyển vào Ví"]')!;
    expect(hero.textContent).toContain('Có thể chuyển vào Ví80.000đ');
    expect(hero.textContent).toContain('Đang chờ: 30.000đ');
    expect(hero.textContent).toContain('125.000đTạm tính tháng này');
    expect(hero.textContent).not.toContain('Hôm nay');
  });

  it('dòng "Số dư Ví" dẫn sang Ví Tubu', async () => {
    const { container } = mount();
    await flush();
    const row = container.querySelector('a[href="/tai-khoan/vi-tubu"]')!;
    expect(row.textContent).toContain('Số dư Ví: 50.000đ');
  });

  it('CTV mới chưa có đơn: thẻ "Việc đầu tiên" có ba việc; có đơn rồi thì ẩn', async () => {
    state.dash = { ...DASH, monthCommission: 0, pendingCommission: 0, withdrawableCommission: 0, totalConversions: 0 };
    const a = mount();
    await flush();
    const card = a.container.querySelector('section[aria-label="Việc đầu tiên"]')!;
    expect(card.textContent).toContain('1. Chia sẻ mã giới thiệu');
    expect(card.textContent).toContain('2. Mở gian hàng của bạn');
    expect(card.textContent).toContain('3. Học khoá đầu tiên');
    a.unmount();
    state.dash = DASH;
    const b = mount();
    await flush();
    expect(b.container.querySelector('section[aria-label="Việc đầu tiên"]')).toBeNull();
  });

  it('mở trang chỉ gọi dữ liệu tab Tổng quan; hoa hồng và link chỉ tải khi mở tab của chúng', async () => {
    const { container } = mount();
    await flush();
    const got = () => state.calls.filter((c) => c.method === 'get').map((c) => c.path);
    expect(got()).not.toContain('/affiliate/commissions');
    expect(got()).not.toContain('/affiliate/links');
    click(byText(container, '[role="tab"]', 'Hoa hồng'));
    await flush();
    expect(got()).toContain('/affiliate/commissions');
    expect(got()).not.toContain('/affiliate/links');
    click(byText(container, '[role="tab"]', 'Giới thiệu'));
    await flush();
    expect(got()).toContain('/affiliate/links');
  });

  it('lỗi tải dashboard: không hiện 0đ giả và có Thử lại', async () => {
    state.fail.add('/affiliate/dashboard');
    const { container } = mount();
    await flush();
    expect(container.textContent).not.toContain('Đang chờ:');
    expect(byText(container, 'button', 'Thử lại')).not.toBeNull();
  });

  it('lối tắt: Chia sẻ, Gian hàng (link /ctv/gian-hang), Lên đơn hộ, Chuyển vào Ví theo cờ của /affiliate/me', async () => {
    const { container } = mount();
    await flush();
    const group = container.querySelector('[role="group"]')!;
    expect(Array.from(group.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Chia sẻ', 'Lên đơn hộ']);
    expect(group.querySelector('a[href="/ctv/gian-hang"]')?.textContent).toContain('Gian hàng');
  });

  it('một thẻ đầu gồm số dư Ví và nút Chuyển vào Ví; lối sang đại lý là dòng cuối trang, không còn hàng tab trên', async () => {
    const { container } = mount();
    await flush();
    const hero = container.querySelector('section[aria-label="Hoa hồng có thể chuyển vào Ví"]')!;
    expect(hero.querySelector('a[href="/tai-khoan/vi-tubu"]')?.textContent).toContain('Số dư Ví: 50.000đ');
    expect(hero.querySelector('button[aria-label="Chuyển vào Ví Tubu"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="ecosystem-nav-pills"]')).toBeNull();
    const links = Array.from(container.querySelectorAll('main a'));
    expect(links[links.length - 1]!.getAttribute('href')).toBe('/dai-ly');
  });

  it('đại lý chưa có gian hàng và chưa được lên đơn hộ: chỉ còn Chia sẻ và Chuyển vào Ví', async () => {
    state.me = { isAffiliate: true, canOpenStorefront: false, canOrderForCustomer: false, referralCode: 'TUBU88', walletBalance: 0 };
    const { container } = mount();
    await flush();
    const group = container.querySelector('[role="group"]')!;
    expect(group.querySelector('a')).toBeNull();
    expect(Array.from(group.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Chia sẻ']);
    const transfer = container.querySelector('button[aria-label="Chuyển vào Ví Tubu"]')!;
    expect(transfer.closest('section')!.getAttribute('data-surface')).toBe('inverse');
  });

  it('trang Gian hàng web chưa làm xong thì không có lối tắt Gian hàng', async () => {
    state.routeReady.gianHang = false;
    const { container } = mount();
    await flush();
    expect(container.querySelector('a[href="/ctv/gian-hang"]')).toBeNull();
  });

  it('Chuyển vào Ví luôn bấm được: chưa có số chuyển được thì hộp nói vì sao và số đang chờ', async () => {
    state.dash = { ...DASH, withdrawableCommission: 0 };
    const { container } = mount();
    await flush();
    const btn = byText(container, 'section button', 'Chuyển vào Ví') as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    click(btn);
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Hoa hồng được duyệt khi đơn đã giao và hết thời gian đổi/trả, rồi tự vào Ví Tubu lúc 8:00 sáng kế tiếp. Đang chờ: 30.000đ.');
    expect(byText(dialog as HTMLElement, 'button', 'vào Ví')).toBeNull();
    click(byText(dialog as HTMLElement, 'button', 'Đã hiểu'));
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('cờ tự chuyển tắt: hộp không hứa tự vào Ví', async () => {
    state.dash = { ...DASH, withdrawableCommission: 0, autoWalletTransfer: false };
    const { container } = mount();
    await flush();
    click(byText(container, 'section button', 'Chuyển vào Ví'));
    await flush();
    const text = document.querySelector('[role="dialog"]')?.textContent ?? '';
    expect(text).toContain('Hoa hồng chuyển được vào Ví Tubu khi đơn đã giao');
    expect(text).not.toContain('tự vào');
  });

  it('bị khấu trừ thuế mà chưa khai MST: dòng dưới số to nhắc mã số thuế; có MST thì không thêm dòng', async () => {
    state.config = { affiliatePitWithhold: { pct: 0.1, threshold: 50_000 } };
    const a = mount();
    await flush();
    expect(a.container.textContent).toContain('chưa tự vào Ví được vì cần mã số thuế');
    expect(a.container.textContent).not.toContain('Tự vào Ví Tubu lúc 8:00 sáng');
    a.unmount();
    state.me = { isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0, personalTaxId: '079201001234' };
    const b = mount();
    await flush();
    expect(b.container.textContent).not.toContain('cần mã số thuế');
  });

  it('dashboard đang tải: hero là khung chờ, không hiện "0đ" hay "Đang chờ: 0đ"; về rồi mới hiện số', async () => {
    let release!: () => void;
    state.dashGate = new Promise<void>((r) => (release = r));
    const { container } = mount();
    await flush();
    expect(container.querySelector('[role="status"][aria-label="Đang tải hoa hồng"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Đang chờ:');
    release();
    await flush();
    expect(container.querySelector('[aria-label="Đang tải hoa hồng"]')).toBeNull();
    expect(container.textContent).toContain('Đang chờ: 30.000đ');
  });

  it('dashboard về trước Ví: hero giữ khung chờ, không vẽ "Có thể chuyển vào Ví 0đ" rồi đổi; Ví về mới hiện số dư', async () => {
    let release!: () => void;
    state.walletGate = new Promise<void>((r) => (release = r));
    state.dash = { ...DASH, withdrawableCommission: 0 };
    const { container } = mount();
    await flush();
    expect(container.querySelector('[role="status"][aria-label="Đang tải hoa hồng"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Có thể chuyển vào Ví 0');
    expect(container.textContent).not.toContain('Số dư Ví Tubu');
    release();
    await flush();
    expect(container.querySelector('[aria-label="Đang tải hoa hồng"]')).toBeNull();
    expect(container.textContent).toContain('Số dư Ví Tubu');
  });

  it('số to là số dư Ví: số dư chỉ hiện một lần, aria-label của hero theo nhãn đang hiện, dòng lối sang Ví không lặp số', async () => {
    state.dash = { ...DASH, withdrawableCommission: 0 };
    const { container } = mount();
    await flush();
    const hero = container.querySelector('section[aria-label="Số dư Ví Tubu"]')!;
    expect(hero).not.toBeNull();
    expect(container.querySelector('section[aria-label="Hoa hồng có thể chuyển vào Ví"]')).toBeNull();
    expect(container.textContent!.split('50.000đ').length - 1).toBe(1);
    const row = container.querySelector('a[href="/tai-khoan/vi-tubu"]')!;
    expect(row.textContent).toContain('Xem Ví Tubu');
    expect(row.textContent).not.toContain('50.000đ');
  });

  it('tự chuyển bật và không còn gì chờ chuyển: số to là số dư Ví; API cũ thiếu cờ thì giữ "Có thể chuyển vào Ví"', async () => {
    state.dash = { ...DASH, withdrawableCommission: 0 };
    const a = mount();
    await flush();
    expect(a.container.textContent).toContain('Số dư Ví Tubu');
    a.unmount();
    state.dash = { ...DASH, withdrawableCommission: 0, autoWalletTransfer: undefined };
    const b = mount();
    await flush();
    expect(b.container.textContent).not.toContain('Số dư Ví Tubu');
    expect(b.container.textContent).toContain('Có thể chuyển vào Ví');
  });

  it('bấm Chuyển vào Ví khi dashboard còn đang tải: hộp hiện khung chờ, không nói "Đang chờ: 0đ" rồi đổi', async () => {
    let release!: () => void;
    state.dashGate = new Promise<void>((r) => (release = r));
    const { container } = mount();
    await flush();
    click(byText(container, 'section button', 'Chuyển vào Ví'));
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-busy') ?? dialog?.querySelector('[aria-busy="true"]')?.getAttribute('aria-busy')).toBe('true');
    expect(dialog?.textContent).not.toContain('Đang chờ');
    release();
    await flush();
  });

  it('Chuyển vào Ví mở sheet "Chuyển hoa hồng vào Ví" với số chuyển được của dashboard, không có lựa chọn ngân hàng', async () => {
    const { container } = mount();
    await flush();
    click(byText(container, 'section button', 'Chuyển vào Ví'));
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Chuyển hoa hồng vào Ví');
    expect(dialog?.textContent).not.toMatch(/Ngân hàng|ZaloPay|tài khoản/);
    expect(dialog?.textContent).toContain('80.000đ');
  });

  it('chuyển xong: đóng sheet, báo đã chuyển, tải lại dashboard, lịch sử chuyển và bảng kê thuế', async () => {
    state.tab = 'commission';
    const { container } = mount();
    await flush();
    click(byText(container, 'section button', 'Chuyển vào Ví'));
    await flush();
    const before = (path: string) => state.calls.filter((c) => c.method === 'get' && c.path === path).length;
    const dashBefore = before('/affiliate/dashboard');
    const payoutsBefore = before('/affiliate/payouts');
    click(byText(document.body, '[role="dialog"] button', 'vào Ví'));
    await flush();
    expect(posts().find((c) => c.path === '/affiliate/payouts')?.body).toMatchObject({ amount: 80_000, method: 'WALLET_BALANCE' });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('Đã chuyển hoa hồng vào Ví Tubu.');
    expect(before('/affiliate/dashboard')).toBeGreaterThan(dashBefore);
    expect(before('/affiliate/payouts')).toBeGreaterThan(payoutsBefore);
  });

  it('sau khi chuyển vào Ví: số to không nhảy qua số dư Ví cũ, đợi Ví mới về rồi mới đổi sang số dư mới', async () => {
    const { container } = mount();
    await flush();
    click(byText(container, 'section button', 'Chuyển vào Ví'));
    await flush();
    let release!: () => void;
    state.walletGate = new Promise<void>((r) => (release = r));
    state.dash = { ...DASH, withdrawableCommission: 0 };
    click(byText(document.body, '[role="dialog"] button', 'vào Ví'));
    await flush();
    expect(container.textContent).not.toContain('Số dư Ví Tubu');
    release();
    await flush();
    expect(container.textContent).toContain('Số dư Ví Tubu');
  });

  describe('khoá nút Chuyển vào Ví trong lúc làm mới sau khi chuyển', () => {
    const transferBtn = (container: HTMLElement) => byText(container, 'section button', 'Chuyển vào Ví') as HTMLButtonElement;
    const startTransfer = async (client: QueryClient) => {
      const m = mount(client);
      await flush();
      click(transferBtn(m.container));
      await flush();
      let release!: () => void;
      state.walletGate = new Promise<void>((r) => (release = r));
      state.dash = { ...DASH, withdrawableCommission: 0 };
      click(byText(document.body, '[role="dialog"] button', 'vào Ví'));
      await flush();
      return { m, release };
    };

    it('(a) lần tải dashboard cũ trả về trong lúc làm mới chưa xong: nút vẫn khoá', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
      const { m, release } = await startTransfer(client);
      expect(transferBtn(m.container).disabled).toBe(true);
      client.setQueryData(affiliateDashboardQuery(null as never).queryKey, DASH);
      await flush();
      expect(transferBtn(m.container).disabled).toBe(true);
      release();
      await flush();
    });

    it('(b) gỡ trang rồi gắn lại trong lúc làm mới: nút vẫn khoá', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
      const { m, release } = await startTransfer(client);
      m.unmount();
      mounted = mounted.filter((x) => x !== m);
      const again = mount(client);
      await flush();
      expect(transferBtn(again.container).disabled).toBe(true);
      release();
      await flush();
    });

    it('(c) làm mới xong: nút mở', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
      const { m, release } = await startTransfer(client);
      release();
      await flush();
      expect(transferBtn(m.container).disabled).toBe(false);
    });
  });

  it('vừa chuyển vào Ví: nút Chuyển vào Ví mờ tới khi dashboard tải lại, rồi bấm lại được', async () => {
    const { container } = mount();
    await flush();
    click(byText(container, 'section button', 'Chuyển vào Ví'));
    await flush();
    let release!: () => void;
    state.walletGate = new Promise<void>((r) => (release = r));
    state.dash = { ...DASH, withdrawableCommission: 0 };
    click(byText(document.body, '[role="dialog"] button', 'vào Ví'));
    await flush();
    const btn = byText(container, 'section button', 'Chuyển vào Ví') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    release();
    await flush();
    expect((byText(container, 'section button', 'Chuyển vào Ví') as HTMLButtonElement).disabled).toBe(false);
  });

  it('Lên đơn hộ mở sheet "Lên đơn hộ khách", chưa gọi API nào khi chưa điền gì', async () => {
    const { container } = mount();
    await flush();
    const before = state.calls.length;
    click(byText(container, '[role="group"] button', 'Lên đơn hộ'));
    await flush();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Lên đơn hộ khách');
    expect(state.calls.length).toBe(before);
    expect(posts()).toEqual([]);
  });

  it('Chia sẻ mở bảng chia sẻ; nút Chia sẻ trong bảng gọi bridge với đường dẫn có mã; chép link thì báo đã chép; thất bại thì báo gửi mã thủ công', async () => {
    const { container } = mount();
    await flush();
    click(byText(container, '[role="group"] button', 'Chia sẻ'));
    await flush();
    const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog().textContent).toContain('Chia sẻ mã giới thiệu');
    state.share = vi.fn(async () => 'copied');
    click(byText(dialog(), 'button', 'Chia sẻ'));
    await flush();
    expect(state.share).toHaveBeenCalledWith(expect.objectContaining({ path: '/?ref=TUBU88', text: expect.stringContaining('TUBU88') }));
    expect(dialog().textContent).toContain('Đã sao chép');
    state.share = vi.fn(async () => 'failed');
    click(byText(dialog(), 'button', 'Chia sẻ'));
    await flush();
    expect(dialog().textContent).toContain('Chưa chia sẻ được');
  });

  it('tab Chia sẻ: thẻ chia sẻ có mã, ưu đãi khách mới và đúng ba số (lượt bấm, đơn thành công, hoa hồng chờ rút)', async () => {
    state.tab = 'share';
    state.config = { newCustomer: { welcomeVoucher: { amount: 30_000, minOrder: 199_000 } } };
    state.dash = { ...DASH, totalClicks: 1240, totalConversions: 31 };
    const { container } = mount();
    await flush();
    const card = container.querySelector('[data-testid="ctv-share-card"]')!;
    expect(card.querySelector('[data-testid="ctv-share-code"]')?.textContent).toBe('TUBU88');
    expect(card.querySelector('[data-testid="ctv-share-offer"]')?.textContent).toContain('30.000đ');
    const strip = card.querySelector('[data-testid="ctv-metric-strip"]')!;
    expect(strip.children).toHaveLength(3);
    expect(strip.querySelector('[data-testid="ctv-metric-clicks"]')?.textContent).toBe('1.240Lượt bấm');
    expect(strip.querySelector('[data-testid="ctv-metric-orders"]')?.textContent).toBe('31Đơn thành công');
    // đang chờ 30.000 + chờ chuyển 80.000
    expect(strip.querySelector('[data-testid="ctv-metric-pending"]')?.textContent).toBe('110.000đHoa hồng chờ rút');
    // Tiền trăm triệu ở điện thoại: chữ "đ" không rớt xuống dòng riêng.
    expect(strip.querySelector('[data-testid="ctv-metric-pending"]')!.firstElementChild!.className).toContain('whitespace-nowrap');
  });

  it('tab Chia sẻ: "Chia sẻ Zalo" gọi bridge với Trang chủ kèm mã, dòng ưu đãi đứng đầu; chép thay thế thì báo đã chép, thất bại thì báo chép thủ công', async () => {
    state.tab = 'share';
    state.config = { newCustomer: { welcomeVoucher: { amount: 30_000, minOrder: 199_000 } } };
    const { container } = mount();
    await flush();
    state.share = vi.fn(async () => 'shared');
    click(byText(container, 'button', 'Chia sẻ Zalo'));
    await flush();
    expect(state.share).toHaveBeenCalledTimes(1);
    const arg = (state.share as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { path: string; text: string };
    expect(arg.path).toBe('/?ref=TUBU88');
    expect(arg.text.startsWith('Tubu Tree tặng khách mới mã 30.000đ')).toBe(true);
    expect(arg.text).toContain('TUBU88');
    expect(container.textContent).not.toContain('Đã sao chép link');
    state.share = vi.fn(async () => 'copied');
    click(byText(container, 'button', 'Chia sẻ Zalo'));
    await flush();
    expect(container.textContent).toContain('Đã sao chép link');
    state.share = vi.fn(async () => 'failed');
    click(byText(container, 'button', 'Chia sẻ Zalo'));
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Không sao chép được');
  });

  it('tab Chia sẻ: "Sao chép link" chép link web kèm mã (không chép riêng mã) và báo đã chép', async () => {
    state.tab = 'share';
    const { container } = mount();
    await flush();
    click(byText(container, 'button', 'Sao chép link'));
    await flush();
    expect(state.copied).toHaveLength(1);
    expect(state.copied[0]!.replace(/^https?:\/\/[^/]+/, '')).toBe('/?ref=TUBU88');
    expect(container.textContent).toContain('Đã sao chép link');
  });

  it('tab Chia sẻ: hai cú bấm sát nhau chỉ gọi hộp chia sẻ một lần', async () => {
    state.tab = 'share';
    const { container } = mount();
    await flush();
    let release!: () => void;
    state.share = vi.fn(() => new Promise<string>((r) => (release = () => r('shared'))));
    const btn = byText(container, 'button', 'Chia sẻ Zalo');
    click(btn);
    click(btn);
    click(byText(container, 'button', 'Sao chép link'));
    await flush();
    expect(state.share).toHaveBeenCalledTimes(1);
    expect(state.copied).toEqual([]);
    release();
    await flush();
  });

  it('tab Chia sẻ: chưa có mã giới thiệu thì không có nút chia sẻ nào (link thiếu mã không tính hoa hồng)', async () => {
    state.tab = 'share';
    state.me = { isAffiliate: true, referralCode: '', walletBalance: 0 };
    const { container } = mount();
    await flush();
    expect(container.querySelector('[data-testid="ctv-share-card"]')).not.toBeNull();
    expect(Array.from(container.querySelectorAll('button')).some((b) => /Chia sẻ Zalo|Sao chép link/.test(b.textContent ?? ''))).toBe(false);
  });

  it('danh sách link: rỗng có lời mời; có link thì sao chép đúng URL kèm ref và l', async () => {
    state.tab = 'share';
    const empty = mount();
    await flush();
    expect(empty.container.textContent).toContain('Chưa có link');
    state.links = [{ id: 'l1', shortCode: 'abc123', targetType: 'HOMEPAGE', targetId: null, clicks: 3, conversions: 1, revenue: 0, createdAt: '2026-10-01T00:00:00Z' }];
    const full = mount();
    await flush();
    expect(full.container.textContent).toContain('Trang chủ');
    expect(full.container.textContent).toContain('3 lượt bấm · 1 đơn (33,3%)');
    expect(full.container.textContent).toContain('Lượt bấm');
    click(Array.from(full.container.querySelectorAll('button')).find((b) => b.textContent === 'Sao chép') ?? null);
    await flush();
    expect(state.copied[0]).toMatch(/\/\?ref=TUBU88&l=abc123$/);
  });

  it('nút QR của từng link mở bảng ảnh QR: sản phẩm vẽ thẻ sản phẩm kèm mã CTV và mã link, đích khác vẽ ảnh kiểu gian hàng', async () => {
    state.tab = 'share';
    state.links = [
      { id: 'l1', shortCode: 'prod01', targetType: 'PRODUCT', targetId: 'p1', targetSlug: 'nuoc-rua-chen', targetLabel: 'Nước rửa chén', targetAvailable: true, clicks: 12, conversions: 3, revenue: 1_250_000, createdAt: '2026-10-01T00:00:00Z' },
      { id: 'l2', shortCode: 'deal01', targetType: 'DEAL', targetId: null, clicks: 1, conversions: 0, revenue: 0, createdAt: '2026-10-01T00:00:00Z' },
    ];
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('12 lượt bấm · 3 đơn (25%) · 1.250.000đ');
    const qrs = Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-label="Ảnh QR của link"]'));
    expect(qrs).toHaveLength(2);
    expect(qrs[0]!.getAttribute('aria-haspopup')).toBe('dialog');
    click(qrs[0]!);
    await flush();
    await flush();
    const poster = () => JSON.parse(document.querySelector('[data-testid="poster"]')?.textContent ?? '{}') as Record<string, unknown>;
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Ảnh QR của link');
    expect(poster()).toMatchObject({ kind: 'product', slug: 'nuoc-rua-chen', referralCode: 'TUBU88', linkCode: 'prod01' });
    click(qrs[1]!);
    await flush();
    expect(poster()).toMatchObject({ kind: 'store', title: 'Giờ vàng', path: '/gio-vang', referralCode: 'TUBU88', linkCode: 'deal01' });
  });

  it('+ Tạo link mở bộ tạo link, chưa gửi gì; chọn Giờ vàng rồi Tạo link: POST {targetType: DEAL} đúng một lần dù bấm hai lần', async () => {
    state.tab = 'share';
    const { container } = mount();
    await flush();
    click(byText(container, 'button', '+ Tạo link'));
    await flush();
    expect(posts()).toEqual([]);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Tạo link chia sẻ');
    click(byText(dialog, '[role="tab"]', 'Giờ vàng'));
    await flush();
    const submit = byText(dialog, 'button', 'Tạo link');
    click(submit);
    click(submit);
    await flush();
    expect(posts()).toEqual([{ method: 'post', path: '/affiliate/links', body: { targetType: 'DEAL' } }]);
  });

  it('link sâu: sản phẩm, danh mục, Giờ vàng chép đúng đường dẫn web kèm ref và l; dải số ghi lượt bấm và đơn thành công chung, dòng link có số riêng', async () => {
    state.tab = 'share';
    state.links = [
      { id: 'l1', shortCode: 'prod01', targetType: 'PRODUCT', targetId: 'p1', targetSlug: 'nuoc-rua-chen', targetLabel: 'Nước rửa chén', targetAvailable: true, clicks: 7, conversions: 0, revenue: 0, createdAt: '2026-10-01T00:00:00Z' },
      { id: 'l2', shortCode: 'cate01', targetType: 'CATEGORY', targetId: 'c1', targetSlug: 'nha-bep', targetLabel: 'Nhà bếp', targetAvailable: true, clicks: 2, conversions: 0, revenue: 0, createdAt: '2026-10-01T00:00:00Z' },
      { id: 'l3', shortCode: 'deal01', targetType: 'DEAL', targetId: null, clicks: 1, conversions: 0, revenue: 0, createdAt: '2026-10-01T00:00:00Z' },
      { id: 'l4', shortCode: 'gone01', targetType: 'PRODUCT', targetId: 'p9', targetSlug: 'ngung-ban', targetLabel: 'Ngừng bán', targetAvailable: false, clicks: 0, conversions: 0, revenue: 0, createdAt: '2026-10-01T00:00:00Z' },
    ];
    const { container } = mount();
    await flush();
    const t = container.textContent ?? '';
    expect(t).toContain('Sản phẩm · Nước rửa chén');
    expect(t).toContain('Danh mục · Nhà bếp');
    expect(t).toContain('Giờ vàng');
    expect(t).toContain('0 lượt bấm · 0 đơn · Đích không còn, link mở Trang chủ');
    expect(container.querySelector('[data-testid="ctv-metric-clicks"]')?.textContent).toBe('4Lượt bấm');
    expect(container.querySelector('[data-testid="ctv-metric-orders"]')?.textContent).toBe('1Đơn thành công');
    const copies = Array.from(container.querySelectorAll('button')).filter((b) => b.textContent === 'Sao chép');
    for (const b of copies) click(b);
    await flush();
    expect(state.copied.map((u) => u.replace(/^https?:\/\/[^/]+/, ''))).toEqual([
      '/san-pham/nuoc-rua-chen?ref=TUBU88&l=prod01',
      '/danh-muc/nha-bep?ref=TUBU88&l=cate01',
      '/gio-vang?ref=TUBU88&l=deal01',
      '/?ref=TUBU88&l=gone01',
    ]);
  });

  it('lịch sử hoa hồng: số, mã đơn, trạng thái đơn và nhãn như Mini App; khoản trong lệnh rút cũ không bị ghi "Đã trả"', async () => {
    state.tab = 'commission';
    state.commissions = [
      { id: 'c1', orderId: 'o1', orderCode: 'TB1', orderTotal: 500_000, rate: '0.1', amount: 50_000, status: 'APPROVED', createdAt: '2026-10-02T03:00:00Z', orderStatus: 'DELIVERED' },
      { id: 'c2', orderId: 'o2', orderTotal: 100_000, rate: '0.1', amount: 10_000, status: 'APPROVED', createdAt: '2026-10-03T03:00:00Z', withdrawing: true },
      { id: 'c3', orderId: 'o3', orderTotal: 100_000, rate: '0.1', amount: 10_000, status: 'LOCKED', createdAt: '2026-10-03T03:00:00Z', unlockEstimateAt: '2026-10-13T20:00:00Z' },
    ];
    const { container } = mount();
    await flush();
    const t = container.textContent ?? '';
    // Ngày chốt dự kiến theo giờ VN (20:00 UTC = 03:00 hôm sau ở VN); chỉ khoản đang giữ có dòng này.
    expect(t).toContain('Dự kiến chốt từ 14/10/2026 nếu không có đổi/trả');
    expect(t.match(/Dự kiến chốt từ/g)).toHaveLength(1);
    expect(t).toContain('+50.000đ');
    expect(t).toContain('Đơn TB1 · 500.000đ');
    expect(t).toContain('Giao thành công');
    expect(t).toContain('Có thể chuyển vào Ví');
    expect(t).toContain('Lệnh rút cũ đang xử lý');
    expect(t).toContain('Đang chờ · đang giữ');
  });

  it('lịch sử hoa hồng: khoản đang giữ của đơn khách chưa thu tiền (PO A3) báo chốt sau khi đơn thanh toán xong, không hứa ngày', async () => {
    state.tab = 'commission';
    state.commissions = [
      { id: 'g1', orderId: 'og1', orderCode: 'TBG1', orderTotal: 300_000, rate: '0.1', amount: 30_000, status: 'LOCKED', createdAt: '2026-10-03T03:00:00Z', orderStatus: 'DELIVERED', unlockEstimateAt: null, awaitingPayment: true },
    ];
    const { container } = mount();
    await flush();
    const t = container.textContent ?? '';
    expect(t).toContain('Chốt sau khi đơn thanh toán xong');
    expect(t).not.toContain('Dự kiến chốt từ');
    expect(t).toContain('Đang chờ · đang giữ');
  });

  it('lịch sử hoa hồng đầy một trang: "Tải thêm" gửi con trỏ id dòng cuối và nối dòng cũ hơn; hết thì nút biến mất', async () => {
    state.tab = 'commission';
    state.commissions = [
      ...Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, orderId: `o${i}`, orderTotal: 10_000, rate: '0.1', amount: 1_000 + i, status: 'PAID', createdAt: '2026-10-02T03:00:00Z' })),
      { id: 'old1', orderId: 'oo', orderTotal: 10_000, rate: '0.1', amount: 7_777, status: 'PAID', createdAt: '2026-09-02T03:00:00Z' },
    ];
    const { container } = mount();
    await flush();
    // Trước đây chỉ vẽ 30 dòng đầu: nay vẽ đủ trang đã tải.
    expect(container.textContent).toContain('+1.049đ');
    expect(container.textContent).not.toContain('+7.777đ');
    expect(state.calls.find((c) => c.path === '/affiliate/commissions')?.query).toEqual({ take: 50 });
    click(byText(container, 'button', 'Tải thêm'));
    await flush();
    expect(container.textContent).toContain('+7.777đ');
    expect(container.textContent).toContain('+1.000đ');
    expect(state.calls.filter((c) => c.path === '/affiliate/commissions').at(-1)?.query).toEqual({ take: 50, cursor: 'c49' });
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent === 'Tải thêm')).toBe(false);
  });

  it('lịch sử chuyển vào Ví đầy một trang: "Tải thêm" nối lệnh cũ hơn bằng con trỏ id lệnh cuối', async () => {
    state.tab = 'commission';
    const mk = (id: string, amount: number) => ({ id, amount, grossAmount: amount, taxWithheld: 0, fee: 0, method: 'WALLET_BALANCE', status: 'PAID', rejectionReason: null, bankRef: null, requestedAt: '2026-10-01T03:00:00Z', reviewedAt: null, paidAt: null });
    state.payouts = [...Array.from({ length: 50 }, (_, i) => mk(`p${i}`, 100_000 + i)), mk('pold', 555_000)];
    const { container } = mount();
    await flush();
    expect(container.textContent).not.toContain('555.000đ');
    click(byText(container, 'button', 'Tải thêm'));
    await flush();
    expect(container.textContent).toContain('555.000đ');
    expect(state.calls.filter((c) => c.path === '/affiliate/payouts').at(-1)?.query).toEqual({ take: 50, cursor: 'p49' });
  });

  it('lịch sử chưa đầy một trang: không có "Tải thêm"', async () => {
    state.tab = 'commission';
    state.commissions = [{ id: 'c1', orderId: 'o1', orderTotal: 10_000, rate: '0.1', amount: 1_000, status: 'PAID', createdAt: '2026-10-02T03:00:00Z' }];
    const { container } = mount();
    await flush();
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent === 'Tải thêm')).toBe(false);
  });

  it('lịch sử hoa hồng: rỗng có lời mời, lỗi tải có Thử lại', async () => {
    state.tab = 'commission';
    const a = mount();
    await flush();
    expect(a.container.textContent).toContain('Chưa có hoa hồng');
    state.fail.add('/affiliate/commissions');
    const b = mount();
    await flush();
    expect(b.container.textContent).toContain('mất mạng');
  });

  it('lịch sử chuyển vào Ví: trạng thái, phương thức, thuế đã khấu trừ, lý do từ chối, mã giao dịch; năm có khấu trừ thì có tổng thuế', async () => {
    state.tab = 'commission';
    state.payouts = [
      { id: 'p1', amount: 90_000, grossAmount: 100_000, taxWithheld: 10_000, fee: 0, method: 'BANK', status: 'PAID', rejectionReason: null, bankRef: 'FT123', requestedAt: '2026-10-01T03:00:00Z', reviewedAt: null, paidAt: null },
      { id: 'p2', amount: 50_000, grossAmount: 50_000, taxWithheld: 0, fee: 0, method: 'WALLET_BALANCE', status: 'REJECTED', rejectionReason: 'Sai tài khoản', bankRef: null, requestedAt: '2026-10-02T03:00:00Z', reviewedAt: null, paidAt: null },
    ];
    state.tax = { year: 2026, fullName: null, taxId: null, items: [], totals: { grossAmount: 100_000, taxWithheld: 10_000, netAmount: 90_000 } };
    const { container } = mount();
    await flush();
    const t = container.textContent ?? '';
    expect(t).toContain('Đã chuyển');
    expect(t).toContain('Về ngân hàng');
    expect(t).toContain('đã khấu trừ thuế TNCN 10.000đ');
    expect(t).toContain('Mã giao dịch: FT123');
    expect(t).toContain('Bị từ chối');
    expect(t).toContain('Về Ví Tubu');
    expect(t).toContain('Lý do: Sai tài khoản');
    expect(t).toContain('Năm 2026: thu nhập hoa hồng 100.000đ');
  });

  it('lệnh được hoàn thuế giữ dư (Q2b): hiện số đã hoàn vào Ví như Mini App', async () => {
    state.tab = 'commission';
    state.payouts = [
      { id: 'p1', amount: 750_000, grossAmount: 1_000_000, taxWithheld: 0, taxRefunded: 250_000, fee: 0, method: 'BANK', status: 'PAID', rejectionReason: null, bankRef: null, requestedAt: '2026-10-01T03:00:00Z', reviewedAt: null, paidAt: null },
    ];
    const { container } = mount();
    await flush();
    const t = container.textContent ?? '';
    expect(t).toContain('Hoa hồng 1.000.000đ');
    expect(t).toContain('đã hoàn 250.000đ thuế giữ dư vào Ví');
    expect(t).not.toContain('đã khấu trừ thuế TNCN 0');
  });

  it('lịch sử chuyển rỗng: "Chưa có lần chuyển nào."', async () => {
    state.tab = 'commission';
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('Chưa có lần chuyển nào.');
  });

  it('không có khoá học nào thì ẩn lối vào Học viện (B-37)', async () => {
    state.courses = [];
    const { container } = mount();
    await flush();
    expect(container.querySelector('a[href="/hoc-vien"]')).toBeNull();
  });

  it('lối sang /hoc-vien chỉ hiện khi route web đã sẵn sàng', async () => {
    const { container } = mount();
    await flush();
    const academy = container.querySelector('a[href="/hoc-vien"]')!;
    expect(academy).not.toBeNull();
    // Chữ như Mini App (vi.academy.entry / entryHint), nút phụ nền nhạt không viền ở điện thoại.
    expect(academy.textContent).toBe('Học viện CTV');
    expect(academy.nextElementSibling!.textContent).toBe('Khoá học đào tạo dành cho CTV');
    expect(academy.className).toContain('max-md:bg-[var(--color-action-secondary-bg)]');
  });
});

const TIERS = {
  revenue: 3_000_000,
  tier: DASH.tier,
  allTiers: [
    { name: 'Hạt Giống', emoji: '🌱', min: 0, milestoneRewardPoints: null },
    { name: 'Nảy Mầm', emoji: '🌿', min: 1_000_000, milestoneRewardPoints: 600 },
  ],
};
const MILESTONES = {
  monthKey: '2026-10',
  currentRevenue: 4_000_000,
  pendingRevenue: 0,
  holdDays: 20,
  milestones: [
    { id: 'A', title: 'Mốc A', threshold: 3_000_000, rewardPoints: 100, description: '', achieved: true, claimed: false, canClaim: true, progressPct: 100 },
  ],
  previousMonth: null,
};

describe('/ctv — bậc, thưởng mốc, phân tích', () => {
  it('bậc CTV hiện từ dashboard; bảng 5 bậc lấy từ /affiliate/tiers', async () => {
    state.dash = { ...DASH, monthRevenue: 3_000_000, tier: { name: 'Nảy Mầm', emoji: '🌿', nextName: 'Đơm Hoa', nextThreshold: 10_000_000, toNext: 7_000_000 } };
    state.tiers = TIERS;
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('CTV Nảy Mầm');
    click(container.querySelector('button[aria-expanded]'));
    expect(container.textContent).toContain('Thưởng mốc +600 điểm');
  });

  it('thưởng mốc: có mốc nhận được thì nút Nhận thưởng gọi POST claim kèm tháng', async () => {
    state.milestones = MILESTONES;
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('Thưởng mốc doanh số tháng');
    click(byText(container, 'button', 'Nhận thưởng'));
    await flush();
    expect(posts().find((c) => c.path === '/affiliate/milestones/A/claim')?.body).toEqual({ month: '2026-10' });
  });

  it('thưởng mốc lỗi tải: có Thử lại, không làm hỏng phần còn lại của trang', async () => {
    state.fail.add('/affiliate/milestones');
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('mất mạng');
    expect(container.textContent).toContain('Có thể chuyển vào Ví');
  });

  it('theo gian hàng: dòng có tên, số đơn, doanh số và hoa hồng; rỗng có lời mời; lỗi có Thử lại', async () => {
    state.tab = 'commission';
    const empty = mount();
    await flush();
    expect(empty.container.textContent).toContain('Chưa có đơn từ gian hàng nào');
    state.storefronts = [{ slug: 'vuon-xanh', title: 'Vườn Xanh', orders: 3, revenue: 900_000, commission: 90_000 }];
    const full = mount();
    await flush();
    expect(full.container.textContent).toContain('Vườn Xanh');
    expect(full.container.textContent).toContain('3 đơn · DS 900.000đ');
    expect(full.container.textContent).toContain('+90.000đ');
    state.fail.add('/affiliate/analytics/storefronts');
    const failed = mount();
    await flush();
    expect(byText(failed.container, 'button', 'Thử lại')).not.toBeNull();
  });

  it('theo sản phẩm: tối đa 10 dòng, rỗng có lời mời', async () => {
    state.tab = 'commission';
    const empty = mount();
    await flush();
    expect(empty.container.textContent).toContain('Chưa có hoa hồng theo sản phẩm');
    state.products = Array.from({ length: 12 }, (_, i) => ({ productName: `SP ${i + 1}`, commission: 1_000 * (i + 1), orders: i + 1 }));
    const { container } = mount();
    await flush();
    const section = container.querySelector('section[aria-label="Theo sản phẩm"]')!;
    expect(section.querySelectorAll('li')).toHaveLength(10);
    expect(section.textContent).toContain('SP 1');
    expect(section.textContent).not.toContain('SP 12');
  });
});

describe('/ctv — kiểu Mini App ở điện thoại (trạng thái rỗng, mã giới thiệu, điều khoản)', () => {
  it('đang khôi phục phiên: khung chờ có đủ thẻ hoa hồng, 3 lối tắt, 2 ô số liệu', async () => {
    state.phase = 'loading';
    const { container } = mount();
    await flush();
    expect(container.querySelectorAll('[data-testid="ctv-skeleton"] [data-skeleton]')).toHaveLength(6);
    state.phase = 'authenticated';
  });

  it('điều khoản đăng ký không có chấm đầu dòng, thụt lề 18px như Mini App', async () => {
    state.me = { isAffiliate: false, referralCode: '', walletBalance: 0 };
    const { container } = mount();
    await flush();
    const list = container.querySelector('section[aria-label="Điều khoản hoa hồng & thuế"] ul')!;
    expect(list.className).not.toContain('list-disc');
    expect(list.className).toContain('pl-[18px]');
  });

  it('thẻ hoa hồng cỡ chữ Mini App: số to 32px, dòng phụ 13px, nhãn và số liệu nhỏ đúng cỡ; tiêu đề thẻ 16px', async () => {
    state.me = { isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 };
    state.tab = 'share';
    const { container } = mount();
    await flush();
    const hero = container.querySelector('section[aria-label="Hoa hồng có thể chuyển vào Ví"]')!;
    const divs = Array.from(hero.querySelectorAll('div'));
    const of = (text: string) => divs.find((d) => d.textContent === text)!;
    expect(of('80.000đ').className).toContain('max-md:text-[length:var(--type-display-lg-size)]');
    expect(of('80.000đ').className).toContain('max-md:leading-10');
    expect(divs.find((d) => d.textContent?.startsWith('Đang chờ:'))!.className).toContain('max-md:text-[length:var(--type-caption-size)]');
    expect(of('Tạm tính tháng này').className).toContain('max-md:text-[length:var(--type-caption-size)]');
    expect(of('125.000đ').className).toContain('max-md:text-[length:var(--type-body-md-size)]');
    expect(hero.parentElement!.className).toContain('max-md:space-y-3');
    const title = container.querySelector('section[aria-label="Mã giới thiệu của bạn"] h2')!;
    expect(title.className).toContain('text-[length:var(--type-title-sm-size)]');
    expect(title.className).not.toContain('text-lg');
  });

  it('mã giới thiệu: chữ Inter đậm 20px cách chữ 1px, màu thương hiệu như Mini App', async () => {
    state.me = { isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 };
    state.tab = 'share';
    const { container } = mount();
    await flush();
    const code = container.querySelector('[data-testid="ctv-share-code"]')!;
    expect(code.className).toContain('max-md:font-ui');
    expect(code.className).toContain('max-md:font-bold');
    expect(code.className).toContain('max-md:tracking-[1px]');
    expect(code.className).toContain('max-md:text-[length:var(--type-price-lg-size)]');
  });

  it('trạng thái rỗng có hình minh hoạ như Mini App: link (lá), hoa hồng (mầm), theo sản phẩm (giỏ)', async () => {
    state.me = { isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 };
    state.tab = 'share';
    const a = mount();
    await flush();
    const linkEmpty = Array.from(a.container.querySelectorAll('section')).find((s) => s.getAttribute('aria-label') === 'Link chia sẻ')!;
    expect(linkEmpty.textContent).toContain('Chưa có link');
    expect(linkEmpty.querySelector('svg[aria-hidden]')).not.toBeNull();
    a.unmount();
    state.tab = 'commission';
    const b = mount();
    await flush();
    const commissionEmpty = Array.from(b.container.querySelectorAll('section')).find((s) => s.getAttribute('aria-label') === 'Lịch sử hoa hồng')!;
    expect(commissionEmpty.textContent).toContain('Chưa có hoa hồng');
    expect(commissionEmpty.querySelector('svg[aria-hidden]')).not.toBeNull();
  });
});

// Khoá chống gửi hai lần của Đăng ký CTV và + Tạo link: hai cú chạm trong CÙNG một act, nút đang gửi không `disabled` thật,
// khoá giữ tới khi dữ liệu mới về, lời báo có hai vùng luôn hiện diện (alert cho lỗi, status cho thành công).
const twice = (el: Element | null) =>
  act(() => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const alertRegion = (c: HTMLElement) => c.querySelector<HTMLElement>('main > .mt-4 > [role="alert"]');
const formAlert = (c: HTMLElement) => c.querySelector<HTMLElement>('main [role="alert"]');
const formStatus = (c: HTMLElement) => c.querySelector<HTMLElement>('main [role="status"]');
const statusRegion = (c: HTMLElement) => c.querySelector<HTMLElement>('main > .mt-4 > [role="status"]');

describe('/ctv — khuôn máy tính: cùng trục với tiêu đề', () => {
  const cls = (el: Element | null) => (el?.className ?? '').split(/\s+/);
  const open = async () => {
    const { container } = mount();
    await flush();
    const hero = container.querySelector('section[aria-label="Hoa hồng có thể chuyển vào Ví"]')!;
    const tabs = container.querySelector('[role="tablist"][aria-label="Mục của trang cộng tác viên"]')!;
    return { container, hero, tabs };
  };

  it('không lớp bọc nào giữa khung trang và thẻ hoa hồng canh giữa (mx-auto) hay giữ trần 2xl ở mọi khổ: mép trái dashboard là mép trái khung như tiêu đề', async () => {
    const { container, hero } = await open();
    const main = container.querySelector('main')!;
    expect(cls(main)).toEqual(expect.arrayContaining(['max-w-frame', 'mx-auto']));
    for (let el = hero.parentElement; el && el !== main; el = el.parentElement) {
      expect(cls(el)).not.toContain('mx-auto');
      // Chỉ `md:max-w-2xl` (khổ tablet) và `lg:max-w-none`; không có trần 2xl ở mọi khổ.
      expect(cls(el)).not.toContain('max-w-2xl');
    }
  });

  it('từ lg hai cột: lưới 24rem + phần còn lại, cột trái là thẻ hoa hồng và lối tắt, cột phải là các mục; md giữ cột đọc 2xl bám mép trái', async () => {
    const { hero, tabs } = await open();
    const left = hero.parentElement!;
    const right = tabs.parentElement!;
    const grid = left.parentElement!;
    expect(right.parentElement).toBe(grid);
    expect(cls(grid)).toEqual(expect.arrayContaining(['lg:grid', 'lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]', 'lg:max-w-none', 'md:max-w-2xl', 'lg:space-y-0']));
    expect(cls(left)).toContain('lg:col-start-1');
    expect(cls(right)).toContain('lg:col-start-2');
    expect(left.querySelector('[role="group"][aria-label="Lối tắt của CTV"]')).not.toBeNull();
    expect(right.querySelector('[role="group"][aria-label="Lối tắt của CTV"]')).toBeNull();
  });

  it('thứ tự DOM (thẻ hoa hồng kèm dòng Ví → lối tắt → tab) nên thứ tự Tab khớp thứ tự nhìn; dưới lg vẫn một cột với số đo như Mini App', async () => {
    const { container, hero, tabs } = await open();
    const shortcuts = container.querySelector('[role="group"][aria-label="Lối tắt của CTV"]')!;
    const wallet = container.querySelector('a[href="/tai-khoan/vi-tubu"]')!;
    const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(hero, shortcuts)).toBe(true);
    expect(hero.contains(wallet)).toBe(true);
    expect(follows(shortcuts, tabs)).toBe(true);
    expect(cls(hero.parentElement)).toEqual(expect.arrayContaining(['max-md:space-y-3', 'max-md:[&>:first-child]:mb-4']));
    expect(cls(tabs.parentElement)).toEqual(expect.arrayContaining(['space-y-3', 'md:space-y-4']));
    expect(cls(hero.parentElement!.parentElement)).toEqual(expect.arrayContaining(['space-y-3', 'md:space-y-4']));
  });

  it('số to của thẻ hoa hồng dùng font-semibold: Fraunces không có bản đậm thật nên font-bold bị làm đậm giả', async () => {
    const { hero } = await open();
    const amount = Array.from(hero.querySelectorAll('div')).find((d) => d.textContent === '80.000đ')!;
    expect(cls(amount)).toEqual(expect.arrayContaining(['font-display', 'font-semibold']));
    expect(cls(amount)).not.toContain('font-bold');
  });
});

describe('/ctv — khoá Đăng ký CTV (cùng một act)', () => {
  let scrollSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    state.me = { isAffiliate: false, referralCode: '', walletBalance: 0 };
    scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });
  afterEach(() => scrollSpy.mockRestore());

  it('chạm đúp trong cùng một act chỉ một POST; nút đang gửi không disabled, aria-busy + aria-disabled, focus không rời nút', async () => {
    const gate = deferred();
    state.registerGate = gate.promise;
    const { container } = mount();
    await flush();
    click(container.querySelector('input[type="checkbox"]'));
    const btn = byText(container, 'button', 'Đăng ký miễn phí ngay') as HTMLButtonElement;
    btn.focus();
    await twice(btn);
    await flush();
    expect(posts()).toHaveLength(1);
    expect(byText(container, 'button', 'Đang đăng ký…')).toBe(btn);
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(btn);
    gate.resolve();
    await flush();
  });

  it('thành công: khoá giữ tới khi hồ sơ CTV mới về; bấm thêm lúc đó không gửi đăng ký lần hai', async () => {
    const { container } = mount();
    await flush();
    click(container.querySelector('input[type="checkbox"]'));
    const btn = byText(container, 'button', 'Đăng ký miễn phí ngay') as HTMLButtonElement;
    const meGate = deferred();
    state.meGate = meGate.promise;
    click(btn);
    await flush();
    expect(posts()).toHaveLength(1);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    click(btn);
    await flush();
    expect(posts()).toHaveLength(1);
    expect(formStatus(container)?.textContent).toContain('Chào mừng CTV Tubu Tree!');
    expect(formAlert(container)?.textContent).toBe('');
    state.me = { isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 };
    meGate.resolve();
    await flush();
    expect(container.textContent).toContain('Có thể chuyển vào Ví');
    expect(posts()).toHaveLength(1);
  });

  it('lỗi: báo trong vùng role=alert (vùng status rỗng), nhả khoá và gỡ aria-busy để thử lại', async () => {
    const gate = deferred();
    state.registerGate = gate.promise;
    const { container } = mount();
    await flush();
    expect(formAlert(container)).not.toBeNull();
    expect(formStatus(container)).not.toBeNull();
    expect(formAlert(container)?.textContent).toBe('');
    click(container.querySelector('input[type="checkbox"]'));
    const btn = byText(container, 'button', 'Đăng ký miễn phí ngay') as HTMLButtonElement;
    state.postFail.add('/affiliate/register');
    click(btn);
    await flush();
    gate.resolve();
    await flush();
    expect(formAlert(container)?.textContent).not.toBe('');
    expect(formStatus(container)?.textContent).toBe('');
    expect(btn.hasAttribute('aria-busy')).toBe(false);
    expect(btn.hasAttribute('aria-disabled')).toBe(false);
    state.postFail.clear();
    state.registerGate = null;
    state.me = { isAffiliate: true, referralCode: 'TUBU88', walletBalance: 0 };
    click(btn);
    await flush();
    expect(posts()).toHaveLength(2);
  });
});

describe('/ctv — khoá + Tạo link (cùng một act)', () => {
  // "+ Tạo link" mở bộ tạo link (sheet); khoá chống gửi đúp nằm ở nút "Tạo link" trong sheet. Tạo xong sheet đóng ngay, khoá giữ tới khi danh sách mới về.
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const sheetAlert = () => dialog()?.querySelector('[role="alert"]')?.textContent ?? '';
  const openBuilder = async (container: HTMLElement, target = 'Trang chủ') => {
    click(byText(container, 'button', '+ Tạo link'));
    await flush();
    click(byText(dialog()!, '[role="tab"]', target));
    await flush();
    // Đang bận thì nút đổi chữ thành "Đang tạo…".
    return byText(dialog()!, 'button', /^(Tạo link|Đang tạo…)$/) as HTMLButtonElement;
  };

  it('chạm đúp trong cùng một act chỉ một POST; sheet đóng, khoá giữ tới khi danh sách link mới về rồi nhả', async () => {
    state.tab = 'share';
    const { container } = mount();
    await flush();
    let btn = await openBuilder(container);
    const linksGate = deferred();
    state.linksGate = linksGate.promise;
    await twice(btn);
    await flush();
    expect(posts()).toHaveLength(1);
    expect(dialog()).toBeNull();
    expect(statusRegion(container)?.textContent).toContain('Đã tạo link');
    // POST đã xong nhưng danh sách link chưa về: mở lại và bấm lúc này sẽ tạo thêm một link nữa trên số liệu cũ.
    btn = await openBuilder(container);
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    click(btn);
    await flush();
    expect(posts()).toHaveLength(1);
    state.links = [{ id: 'l1', shortCode: 'abc123', targetType: 'HOMEPAGE', targetId: null, clicks: 0, conversions: 0, revenue: 0, createdAt: '2026-10-01T00:00:00Z' }];
    linksGate.resolve();
    await flush();
    expect(btn.hasAttribute('aria-busy')).toBe(false);
    expect(container.textContent).toContain('0 lượt bấm');
    click(btn);
    await flush();
    expect(posts()).toHaveLength(2);
  });

  it('danh sách link không bao giờ về: còn khoá ở 3 giây (chạm thêm không gửi lệnh), nhả sau 4 giây', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      state.tab = 'share';
      const { container } = mount();
      await flush();
      let btn = await openBuilder(container);
      state.linksGate = new Promise(() => undefined);
      click(btn);
      await flush();
      expect(posts()).toHaveLength(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      btn = await openBuilder(container);
      expect(btn.getAttribute('aria-busy')).toBe('true');
      click(btn);
      await flush();
      expect(posts()).toHaveLength(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500);
      });
      await flush(2);
      expect(btn.hasAttribute('aria-busy')).toBe(false);
      click(btn);
      await flush();
      expect(posts()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([400, 404, 409, 422])('HTTP %i (máy chủ từ chối đích/trạng thái): báo lỗi trong sheet, tải lại danh sách link rồi mới nhả khoá (chạm lại không gửi lệnh)', async (status) => {
    state.tab = 'share';
    const { container } = mount();
    await flush();
    const btn = await openBuilder(container);
    const gate = deferred();
    state.linksGate = gate.promise;
    state.postStatus.set('/affiliate/links', status);
    const before = linkGets();
    click(btn);
    await flush();
    expect(dialog()).not.toBeNull();
    expect(sheetAlert()).toContain('Lời từ chối của máy chủ');
    expect(linkGets() - before).toBe(1);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    click(btn);
    await flush();
    expect(posts()).toHaveLength(1);
    gate.resolve();
    await flush();
    expect(btn.hasAttribute('aria-busy')).toBe(false);
    state.postStatus.clear();
    click(btn);
    await flush();
    expect(posts()).toHaveLength(2);
  });

  it('bị từ chối 409 mà danh sách link không bao giờ về: còn khoá ở 3 giây (chạm thêm không gửi lệnh), nhả sau 4 giây', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      state.tab = 'share';
      const { container } = mount();
      await flush();
      const btn = await openBuilder(container);
      state.linksGate = new Promise(() => undefined);
      state.postStatus.set('/affiliate/links', 409);
      click(btn);
      await flush();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      expect(btn.getAttribute('aria-busy')).toBe('true');
      click(btn);
      await flush();
      expect(posts()).toHaveLength(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500);
      });
      await flush(2);
      expect(btn.hasAttribute('aria-busy')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([401, 403, 500, 503])('HTTP %i (lỗi tạm): báo lỗi trong sheet, không tải lại danh sách link, nhả khoá ngay', async (status) => {
    state.tab = 'share';
    const { container } = mount();
    await flush();
    const btn = await openBuilder(container);
    state.linksGate = new Promise(() => undefined);
    state.postStatus.set('/affiliate/links', status);
    const before = linkGets();
    click(btn);
    await flush();
    expect(sheetAlert()).not.toBe('');
    expect(linkGets() - before).toBe(0);
    expect(btn.hasAttribute('aria-busy')).toBe(false);
  });

  it('mất mạng: báo trong sheet (vùng status đầu trang rỗng), nhả khoá; thử lại thành công thì sheet đóng, lời báo thành công ở đầu trang', async () => {
    state.tab = 'share';
    state.postFail.add('/affiliate/links');
    const { container } = mount();
    await flush();
    const btn = await openBuilder(container);
    click(btn);
    await flush();
    expect(sheetAlert()).not.toBe('');
    expect(statusRegion(container)?.textContent).toBe('');
    expect(btn.hasAttribute('aria-busy')).toBe(false);
    state.postFail.clear();
    click(btn);
    await flush();
    expect(posts()).toHaveLength(2);
    expect(dialog()).toBeNull();
    expect(statusRegion(container)?.textContent).toContain('Đã tạo link');
    expect(alertRegion(container)?.textContent).toBe('');
  });

  it('Sản phẩm: phải chọn một sản phẩm có hoa hồng mới tạo được; gửi đúng id; sản phẩm 0% không hiện', async () => {
    state.tab = 'share';
    state.picker = [
      { id: 'p1', name: 'Nước rửa chén', slug: 'nuoc-rua-chen', thumbnail: null, brand: 'Fuwa', basePrice: 59_000, salePrice: null, ratingAvg: 0, reviewCount: 0, maxAffiliateRate: 10 },
      { id: 'p0', name: 'Không hoa hồng', slug: 'khong', thumbnail: null, brand: '', basePrice: 10_000, salePrice: null, ratingAvg: 0, reviewCount: 0, maxAffiliateRate: 0 },
    ];
    const { container } = mount();
    await flush();
    const btn = await openBuilder(container, 'Sản phẩm');
    expect(btn.disabled).toBe(true);
    expect(dialog()!.textContent).not.toContain('Không hoa hồng');
    click(byText(dialog()!, '[role="radio"]', 'Nước rửa chén'));
    await flush();
    expect(btn.disabled).toBe(false);
    click(btn);
    await flush();
    expect(posts()).toEqual([{ method: 'post', path: '/affiliate/links', body: { targetType: 'PRODUCT', targetId: 'p1' } }]);
  });
});

describe('/ctv: "Thử lại" trả refetch nên nút báo bận tới khi tải lại xong (W79B, Mini ↔ web)', () => {
  // Chưa có dữ liệu thì `refetch()` lần hai dùng chung lời hứa của lần một, nên đếm lời gọi API không bắt được thiếu khoá: kiểm aria-busy.
  const CASES: [string, string | undefined, string][] = [
    ['hồ sơ CTV (cả trang)', undefined, '/affiliate/me'],
    ['tổng quan', undefined, '/affiliate/dashboard'],
    ['thưởng mốc', 'overview', '/affiliate/milestones'],
    ['link chia sẻ', 'share', '/affiliate/links'],
    ['lịch sử hoa hồng', 'commission', '/affiliate/commissions'],
    ['lịch sử chuyển vào Ví', 'commission', '/affiliate/payouts'],
    ['theo gian hàng', 'commission', '/affiliate/analytics/storefronts'],
    ['theo sản phẩm', 'commission', '/affiliate/analytics/products'],
  ];

  it.each(CASES)('%s: bấm Thử lại khi lần tải lại còn chạy thì nút aria-busy + aria-disabled, xong thì hết bận', async (_name, tab, path) => {
    state.tab = tab;
    state.fail.add(path);
    const { container } = mount();
    await flush();
    const retry = byText(container, 'button', 'Thử lại') as HTMLButtonElement;
    expect(retry).not.toBeNull();
    let release!: () => void;
    state.failGate = new Promise<void>((r) => (release = r));
    click(retry);
    await flush(1);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    state.fail.clear();
    await act(async () => release());
    await flush();
    expect(byText(container, 'button', 'Thử lại')).toBeNull();
  });

  // Nút "Thử lại" của khối này là Button (khoá bằng ref, không có aria-busy): dựng trạng thái ĐÃ có dữ liệu cũ rồi cho lần làm mới lỗi,
  // vì lúc đó `refetch()` lần hai huỷ lần một và gửi lại, nên chạm đúp không khoá sẽ gửi hai lần tải lại.
  it('sản phẩm hoa hồng nổi bật: chạm đúp "Thử lại" (đã có dữ liệu cũ) chỉ tải lại một lần', async () => {
    state.tab = 'share';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    mount(client);
    await flush();
    const loads = () => state.calls.filter((c) => c.path === '/storefront/me/products').length;
    state.fail.add('/storefront/me/products');
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['affiliate-featured-products'] });
    });
    await flush();
    const retry = byText(document.body, 'button', 'Thử lại') as HTMLButtonElement;
    expect(retry).not.toBeNull();
    const before = loads();
    let release!: () => void;
    state.failGate = new Promise<void>((r) => (release = r));
    await act(async () => {
      retry.click();
      retry.click();
    });
    expect(loads() - before).toBe(1);
    state.fail.clear();
    await act(async () => release());
    await flush();
    expect(byText(document.body, 'button', 'Thử lại')).toBeNull();
  });
});

describe('/ctv: câu giải thích tiền nói một lần', () => {
  const hero = (c: HTMLElement) => c.querySelector('section[aria-label="Hoa hồng có thể chuyển vào Ví"]')!.textContent ?? '';

  it('tab Tổng quan có giải thích; tab khác chỉ còn số đang chờ', async () => {
    const { container } = mount();
    await flush();
    expect(hero(container)).toContain('đơn chưa giao');
    expect(hero(container).match(/8:00/g)).toHaveLength(1);
    click(byText(container, '[role="tab"]', 'Hoa hồng'));
    await flush();
    expect(hero(container)).toContain('Đang chờ: 30.000đ');
    expect(hero(container)).not.toContain('đơn chưa giao');
    expect(hero(container)).not.toContain('8:00');
  });

  it('thiếu mã số thuế là lý do tiền kẹt: tab nào cũng thấy (thông báo hoa hồng mở thẳng tab Hoa hồng)', async () => {
    state.tab = 'commission';
    state.dash = { ...DASH, withdrawableCommission: 3_000_000, withdrawTaxPreview: 300_000 };
    const { container } = mount();
    await flush();
    expect(hero(container)).toContain('cần mã số thuế');
  });

  it('tiêu đề thẻ cùng kiểu chữ với các màn đối tác khác (blockTitle)', async () => {
    state.tab = 'commission';
    const { container } = mount();
    await flush();
    const h2 = byText(container, 'h2', 'Lịch sử hoa hồng')!;
    expect(h2.className).toContain('font-ui');
    expect(h2.className).toContain('text-[length:var(--type-title-sm-size)]');
  });
});
