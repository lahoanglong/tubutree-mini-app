// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { headingProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { ME_SUMMARY_KEY } from '@tubutree/app-core/api/me-summary';

// Chép ý profile-hub.spec.tsx, profile-brand-owner.spec.tsx và profile.spec.ts (Mini App): thẻ danh tính, hai số dư, một thẻ danh sách
// (dòng mở tại chỗ cho Mời bạn / Hỗ trợ / Dành cho đối tác), mục theo vai trò/cờ, đại lý và chủ nhãn đổi theo dữ liệu, mã giới thiệu có
// nút chép. Mục trỏ route pending bị ẩn. Phần mở của dòng accordion luôn có trong DOM nhưng ẩn bằng `hidden`: ca nào bấm vào bên trong
// phải mở dòng trước, như khách thật.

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
  meWallet: 50000,
  search: '',
  // Nguồn dữ liệu cho /me/summary (số đơn, tin chưa đọc, gói định kỳ); mỗi ca đổi nguồn của mình.
  summarySource: {
    orderCounts: (): unknown => ({ pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0 }),
    unread: (): number => 2,
    subscriptions: (): unknown => [],
  },
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mocks.search) }));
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
  getMe: async () => ({ fullName: mocks.meName, phone: '0912345678', pointsBalance: 1800, pointsConvertedBalance: 0, walletBalance: mocks.meWallet }),
  fetchOrdersPage: async () => ({ data: [], meta: { page: 1, limit: 20, total: 0 } }),
}));

import AccountPage from './page';
import { ApiError } from '@/lib/client-api';

const defaults = (): Record<string, () => unknown> => ({
  '/me/loyalty': () => ({ tier: { name: 'Hạt Giống' }, pointsBalance: 1800, pointsConvertedBalance: 0 }),
  '/me/coupons': () => [{ id: 'c1' }, { id: 'c2' }],
  '/config/public': () => ({ aiAdvisorEnabled: false, loyalty: { marketplaceClaimEnabled: false } }),
  '/brand/owner/me': () => {
    throw new ApiError('Không tìm thấy', 404);
  },
  '/dealer/me': () => ({ status: 'NONE', isDealer: false }),
  '/auth/me': () => ({ id: 'u1' }),
  '/me/summary': () => {
    const counts = mocks.summarySource.orderCounts() as Record<string, number>;
    return {
      orders: { ...counts, active: (counts.pending_payment ?? 0) + (counts.processing ?? 0) + (counts.shipping ?? 0) },
      unreadNotifications: mocks.summarySource.unread(),
      activeSubscriptions: (mocks.summarySource.subscriptions() as { status: string }[]).filter((x) => x.status === 'ACTIVE' || x.status === 'PAUSED').length,
    };
  },
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<AccountPage />);
  mounted.push(r);
  await flush(8);
  return r.container;
};
/** Dòng "Chat với Tubu Tree" trong menu (đầu trang có thêm biểu tượng chat cùng đích). */
const chatRow = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLAnchorElement>('a[href="/ho-tro/chat"]')).find((a) => (a.textContent ?? '').includes('Chat với'));
const link = (c: HTMLElement, href: string) => c.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
const headings2 = (c: HTMLElement) => Array.from(c.querySelectorAll('h2')).map((h) => h.textContent);
/** Nút của dòng mở tại chỗ theo chữ đầu của tên (tên đọc có thể thêm ", có tin mới" nên so theo textContent). */
const accordion = (c: HTMLElement, name: string) =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')).find((b) => (b.textContent ?? '').trim().startsWith(name)) ?? null;
const openRow = (c: HTMLElement, name: string) => {
  const b = accordion(c, name);
  if (!b) throw new Error(`không có dòng mở tại chỗ "${name}"`);
  if (b.getAttribute('aria-expanded') !== 'true') click(b);
  return b;
};
const openInvite = (c: HTMLElement) => openRow(c, 'Mời bạn nhận quà');
/** Phần mở của một dòng accordion (id lấy từ aria-controls). */
const panelOf = (c: HTMLElement, button: HTMLElement) => c.querySelector<HTMLElement>(`#${button.getAttribute('aria-controls')}`)!;
/** Thẻ danh sách duy nhất của trang: ul chứa dòng Ưu đãi & quà (dòng đầu, luôn có). */
const menuList = (c: HTMLElement) => link(c, '/uu-dai')!.closest('ul')!;
const menuRows = (c: HTMLElement) => Array.from(menuList(c).children).filter((el): el is HTMLLIElement => el.tagName === 'LI');
/** Nhãn của dòng: phần tử bấm được ở đầu li (liên kết hoặc nút) bắt đầu bằng nhãn nào trong danh sách. */
const rowLabel = (li: HTMLElement, labels: string[]) => {
  const head = Array.from(li.children).find((el) => el.tagName === 'A' || el.tagName === 'BUTTON')!;
  return labels.find((l) => (head.textContent ?? '').trim().startsWith(l)) ?? head.textContent;
};
const ALL_ROWS = ['Thông báo', 'Ưu đãi & quà', 'Mời bạn nhận quà', 'Sổ địa chỉ', 'Sản phẩm yêu thích', 'Đổi rác lấy quà', 'Yêu cầu của tôi', 'Hỗ trợ', 'Cài đặt', 'Dành cho đối tác'];
/** Cấu hình công khai của khách thường có đủ ba cờ bật: chat, trợ lý AI, đổi rác. */
const fullConfig = () => ({ chat: { enabled: true, hours: { start: '08:00', end: '21:00' } }, aiAdvisorEnabled: true, waste: { enabled: true } });

beforeEach(() => {
  mocks.auth.user = { id: 'u1', fullName: 'Nguyễn An', avatarUrl: null, role: 'CUSTOMER', referralCode: 'AN1', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0 };
  mocks.auth.logout.mockReset();
  mocks.routes = defaults();
  mocks.calls = [];
  mocks.notReady = new Set();
  mocks.meName = 'Nguyễn An';
  mocks.meWallet = 50000;
  mocks.search = '';
  mocks.summarySource.orderCounts = () => ({ pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0 });
  mocks.summarySource.unread = () => 2;
  mocks.summarySource.subscriptions = () => [];
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

describe('hub /tai-khoan — thẻ danh tính và mã giới thiệu', () => {
  // Thẻ danh tính không bấm được: hồ sơ sửa ở /tai-khoan/cai-dat và cột trái AccountShell, không ở trang này.
  const identityCard = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-surface="inverse"]')!;

  it('thẻ đầu chỉ hiện tên và hạng: không còn là link tới /tai-khoan/ho-so, không pill "Sửa hồ sơ", không biểu tượng chat góc phải', async () => {
    const c = await mount();
    const head = identityCard(c);
    expect(head).not.toBeNull();
    expect(head.textContent).toContain('Nguyễn An');
    expect(head.textContent).toContain('Hạt Giống');
    expect(head.closest('a')).toBeNull();
    expect(Array.from(head.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual(['/tai-khoan/ho-so']);
    expect(c.textContent).not.toContain('Sửa hồ sơ');
    expect(c.querySelector('[data-testid="profile-chat-dot"]')).toBeNull();
  });

  it('W121: thẻ danh tính có dòng tiến độ lên hạng kế (số của máy chủ); hạng cao nhất có câu riêng; lỗi tải hạng thì không có dòng', async () => {
    mocks.routes['/me/loyalty'] = () => ({
      tier: { name: 'Hạt Giống' },
      pointsBalance: 1800,
      pointsConvertedBalance: 0,
      nextTier: { id: 'loc', name: 'Lộc Biếc', minPoints: 30_000, minSpending: 1_500_000, pointsToGo: 30_000, spendingToGo: 900_000 },
    });
    const c = await mount();
    expect(identityCard(c).querySelector('[data-testid="tier-progress-line"]')!.textContent).toBe('Còn 900.000đ mua hàng để lên hạng Lộc Biếc');
  });

  it('W121: hạng cao nhất (nextTier null): dòng ghi "Bạn đang ở hạng cao nhất"', async () => {
    mocks.routes['/me/loyalty'] = () => ({ tier: { name: 'Cổ Thụ' }, pointsBalance: 1800, pointsConvertedBalance: 0, nextTier: null });
    const c = await mount();
    expect(identityCard(c).querySelector('[data-testid="tier-progress-line"]')!.textContent).toBe('Bạn đang ở hạng cao nhất');
  });

  it('chưa tải được hạng: không đoán hạng "Mầm Xanh", báo lỗi và có "Thử lại"; khách chưa có tên: "Khách Tubu"', async () => {
    mocks.routes['/me/loyalty'] = () => {
      throw new Error('offline');
    };
    mocks.auth.user = { ...mocks.auth.user, fullName: null };
    mocks.meName = null;
    const c = await mount();
    expect(identityCard(c).textContent).not.toContain('Mầm Xanh');
    expect(identityCard(c).textContent).toContain('Khách Tubu');
    expect(identityCard(c).querySelector('[data-testid="tier-progress-line"]')).toBeNull();
    expect(c.textContent).toContain('Chưa tải được hạng và điểm');
    expect(Array.from(c.querySelectorAll('button')).some((b) => b.textContent === 'Thử lại')).toBe(true);
  });

  it('tài khoản email chưa có tên: tạm hiện phần trước @, đặt tên rồi thì hiện tên', async () => {
    mocks.auth.user = { ...mocks.auth.user, fullName: null, email: 'mai.tran@example.com' };
    mocks.meName = null;
    const c = await mount();
    expect(identityCard(c).textContent).toContain('mai.tran');
    expect(identityCard(c).textContent).not.toContain('@example.com');
    expect(identityCard(c).textContent).not.toContain('Khách Tubu');
    mocks.meName = 'Trần Mai';
    expect(identityCard(await mount()).textContent).toContain('Trần Mai');
  });

  it('hiện ảnh đại diện khi có', async () => {
    mocks.auth.user = { ...mocks.auth.user, avatarUrl: 'https://img.test/a.jpg' };
    const c = await mount();
    expect(identityCard(c).querySelector('img')?.getAttribute('src')).toBe('https://img.test/a.jpg');
  });

  it('mã hiện bằng chữ; nút "Sao chép link mời bạn" chép link có ?ref= và báo đã chép', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const c = await mount();
    openInvite(c);
    expect(c.textContent).toContain('Mã của bạn: AN1');
    click(byText(c, 'button', 'Sao chép link mời bạn'));
    await flush(3);
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/?ref=AN1`);
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã sao chép link mời bạn');
  });

  it('không chép được thì nói mã để khách tự chép', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    const c = await mount();
    openInvite(c);
    click(byText(c, 'button', 'Sao chép link mời bạn'));
    await flush(3);
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Không sao chép được. Mã của bạn: AN1');
  });

  it('phần mở của dòng "Mời bạn nhận quà" nêu đúng quà thật: mã chào mừng của Admin cho bạn mới, Điểm Xanh và điều kiện từ /me/referral cho người mời', async () => {
    mocks.routes['/config/public'] = () => ({ newCustomer: { welcomeVoucher: { amount: 30000, minOrder: 199000 } } });
    mocks.routes['/me/referral'] = () => ({ referralCode: 'AN1', successCount: 0, earnedPoints: 0, minOrderAmount: 200000, windowDays: 30, referrerRewardPoints: 5000 });
    const c = await mount();
    openInvite(c);
    expect(c.textContent).toContain('Bạn mới nhận mã 30.000đ cho đơn đầu từ 199k. Bạn nhận 5.000 Điểm Xanh khi bạn ấy hoàn tất đơn thứ hai từ 200k trong 30 ngày.');
  });

  it('chưa có số liệu: nói chung, không bịa con số; CTV không bị hứa Điểm Xanh giới thiệu', async () => {
    mocks.routes['/me/referral'] = () => ({ referralCode: 'AN1', successCount: 0, earnedPoints: 0 });
    const c = await mount();
    openInvite(c);
    expect(c.textContent).toContain('Bạn mới nhận mã giảm giá cho đơn đầu. Bạn nhận Điểm Xanh khi bạn ấy hoàn tất đơn thứ hai.');
    mounted.forEach((m) => m.unmount());
    mounted = [];
    mocks.auth.user = { ...mocks.auth.user, role: 'AFFILIATE' };
    const c2 = await mount();
    openInvite(c2);
    expect(c2.textContent).toContain('Bạn mới nhận mã giảm giá cho đơn đầu.');
    expect(c2.textContent).not.toContain('hoàn tất đơn thứ hai');
  });

  it('"Chia sẻ qua Zalo": hộp chia sẻ nhận link ?ref= và lời mở bằng ưu đãi thật; chưa có mã chào mừng thì câu không số', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn() }, share });
    mocks.routes['/config/public'] = () => ({ newCustomer: { welcomeVoucher: { amount: 30000, minOrder: 199000 } } });
    const c = await mount();
    openInvite(c);
    click(byText(c, 'button', 'Chia sẻ qua Zalo'));
    await flush(3);
    expect(share).toHaveBeenCalledWith({
      title: 'Tubu Tree: trồng cây, nhận quà',
      text: 'Tubu Tree tặng khách mới mã 30.000đ cho đơn đầu từ 199k',
      url: `${window.location.origin}/?ref=AN1`,
    });
    mounted.forEach((m) => m.unmount());
    mounted = [];
    share.mockClear();
    mocks.routes['/config/public'] = () => ({});
    const c2 = await mount();
    openInvite(c2);
    click(byText(c2, 'button', 'Chia sẻ qua Zalo'));
    await flush(3);
    expect(share.mock.calls[0]![0].text).toBe('Tubu Tree tặng khách mới mã giảm giá cho đơn đầu');
  });

  const statTiles = (c: HTMLElement) =>
    Array.from(c.querySelectorAll('[data-testid="invite-share-stats"] > div')).map((d) => `${d.querySelector('dt')!.textContent}: ${d.querySelector('dd')!.textContent}`);

  it('đã có bạn thành công: ô số bạn và điểm đã nhận (số canh cột), mốc kế tiếp; chưa có ai thì không có ô số', async () => {
    mocks.routes['/me/referral'] = () => ({ referralCode: 'AN1', successCount: 2, earnedPoints: 1200, nextMilestone: { count: 5, bonusPoints: 50 } });
    const c = await mount();
    expect(statTiles(c)).toEqual(['Bạn mời thành công: 2', 'Điểm Xanh đã nhận: 1.200']);
    expect(c.textContent).toContain('Mời thêm 3 bạn để nhận 50 điểm');
    mounted.forEach((m) => m.unmount());
    mounted = [];
    mocks.routes['/me/referral'] = () => ({ referralCode: 'AN1', successCount: 0, earnedPoints: 0 });
    const c2 = await mount();
    expect(c2.querySelector('[data-testid="invite-share-stats"]')).toBeNull();
  });

  it('đã đủ hoặc vượt mốc: không in "Mời thêm" số âm; CTV không thấy ô Điểm Xanh', async () => {
    mocks.routes['/me/referral'] = () => ({ referralCode: 'AN1', successCount: 7, earnedPoints: 70, nextMilestone: { count: 5, bonusPoints: 50 } });
    const c = await mount();
    expect(statTiles(c)).toEqual(['Bạn mời thành công: 7', 'Điểm Xanh đã nhận: 70']);
    expect(c.textContent).not.toContain('Mời thêm');
    mounted.forEach((m) => m.unmount());
    mounted = [];
    mocks.auth.user = { ...mocks.auth.user, role: 'AFFILIATE' };
    const c2 = await mount();
    expect(statTiles(c2)).toEqual(['Bạn mời thành công: 7']);
  });

  it('chưa có mã giới thiệu: không có dòng Mời bạn nhận quà, không có nút chép/chia sẻ', async () => {
    mocks.auth.user = { ...mocks.auth.user, referralCode: '' };
    const c = await mount();
    expect(accordion(c, 'Mời bạn nhận quà')).toBeNull();
    expect(c.querySelector('li#referral')).toBeNull();
    expect(byText(c, 'button', 'Mã của bạn')).toBeNull();
    expect(byText(c, 'button', 'Sao chép link mời bạn')).toBeNull();
  });
});

describe('hub /tai-khoan — hai số dư và hàng trạng thái đơn', () => {
  const stat = (c: HTMLElement, label: string) => Array.from(c.querySelectorAll('a')).find((a) => a.getAttribute('aria-label') === null && (a.textContent ?? '').endsWith(label))!;

  it('Điểm Xanh và Ví Tubu là hai ô trong lưới 2 cột; không còn ô Mã giảm giá', async () => {
    const c = await mount();
    const points = stat(c, 'Điểm Xanh');
    const wallet = stat(c, 'Ví Tubu');
    expect(points.getAttribute('href')).toBe('/tai-khoan/diem-xanh');
    expect(wallet.getAttribute('href')).toBe('/tai-khoan/vi-tubu');
    expect(points.parentElement).toBe(wallet.parentElement);
    expect(points.parentElement!.className).toContain('grid-cols-2');
    expect(points.parentElement!.children).toHaveLength(2);
    expect(stat(c, 'Mã giảm giá')).toBeUndefined();
    expect(link(c, '/uu-dai?section=coupons')).toBeNull();
  });

  it('ví từ một triệu xuống price-sm để số không tràn ô ở 320px; ví nhỏ giữ price-md', async () => {
    mocks.meWallet = 1_234_567;
    const big = stat(await mount(), 'Ví Tubu');
    expect(big.textContent).toContain('1.234.567đ');
    expect(byText(big, 'div', '1.234.567đ')!.style.fontSize).toBe('var(--type-price-sm-size)');
    expect(byText(big, 'div', '1.234.567đ')!.style.lineHeight).toBe('calc(var(--type-price-md-size) * var(--type-price-md-lh))');
    mocks.meWallet = 50000;
    const small = stat(await mount(), 'Ví Tubu');
    expect(byText(small, 'div', '50.000đ')!.style.fontSize).toBe('var(--type-price-md-size)');
  });

  // jsdom không dựng chữ: giả bề ngang ô 93,33px (màn 320px) và bề ngang chữ theo cỡ đang vẽ.
  const fakeWidths = (chars: (size: string) => number) => {
    const real = Element.prototype.getBoundingClientRect;
    return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const box = (width: number) => ({ x: 0, y: 0, top: 0, left: 0, right: width, bottom: 0, width, height: 0, toJSON: () => ({}) }) as DOMRect;
      if (this.tagName === 'A' && this.textContent?.endsWith('Ví Tubu')) return box(93.33);
      if (this.tagName === 'SPAN' && this.textContent === '50.000đ') return box(chars((this.parentElement as HTMLElement).style.fontSize));
      return real.call(this);
    });
  };

  it('đo chữ thật: chữ không vừa ô (cách mép dưới 6px) thì lùi một cỡ, vừa rồi thì dừng', async () => {
    const rect = fakeWidths((size) => (size === 'var(--type-price-md-size)' ? 90 : 70));
    try {
      const tile = stat(await mount(), 'Ví Tubu');
      expect(byText(tile, 'div', '50.000đ')!.style.fontSize).toBe('var(--type-price-sm-size)');
      expect(byText(tile, 'span', '50.000đ')!.style.whiteSpace).toBe('nowrap');
    } finally {
      rect.mockRestore();
    }
  });

  it('đo chữ thật: tới cỡ nhỏ nhất vẫn không vừa thì khít -0,04em và cho xuống dòng trong ô, không tràn ngang', async () => {
    const rect = fakeWidths(() => 100);
    try {
      const tile = stat(await mount(), 'Ví Tubu');
      expect(byText(tile, 'div', '50.000đ')!.style.letterSpacing).toBe('-0.04em');
      const value = byText(tile, 'div', '50.000đ')!;
      expect(value.style.fontSize).toBe('var(--type-label-size)');
      expect(value.style.overflowWrap).toBe('anywhere');
      expect(byText(tile, 'span', '50.000đ')!.style.whiteSpace).toBe('');
    } finally {
      rect.mockRestore();
    }
  });

  it('ví 10 triệu tới 100 triệu xuống cỡ label 12px, giữ dòng 22px, xuống dòng trong ô thay vì tràn ngang', async () => {
    mocks.meWallet = 100_000_000;
    const big = stat(await mount(), 'Ví Tubu');
    const value = byText(big, 'div', '100.000.000đ')!;
    expect(value.style.fontSize).toBe('var(--type-label-size)');
    expect(value.style.lineHeight).toBe('calc(var(--type-price-md-size) * var(--type-price-md-lh))');
    expect(value.style.overflowWrap).toBe('anywhere');
    mocks.meWallet = 50000;
  });

  it('số mã giảm giá chỉ hiện ở gợi ý của dòng Ưu đãi & quà: 2 mã thì nêu số, chưa tải được hoặc 0 mã thì gợi ý chung, không đoán số', async () => {
    const offers = (c: HTMLElement) => link(c, '/uu-dai')!;
    expect(offers(await mount()).textContent).toContain('2 mã giảm giá đang có');
    mocks.routes['/me/coupons'] = () => {
      throw new Error('offline');
    };
    const failed = offers(await mount());
    expect(failed.textContent).toContain('Mã giảm giá và đổi quà');
    expect(failed.textContent).not.toContain('đang có');
    mocks.routes['/me/coupons'] = () => [];
    const none = offers(await mount());
    expect(none.textContent).toContain('Mã giảm giá và đổi quà');
    expect(none.textContent).not.toContain('đang có');
  });

  it('hàng trạng thái đơn: liên kết "Xem tất cả đơn hàng" và bốn ô (grid-cols-4) mở danh sách đã lọc; không còn ô Định kỳ', async () => {
    const c = await mount();
    const row = c.querySelector('section[aria-label="Đơn của tôi"]')!;
    const hrefs = Array.from(row.querySelectorAll('a'))
      .filter((a) => !a.closest('[data-testid="account-orders-section"]'))
      .map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual([
      '/tai-khoan/don-hang',
      '/tai-khoan/don-hang?tab=pending_payment',
      '/tai-khoan/don-hang?tab=processing',
      '/tai-khoan/don-hang?tab=shipping',
      '/tai-khoan/don-hang?tab=delivered',
    ]);
    expect(row.querySelector('a[aria-label="Xem tất cả đơn hàng"]')!.getAttribute('href')).toBe('/tai-khoan/don-hang');
    const grid = row.querySelector('.grid-cols-4')!;
    expect(grid.children).toHaveLength(4);
    expect(grid.textContent).toContain('Thanh toán');
    expect(grid.textContent).toContain('Đã giao');
    expect(row.textContent).not.toContain('Định kỳ');
    expect(row.querySelector('.grid-cols-5')).toBeNull();
  });
});

describe('hub /tai-khoan — một thẻ danh sách', () => {
  it('đúng một h1; h2 chỉ còn "Đơn của tôi" (huy hiệu tắt); menu không có tiêu đề nhóm', async () => {
    const c = await mount();
    expect(headingProblems(c)).toEqual([]);
    expect(c.querySelectorAll('h1')).toHaveLength(1);
    expect(headings2(c)).toEqual(['Đơn của tôi']);
    expect(menuList(c).querySelector('h2, h3')).toBeNull();
    for (const group of ['Kiếm tiền cùng Tubu', 'Công việc', 'Tài khoản', 'Mời bạn sống xanh']) {
      expect(headings2(c)).not.toContain(group);
    }
  });

  it('menu là một ul duy nhất, không nằm trong vùng section có tên nhóm; chỉ một khối đơn', async () => {
    const c = await mount();
    expect(menuList(c).closest('section')).toBeNull();
    expect(c.querySelectorAll('section[aria-labelledby]')).toHaveLength(0);
    expect(Array.from(c.querySelectorAll('section[aria-label]')).map((s) => s.getAttribute('aria-label'))).toEqual(['Đơn của tôi']);
    expect(c.textContent).not.toContain('Đơn hàng của tôi');
  });

  it('khách thường (chat, AI, đổi rác bật, đã đọc hết thông báo): đúng 7 dòng theo thứ tự, không có "Dành cho đối tác"', async () => {
    mocks.routes['/config/public'] = fullConfig;
    mocks.routes['/me/support-chat/summary'] = () => ({ unreadCount: 0 });
    mocks.summarySource.unread = () => 0;
    const c = await mount();
    expect(menuRows(c).map((li) => rowLabel(li, ALL_ROWS))).toEqual([
      'Ưu đãi & quà',
      'Mời bạn nhận quà',
      'Sổ địa chỉ',
      'Sản phẩm yêu thích',
      'Đổi rác lấy quà',
      'Hỗ trợ',
      'Cài đặt',
    ]);
    expect(accordion(c, 'Dành cho đối tác')).toBeNull();
    expect(c.textContent).not.toContain('Dành cho đối tác');
  });

  it('chỉ Thông báo, Sổ địa chỉ, Sản phẩm yêu thích và Cài đặt mang md:hidden (đã có ở cột trái AccountShell); dòng khác thì không', async () => {
    mocks.routes['/config/public'] = fullConfig;
    const c = await mount();
    const hidden = menuRows(c)
      .filter((li) => li.classList.contains('md:hidden'))
      .map((li) => rowLabel(li, ALL_ROWS));
    expect(hidden).toEqual(['Thông báo', 'Sổ địa chỉ', 'Sản phẩm yêu thích', 'Cài đặt']);
    const hrefs = menuRows(c).map((li) => li.querySelector(':scope > a')?.getAttribute('href') ?? null);
    expect(hrefs).toEqual(['/tai-khoan/thong-bao', '/uu-dai', null, '/tai-khoan/dia-chi', '/tai-khoan/yeu-thich', '/doi-rac', null, '/tai-khoan/cai-dat']);
  });

  it('Sổ địa chỉ là liên kết; mục trỏ route pending thì ẩn (Yêu thích; Học viện của CTV)', async () => {
    mocks.notReady = new Set(['/tai-khoan/yeu-thich']);
    const c = await mount();
    expect(link(c, '/tai-khoan/dia-chi')).not.toBeNull();
    expect(link(c, '/tai-khoan/yeu-thich')).toBeNull();
    mocks.notReady = new Set(['/hoc-vien']);
    mocks.auth.user = { ...mocks.auth.user, role: 'AFFILIATE' };
    const partner = await mount();
    openRow(partner, 'Dành cho đối tác');
    expect(link(partner, '/ctv')).not.toBeNull();
    expect(link(partner, '/hoc-vien')).toBeNull();
  });

  it('dòng Thông báo chỉ có khi có tin chưa đọc (kèm số tin); không còn dòng Hoàn tiền sàn ngoài', async () => {
    const c = await mount();
    expect(link(c, '/tai-khoan/thong-bao')!.textContent).toContain('2 thông báo chưa đọc');
    expect(c.textContent).not.toContain('Hoàn tiền');
    mocks.summarySource.unread = () => 0;
    const read = await mount();
    expect(link(read, '/tai-khoan/thong-bao')).toBeNull();
    expect(read.textContent).not.toContain('chưa đọc');
  });

  it('không còn thẻ máy tính "Đổi rác & Kho quà Điểm Xanh" (account-desktop-ecosystem)', async () => {
    mocks.routes['/config/public'] = fullConfig;
    const c = await mount();
    expect(c.querySelector('[data-testid="account-desktop-ecosystem"]')).toBeNull();
    expect(c.textContent).not.toContain('Kho quà Điểm Xanh');
  });

  it('tin chưa đọc lấy từ /me/summary (cùng lời gọi với số đơn), không tải danh sách tin', async () => {
    await mount();
    expect(mocks.calls.filter((p) => p === '/me/summary')).toHaveLength(1);
    expect(mocks.calls).not.toContain('/me/notifications/unread-count');
    expect(mocks.calls).not.toContain('/me/notifications');
  });

  it('mọi mục menu cao >= 44px và có tên truy cập', async () => {
    const c = await mount();
    expect(smallTouchTargets(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
  });

  it('không có mục "sàn ngoài" khi cờ cashback tắt', async () => {
    const c = await mount();
    expect(c.textContent).not.toContain('sàn ngoài');
  });
});

describe('hub /tai-khoan — mục theo vai trò và cờ', () => {
  it('khách thường không có dòng "Dành cho đối tác" (không còn nhóm Công việc)', async () => {
    const c = await mount();
    expect(accordion(c, 'Dành cho đối tác')).toBeNull();
    expect(headings2(c)).not.toContain('Công việc');
  });

  it('STAFF thấy Nhân viên và Bảng lương, không thấy Quản trị', async () => {
    mocks.auth.user = { ...mocks.auth.user, role: 'STAFF' };
    const c = await mount();
    expect(link(c, '/nhan-vien')).not.toBeNull();
    expect(link(c, '/nhan-vien/bang-luong')).not.toBeNull();
    expect(link(c, '/admin?tab=staffRoster')).toBeNull();
  });

  it('ADMIN thấy thêm Quản trị', async () => {
    mocks.auth.user = { ...mocks.auth.user, role: 'ADMIN' };
    const c = await mount();
    expect(link(c, '/admin?tab=staffRoster')).not.toBeNull();
    expect(link(c, '/nhan-vien')).not.toBeNull();
  });

  it('Trợ lý AI chỉ hiện khi máy chủ báo aiAdvisorEnabled', async () => {
    expect(link(await mount(), '/tu-van')).toBeNull();
    mocks.routes['/config/public'] = () => ({ aiAdvisorEnabled: true });
    expect(link(await mount(), '/tu-van')).not.toBeNull();
  });

  it('Chat với Tubu Tree: chỉ hiện khi chat bật; chấm đỏ khi có tin chưa đọc, không gọi API số chưa đọc khi chat tắt', async () => {
    expect(link(await mount(), '/ho-tro/chat')).toBeNull();
    expect(mocks.calls).not.toContain('/me/support-chat/summary');
    mocks.routes['/config/public'] = () => ({ chat: { enabled: true, hours: { start: '08:00', end: '21:00' } } });
    mocks.routes['/me/support-chat/summary'] = () => ({ unreadCount: 0 });
    const quiet = await mount();
    expect(chatRow(quiet)!.textContent).toContain('Chat với Tubu Tree');
    expect(quiet.querySelector('[data-testid="chat-unread-dot"]')).toBeNull();
    mocks.routes['/me/support-chat/summary'] = () => ({ unreadCount: 2 });
    const unread = await mount();
    const row = chatRow(unread)!;
    expect(row.querySelector('[data-testid="chat-unread-dot"]')).not.toBeNull();
    expect(row.getAttribute('aria-label')).toBe('Chat với Tubu Tree, có tin mới');
  });
});

describe('hub /tai-khoan — đại lý và chủ nhãn', () => {
  it('đại lý đã duyệt: "Kênh đại lý" kèm hạng; đang chờ: "Hồ sơ đại lý"; chưa có hồ sơ (vai CTV): "Đại lý"; khách thường chưa có hồ sơ: không có mục', async () => {
    expect(link(await mount(), '/dai-ly')).toBeNull();
    mocks.auth.user = { ...mocks.auth.user, role: 'AFFILIATE' };
    expect(link(await mount(), '/dai-ly')!.textContent).toContain('Đại lý');
    mocks.auth.user = { ...mocks.auth.user, role: 'CUSTOMER' };
    mocks.routes['/dealer/me'] = () => ({ status: 'APPROVED', isDealer: true, tier: { name: 'Bạc' } });
    const approved = link(await mount(), '/dai-ly')!;
    expect(approved.textContent).toContain('Kênh đại lý');
    expect(approved.textContent).toContain('Bạc');
    mocks.routes['/dealer/me'] = () => ({ status: 'PENDING', isDealer: false });
    const pending = link(await mount(), '/dai-ly')!;
    expect(pending.textContent).toContain('Hồ sơ đại lý');
    expect(pending.textContent).toContain('Đang chờ duyệt');
  });

  it('API trả 404 (không sở hữu nhãn) là bình thường: không có mục, không báo lỗi', async () => {
    const c = await mount();
    expect(link(c, '/chu-thuong-hieu')).toBeNull();
    expect(c.querySelector('[role="alert"]')).toBeNull();
  });

  it('quay lại hub trong cùng phiên không hỏi lại /brand/owner/me (khách không có nhãn không lặp lại 404)', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const open = async () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      act(() => root.render(<QueryClientProvider client={client}><AccountPage /></QueryClientProvider>));
      await flush(8);
      act(() => root.unmount());
      container.remove();
    };
    await open();
    await open();
    expect(mocks.calls.filter((p) => p === '/brand/owner/me')).toHaveLength(1);
  });

  describe('cờ ownsBrand trên /auth/me', () => {
    const brandCalls = () => mocks.calls.filter((p) => p === '/brand/owner/me');
    const ownerLink = '/chu-thuong-hieu';

    it('cờ false: không gọi /brand/owner/me, không có mục chủ nhãn', async () => {
      mocks.routes['/auth/me'] = () => ({ id: 'u1', ownsBrand: false });
      mocks.routes['/brand/owner/me'] = () => ({ id: 'b1', name: 'Nhãn A' });
      const c = await mount();
      expect(brandCalls()).toHaveLength(0);
      expect(link(c, ownerLink)).toBeNull();
    });

    it('cờ true: gọi /brand/owner/me và hiện mục chủ nhãn', async () => {
      mocks.routes['/auth/me'] = () => ({ id: 'u1', ownsBrand: true });
      mocks.routes['/brand/owner/me'] = () => ({ id: 'b1', name: 'Nhãn A' });
      const c = await mount();
      expect(brandCalls()).toHaveLength(1);
      expect(link(c, ownerLink)!.textContent).toContain('Nhãn A');
    });

    it('thiếu cờ (API cũ): gọi như cũ', async () => {
      mocks.routes['/auth/me'] = () => ({ id: 'u1' });
      mocks.routes['/brand/owner/me'] = () => ({ id: 'b1', name: 'Nhãn A' });
      const c = await mount();
      expect(brandCalls()).toHaveLength(1);
      expect(link(c, ownerLink)).not.toBeNull();
    });

    it('/auth/me lỗi: gọi như cũ', async () => {
      mocks.routes['/auth/me'] = () => {
        throw new ApiError('lỗi', 500);
      };
      mocks.routes['/brand/owner/me'] = () => ({ id: 'b1', name: 'Nhãn A' });
      const c = await mount();
      expect(brandCalls()).toHaveLength(1);
      expect(link(c, ownerLink)).not.toBeNull();
    });

    it('cờ false nhưng cache còn nhãn cũ: không hiện', async () => {
      mocks.routes['/auth/me'] = () => ({ id: 'u1', ownsBrand: false });
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      client.setQueryData(['owned-brand', 'profile'], { id: 'b1', name: 'Nhãn cũ' });
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      act(() => root.render(<QueryClientProvider client={client}><AccountPage /></QueryClientProvider>));
      await flush(8);
      expect(link(container, ownerLink)).toBeNull();
      expect(container.textContent).not.toContain('Nhãn cũ');
      act(() => root.unmount());
      container.remove();
    });
  });

  it('chủ nhãn thật thấy "Quản lý thương hiệu" kèm tên nhãn', async () => {
    mocks.routes['/brand/owner/me'] = () => ({ id: 'b1', name: 'Nhãn A' });
    const row = link(await mount(), '/chu-thuong-hieu')!;
    expect(row.textContent).toContain('Quản lý thương hiệu');
    expect(row.textContent).toContain('Nhãn A');
  });

  it('lỗi khác 404 (500) không bị nuốt thành "chủ nhãn" mà cũng không làm vỡ hub', async () => {
    mocks.routes['/brand/owner/me'] = () => {
      throw new ApiError('lỗi', 500);
    };
    const c = await mount();
    expect(link(c, '/chu-thuong-hieu')).toBeNull();
    expect(link(c, '/tai-khoan/dia-chi')).not.toBeNull();
  });
});

describe('hub /tai-khoan — đăng xuất và trạng thái phiên', () => {
  it('không còn nút Đăng xuất ở trang Cá nhân (chỉ có ở Cài đặt)', async () => {
    const c = await mount();
    expect(byText(c, 'button', 'Đăng xuất')).toBeNull();
  });

  it('khách chưa đăng nhập không gọi API riêng tư', async () => {
    mocks.auth.status = 'idle';
    const c = await mount();
    mocks.auth.status = 'authenticated';
    expect(c.textContent).toContain('Đăng nhập để xem điểm');
    expect(mocks.calls).toEqual([]);
  });
});

describe('hub /tai-khoan — hàng đơn, avatar chữ cái đầu (R-33, R-110)', () => {
  it('số đơn là chấm ở góc biểu tượng Chờ thanh toán / Đang xử lý / Đang giao, chỉ hiện khi lớn hơn 0; gói định kỳ đang chạy không thêm chấm; không còn dấu "·"', async () => {
    mocks.summarySource.orderCounts = () => ({ pending_payment: 3, processing: 3, shipping: 3, delivered: 3, closed: 3 });
    mocks.summarySource.subscriptions = () => [{ status: 'ACTIVE' }];
    const c = await mount();
    const row = c.querySelector('section[aria-label="Đơn của tôi"]')!;
    expect(Array.from(row.querySelectorAll('[data-testid="order-count-badge"]')).map((b) => b.textContent)).toEqual(['3', '3', '3']);
    expect(row.textContent).not.toContain('·');
  });

  it('một lời gọi đếm cho cả ba ô đơn, không còn mỗi ô một lời gọi danh sách (E-91)', async () => {
    await mount();
    expect(mocks.calls.filter((p) => p === '/me/summary')).toHaveLength(1);
    expect(mocks.calls).not.toContain('/orders/status-counts');
    expect(mocks.calls).not.toContain('/me/subscriptions');
    expect(mocks.calls).not.toContain('/orders');
  });

  it('không có đơn: không chấm số', async () => {
    const c = await mount();
    expect(c.querySelector('[data-testid="order-count-badge"]')).toBeNull();
  });

  it('đếm đơn lỗi: có dòng báo và nút Thử lại tải lại số đơn', async () => {
    mocks.summarySource.orderCounts = () => {
      throw new Error('boom');
    };
    const c = await mount();
    expect(c.textContent).toContain('Không tải được số đơn.');
    mocks.summarySource.orderCounts = () => ({ pending_payment: 2, processing: 2, shipping: 2, delivered: 2, closed: 2 });
    click(byText(c, 'button', 'Thử lại'));
    await flush(8);
    expect(c.textContent).not.toContain('Không tải được số đơn.');
    expect(c.querySelector('[data-testid="order-count-badge"]')).not.toBeNull();
  });

  it('chat bật, có tin chưa đọc: không còn biểu tượng chat ở thẻ danh tính (profile-chat-dot), liên kết chat chỉ còn một, nằm trong dòng Hỗ trợ; chat tắt thì không có', async () => {
    mocks.routes['/config/public'] = () => ({ chat: { enabled: true, hours: { start: '08:00', end: '21:00' } } });
    mocks.routes['/me/support-chat/summary'] = () => ({ unreadCount: 2 });
    const c = await mount();
    expect(c.querySelector('[data-testid="profile-chat-dot"]')).toBeNull();
    expect(Array.from(c.querySelectorAll('[data-surface="inverse"] a')).map((a) => a.getAttribute('href'))).toEqual(['/tai-khoan/ho-so']);
    const chats = c.querySelectorAll<HTMLAnchorElement>('a[href="/ho-tro/chat"]');
    expect(chats).toHaveLength(1);
    expect(panelOf(c, accordion(c, 'Hỗ trợ')!).contains(chats[0]!)).toBe(true);
    mocks.routes['/config/public'] = () => ({});
    const off = await mount();
    expect(off.querySelector('a[aria-label^="Chat với Tubu Tree"]')).toBeNull();
    expect(link(off, '/ho-tro/chat')).toBeNull();
  });

  it('chưa có ảnh: vòng chữ cái đầu của tên', async () => {
    const c = await mount();
    expect(c.querySelector('[data-testid="profile-avatar-initial"]')!.textContent).toBe('N');
  });

  it('khách thường không thấy Học viện; CTV thấy', async () => {
    expect(link(await mount(), '/hoc-vien')).toBeNull();
    mocks.auth.user = { ...mocks.auth.user, role: 'AFFILIATE' };
    expect(link(await mount(), '/hoc-vien')).not.toBeNull();
  });
});

describe('hub /tai-khoan — lối vào khối mã giới thiệu (E-21)', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('?section=referral tự mở dòng Mời bạn nhận quà và cuộn tới li#referral khi dữ liệu mời bạn đã về', async () => {
    mocks.search = 'section=referral';
    mocks.routes['/me/referral'] = () => ({ referralCode: 'AN1', successCount: 0, earnedPoints: 0 });
    const c = await mount();
    expect(c.querySelector('li#referral')).not.toBeNull();
    expect(accordion(c, 'Mời bạn nhận quà')!.getAttribute('aria-expanded')).toBe('true');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect((Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mock.contexts[0]).toBe(c.querySelector('li#referral'));
  });

  it('không có ?section=referral thì không cuộn', async () => {
    mocks.routes['/me/referral'] = () => ({ referralCode: 'AN1', successCount: 0, earnedPoints: 0 });
    await mount();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });
});

describe('hub /tai-khoan — lối vào quầy Nhận hàng tại điểm (E-39)', () => {
  const POINTS = [{ id: 'p1', name: 'Kho Tubu HCMC', kind: 'WAREHOUSE' }, { id: 'p2', name: 'Đại lý An Phát', kind: 'PARTNER' }];
  const deskCalls = () => mocks.calls.filter((p) => p === '/waste/desk/points');

  it('nhân viên có điểm: hiện hàng trong dòng Dành cho đối tác, ghi tên điểm, trỏ /doi-rac/quay', async () => {
    mocks.auth.user = { ...mocks.auth.user, role: 'STAFF' };
    mocks.routes['/waste/desk/points'] = () => POINTS;
    const c = await mount();
    const row = link(c, '/doi-rac/quay')!;
    expect(row.textContent).toContain('Nhận hàng tại điểm');
    expect(row.textContent).toContain('Kho Tubu HCMC, Đại lý An Phát');
  });

  it('nhân viên không có điểm nào: không có hàng', async () => {
    mocks.auth.user = { ...mocks.auth.user, role: 'STAFF' };
    mocks.routes['/waste/desk/points'] = () => [];
    const c = await mount();
    expect(deskCalls()).toHaveLength(1);
    expect(link(c, '/doi-rac/quay')).toBeNull();
  });

  it('đại lý có điểm đối tác: hiện hàng khi chương trình bật; chương trình tắt thì không hỏi điểm', async () => {
    mocks.auth.user = { ...mocks.auth.user, role: 'DEALER' };
    mocks.routes['/waste/desk/points'] = () => [POINTS[1]];
    mocks.routes['/config/public'] = () => ({ waste: { enabled: true } });
    expect(link(await mount(), '/doi-rac/quay')).not.toBeNull();
    mocks.calls = [];
    mocks.routes['/config/public'] = () => ({ waste: { enabled: false } });
    expect(link(await mount(), '/doi-rac/quay')).toBeNull();
    expect(deskCalls()).toHaveLength(0);
  });

  it('nhân viên điểm đối tác mang vai CUSTOMER: cờ hasDeskPoint của /auth/me mở hàng, chung một lần gọi /auth/me; chương trình tắt thì không hỏi điểm', async () => {
    mocks.routes['/auth/me'] = () => ({ id: 'u1', ownsBrand: false, hasDeskPoint: true });
    mocks.routes['/waste/desk/points'] = () => [POINTS[1]];
    mocks.routes['/config/public'] = () => ({ waste: { enabled: true } });
    expect(link(await mount(), '/doi-rac/quay')).not.toBeNull();
    expect(mocks.calls.filter((p) => p === '/auth/me')).toHaveLength(1);
    mocks.calls = [];
    mocks.routes['/config/public'] = () => ({ waste: { enabled: false } });
    expect(link(await mount(), '/doi-rac/quay')).toBeNull();
    expect(deskCalls()).toHaveLength(0);
  });

  it('bản API cũ không có cờ hasDeskPoint: khách thường không phát sinh lời gọi điểm', async () => {
    mocks.routes['/auth/me'] = () => ({ id: 'u1', ownsBrand: false });
    mocks.routes['/config/public'] = () => ({ waste: { enabled: true } });
    mocks.routes['/waste/desk/points'] = () => POINTS;
    expect(link(await mount(), '/doi-rac/quay')).toBeNull();
    expect(deskCalls()).toHaveLength(0);
  });

  it('khách thường không phát sinh lời gọi điểm nhận hàng', async () => {
    mocks.routes['/waste/desk/points'] = () => POINTS;
    const c = await mount();
    expect(deskCalls()).toHaveLength(0);
    expect(link(c, '/doi-rac/quay')).toBeNull();
  });
});

describe('hub /tai-khoan — khoá chạm đúp (W78B)', () => {
  const gate = () => {
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    return { held, release: () => release() };
  };
  const times = (path: string) => mocks.calls.filter((p) => p === path).length;
  const retryButtons = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLButtonElement>('button')).filter((b) => b.textContent === 'Thử lại');
  const copyBtn = (c: HTMLElement) => byText(c, 'button', 'Sao chép link mời bạn') as HTMLButtonElement;
  const shareBtn = (c: HTMLElement) => byText(c, 'button', 'Chia sẻ qua Zalo') as HTMLButtonElement;

  it('chạm đúp nút chép mã cùng khung hình: clipboard ghi một lần; đang chép cả hai nút khoá bằng aria-disabled, nút chép báo aria-busy', async () => {
    const g = gate();
    const writeText = vi.fn(() => g.held);
    const share = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { writeText }, share });
    const c = await mount();
    openInvite(c);
    const copy = copyBtn(c);
    const sharing = shareBtn(c);
    act(() => {
      copy.click();
      copy.click();
      sharing.click();
    });
    await flush(2);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(share).not.toHaveBeenCalled();
    expect(copy.getAttribute('aria-busy')).toBe('true');
    expect(sharing.hasAttribute('aria-busy')).toBe(false);
    for (const b of [copy, sharing]) {
      expect(b.getAttribute('aria-disabled')).toBe('true');
      expect(b.disabled).toBe(false);
    }
    g.release();
    await flush(4);
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã sao chép link mời bạn');
    expect(copy.hasAttribute('aria-disabled')).toBe(false);
    expect(sharing.hasAttribute('aria-disabled')).toBe(false);
    click(copy);
    await flush(3);
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it('chia sẻ chạm đúp: hộp chia sẻ mở một lần, nút chép bị khoá cho tới khi đóng hộp', async () => {
    const g = gate();
    const share = vi.fn(() => g.held);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText }, share });
    const c = await mount();
    openInvite(c);
    const sharing = shareBtn(c);
    act(() => {
      sharing.click();
      sharing.click();
      copyBtn(c).click();
    });
    await flush(2);
    expect(share).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
    expect(sharing.getAttribute('aria-busy')).toBe('true');
    expect(copyBtn(c).hasAttribute('aria-busy')).toBe(false);
    g.release();
    await flush(4);
    expect(sharing.hasAttribute('aria-busy')).toBe(false);
    click(sharing);
    await flush(3);
    expect(share).toHaveBeenCalledTimes(2);
  });

  it('chép lỗi: nhả khoá, báo mã để tự chép, chép lại được', async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const c = await mount();
    openInvite(c);
    click(copyBtn(c));
    await flush(3);
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Không sao chép được. Mã của bạn: AN1');
    expect(copyBtn(c).hasAttribute('aria-busy')).toBe(false);
    click(copyBtn(c));
    await flush(3);
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã sao chép link mời bạn');
  });

  it('"Thử lại" số đơn chạm đúp cùng khung hình: /me/summary chỉ tải lại một lần', async () => {
    mocks.summarySource.orderCounts = () => {
      throw new Error('boom');
    };
    const c = await mount();
    const before = times('/me/summary');
    const g = gate();
    mocks.routes['/me/summary'] = async () => {
      await g.held;
      return { orders: { pending_payment: 1, processing: 0, shipping: 0, delivered: 0, closed: 0, active: 1 }, unreadNotifications: 0, activeSubscriptions: 0 };
    };
    const retry = byText(c, 'button', 'Thử lại') as HTMLButtonElement;
    act(() => {
      retry.click();
      retry.click();
    });
    await flush(2);
    expect(times('/me/summary')).toBe(before + 1);
    g.release();
    await flush(8);
    expect(times('/me/summary')).toBe(before + 1);
    expect(c.textContent).not.toContain('Không tải được số đơn.');
  });

  // Hai nút Thử lại cùng gọi /me/summary. Chỉ khi số đơn cũ đã có (data) mới phân biệt được khoá chung với hai khoá riêng: không có data thì hai
  // `refetch()` tự dùng chung promise, còn có data thì lượt thứ hai huỷ lượt đầu và gọi API lần nữa.
  it('"Thử lại" hạng và "Thử lại" số đơn cùng khung hình khi số đơn đã có số cũ: /me/summary chỉ gọi thêm một lần (khoá chung)', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mocks.routes['/me/loyalty'] = () => {
      throw new Error('offline');
    };
    const r = render(<AccountPage />, client);
    mounted.push(r);
    await flush(8);
    mocks.summarySource.orderCounts = () => {
      throw new Error('boom');
    };
    await act(async () => {
      await client.invalidateQueries({ queryKey: ME_SUMMARY_KEY });
    });
    await flush(2);
    const buttons = retryButtons(r.container);
    expect(buttons).toHaveLength(2);
    expect(r.container.textContent).toContain('Chưa tải được hạng và điểm');
    expect(r.container.textContent).toContain('Không tải được số đơn.');
    const g = gate();
    mocks.routes['/me/summary'] = async () => {
      await g.held;
      return { orders: { pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0, active: 0 }, unreadNotifications: 0, activeSubscriptions: 0 };
    };
    const loyaltyBefore = times('/me/loyalty');
    const summaryBefore = times('/me/summary');
    act(() => {
      for (const b of buttons) b.click();
      for (const b of buttons) b.click();
    });
    await flush(2);
    expect(times('/me/loyalty') - loyaltyBefore).toBe(1);
    expect(times('/me/summary') - summaryBefore).toBe(1);
    g.release();
    await flush(6);
  });

  // Có số cũ rồi mà lần tải lại nền lỗi: khối lỗi hiện kèm dữ liệu cũ, nên `refetch()` thứ hai huỷ lượt đầu và gọi API lần nữa; chỉ khoá mới giữ một lượt.
  it('"Thử lại" số đơn khi đã có số cũ, chạm đúp cùng khung hình: /me/summary chỉ gọi thêm một lần', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = render(<AccountPage />, client);
    mounted.push(r);
    await flush(8);
    mocks.summarySource.orderCounts = () => {
      throw new Error('boom');
    };
    await act(async () => {
      await client.invalidateQueries({ queryKey: ME_SUMMARY_KEY });
    });
    await flush(2);
    expect(r.container.textContent).toContain('Không tải được số đơn.');
    const g = gate();
    mocks.routes['/me/summary'] = async () => {
      await g.held;
      return { orders: { pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0, active: 0 }, unreadNotifications: 0, activeSubscriptions: 0 };
    };
    const before = times('/me/summary');
    const retry = byText(r.container, 'button', 'Thử lại') as HTMLButtonElement;
    act(() => {
      retry.click();
      retry.click();
    });
    await flush(2);
    expect(times('/me/summary')).toBe(before + 1);
    g.release();
    await flush(8);
    expect(times('/me/summary')).toBe(before + 1);
    expect(r.container.textContent).not.toContain('Không tải được số đơn.');
  });

  it('"Thử lại" hạng khi số đơn đã có số cũ, chạm đúp cùng khung hình: /me/summary và /me/loyalty đều chỉ gọi thêm một lần', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mocks.routes['/me/loyalty'] = () => {
      throw new Error('offline');
    };
    const r = render(<AccountPage />, client);
    mounted.push(r);
    await flush(8);
    expect(r.container.textContent).toContain('Chưa tải được hạng và điểm');
    const g = gate();
    const summaryOk = { orders: { pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0, active: 0 }, unreadNotifications: 0, activeSubscriptions: 0 };
    mocks.routes['/me/summary'] = async () => {
      await g.held;
      return summaryOk;
    };
    const loyaltyBefore = times('/me/loyalty');
    const summaryBefore = times('/me/summary');
    const [retry] = retryButtons(r.container);
    act(() => {
      retry!.click();
      retry!.click();
    });
    await flush(2);
    expect(times('/me/loyalty') - loyaltyBefore).toBe(1);
    expect(times('/me/summary') - summaryBefore).toBe(1);
    g.release();
    await flush(6);
  });
});


describe('hub /tai-khoan — dòng mở tại chỗ "Mời bạn nhận quà"', () => {
  it('mặc định đóng (panel luôn có trong DOM nhưng hidden); bấm mở rồi bấm lại đóng; nội dung là thẻ mời, không còn tiêu đề "Mời bạn sống xanh"', async () => {
    const c = await mount();
    const b = accordion(c, 'Mời bạn nhận quà')!;
    const panel = panelOf(c, b);
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hasAttribute('hidden')).toBe(true);
    expect(b.closest('li')!.id).toBe('referral');
    click(b);
    expect(b.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hasAttribute('hidden')).toBe(false);
    expect(panel.textContent).toContain('Mã của bạn: AN1');
    expect(byText(panel, 'button', 'Chia sẻ qua Zalo')).not.toBeNull();
    expect(byText(panel, 'button', 'Sao chép link mời bạn')).not.toBeNull();
    expect(panel.querySelector('[role="status"]')).not.toBeNull();
    expect(headings2(c)).not.toContain('Mời bạn sống xanh');
    click(b);
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hasAttribute('hidden')).toBe(true);
  });

  it('?section=referral mở sẵn ngay cả khi dữ liệu mời bạn chưa về; không có tham số thì đóng', async () => {
    mocks.search = 'section=referral';
    mocks.routes['/me/referral'] = () => {
      throw new Error('offline');
    };
    const opened = accordion(await mount(), 'Mời bạn nhận quà')!;
    expect(opened.getAttribute('aria-expanded')).toBe('true');
    expect(panelOf(document.body, opened).hasAttribute('hidden')).toBe(false);
    mocks.search = '';
    expect(accordion(await mount(), 'Mời bạn nhận quà')!.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('hub /tai-khoan — dòng mở tại chỗ "Hỗ trợ"', () => {
  it('mặc định đóng; mở ra đủ bốn liên kết đúng đích khi chat và Trợ lý AI bật', async () => {
    mocks.routes['/config/public'] = fullConfig;
    mocks.routes['/me/support-chat/summary'] = () => ({ unreadCount: 0 });
    const c = await mount();
    const b = accordion(c, 'Hỗ trợ')!;
    const panel = panelOf(c, b);
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hasAttribute('hidden')).toBe(true);
    click(b);
    expect(b.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hasAttribute('hidden')).toBe(false);
    expect(Array.from(panel.querySelectorAll('a')).map((a) => [a.getAttribute('href'), (a.textContent ?? '').trim()])).toEqual([
      ['/ho-tro/chat', expect.stringContaining('Chat với Tubu Tree')],
      ['/tu-van', expect.stringContaining('Trợ lý AI 24/7')],
      ['/gioi-thieu', expect.stringContaining('Về Tubu Tree & Hỗ trợ')],
      ['/cau-chuyen', expect.stringContaining('Câu chuyện thương hiệu')],
    ]);
    click(b);
    expect(panel.hasAttribute('hidden')).toBe(true);
  });

  it('chat và Trợ lý AI tắt: chỉ còn "Về Tubu Tree & Hỗ trợ" và "Câu chuyện thương hiệu"', async () => {
    const c = await mount();
    const panel = panelOf(c, openRow(c, 'Hỗ trợ'));
    expect(Array.from(panel.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual(['/gioi-thieu', '/cau-chuyen']);
  });

  it('có tin chưa đọc: dòng đóng có chấm support-unread-dot và tên đọc "Hỗ trợ, có tin mới"; mở ra thì chấm chuyển xuống dòng Chat', async () => {
    mocks.routes['/config/public'] = fullConfig;
    mocks.routes['/me/support-chat/summary'] = () => ({ unreadCount: 2 });
    const c = await mount();
    const b = accordion(c, 'Hỗ trợ')!;
    expect(b.getAttribute('aria-label')).toBe('Hỗ trợ, có tin mới');
    expect(b.querySelector('[data-testid="support-unread-dot"]')).not.toBeNull();
    click(b);
    expect(b.hasAttribute('aria-label')).toBe(false);
    expect(b.querySelector('[data-testid="support-unread-dot"]')).toBeNull();
    const chat = chatRow(c)!;
    expect(chat.getAttribute('aria-label')).toBe('Chat với Tubu Tree, có tin mới');
    expect(chat.querySelector('[data-testid="chat-unread-dot"]')).not.toBeNull();
  });

  it('không có tin chưa đọc hoặc chat tắt: không có chấm nào, tên đọc của dòng chỉ là chữ nhìn thấy', async () => {
    mocks.routes['/config/public'] = fullConfig;
    mocks.routes['/me/support-chat/summary'] = () => ({ unreadCount: 0 });
    const quiet = await mount();
    expect(accordion(quiet, 'Hỗ trợ')!.hasAttribute('aria-label')).toBe(false);
    expect(quiet.querySelector('[data-testid="support-unread-dot"]')).toBeNull();
    expect(quiet.querySelector('[data-testid="chat-unread-dot"]')).toBeNull();
    mocks.routes['/config/public'] = () => ({ ...fullConfig(), chat: { enabled: false } });
    mocks.routes['/me/support-chat/summary'] = () => ({ unreadCount: 5 });
    const off = await mount();
    expect(accordion(off, 'Hỗ trợ')!.hasAttribute('aria-label')).toBe(false);
    expect(off.querySelector('[data-testid="support-unread-dot"]')).toBeNull();
    expect(link(off, '/ho-tro/chat')).toBeNull();
  });
});

describe('hub /tai-khoan — dòng "Dành cho đối tác"', () => {
  const partnerHrefs = (c: HTMLElement) => Array.from(panelOf(c, openRow(c, 'Dành cho đối tác')).querySelectorAll('a')).map((a) => a.getAttribute('href'));

  it('khách thường (CUSTOMER) không có dòng; CTV và nhân viên có, mặc định đóng', async () => {
    expect(accordion(await mount(), 'Dành cho đối tác')).toBeNull();
    for (const role of ['AFFILIATE', 'STAFF']) {
      mocks.auth.user = { ...mocks.auth.user, role };
      const c = await mount();
      const b = accordion(c, 'Dành cho đối tác')!;
      expect(b).not.toBeNull();
      expect(b.getAttribute('aria-expanded')).toBe('false');
      expect(panelOf(c, b).hasAttribute('hidden')).toBe(true);
    }
  });

  it('CTV mở ra: Cộng tác viên, Học viện Tubu, Đại lý (chưa có hồ sơ); không có mục công việc', async () => {
    mocks.auth.user = { ...mocks.auth.user, role: 'AFFILIATE' };
    const c = await mount();
    expect(partnerHrefs(c)).toEqual(['/ctv', '/hoc-vien', '/dai-ly']);
    const panel = panelOf(c, accordion(c, 'Dành cho đối tác')!);
    expect(panel.hasAttribute('hidden')).toBe(false);
    expect(panel.textContent).toContain('Cộng tác viên');
    expect(panel.textContent).toContain('Học viện Tubu');
  });

  it('nhân viên mở ra: Học viện, Đại lý, Ca làm & chấm công, Lương của tôi; thêm Cộng tác viên khi /affiliate/me báo còn quyền CTV; không có Quản trị', async () => {
    mocks.auth.user = { ...mocks.auth.user, role: 'STAFF' };
    expect(partnerHrefs(await mount())).toEqual(['/hoc-vien', '/dai-ly', '/nhan-vien', '/nhan-vien/bang-luong']);
    mocks.routes['/affiliate/me'] = () => ({ isAffiliate: true });
    expect(partnerHrefs(await mount())).toEqual(['/ctv', '/hoc-vien', '/dai-ly', '/nhan-vien', '/nhan-vien/bang-luong']);
  });

  it('ADMIN mở ra: thêm Quản trị nhân sự ở cuối; nhân viên có điểm nhận hàng thêm "Nhận hàng tại điểm" trước Quản trị', async () => {
    mocks.auth.user = { ...mocks.auth.user, role: 'ADMIN' };
    expect(partnerHrefs(await mount())).toEqual(['/hoc-vien', '/dai-ly', '/nhan-vien', '/nhan-vien/bang-luong', '/admin?tab=staffRoster']);
    mocks.routes['/config/public'] = () => ({ waste: { enabled: true } });
    mocks.routes['/waste/desk/points'] = () => [{ id: 'p1', name: 'Kho Tubu HCMC', kind: 'WAREHOUSE' }];
    expect(partnerHrefs(await mount())).toEqual(['/hoc-vien', '/dai-ly', '/nhan-vien', '/nhan-vien/bang-luong', '/doi-rac/quay', '/admin?tab=staffRoster']);
  });

  it('khách thường có hồ sơ đại lý (đã duyệt hoặc chờ duyệt) hoặc sở hữu nhãn: có dòng, mở ra đúng mục', async () => {
    // Khách thường chưa rõ quyền CTV vẫn nhận lời mời mở gian hàng ở mục /ctv (ctvMenuEntry) nên mục này đứng đầu.
    mocks.routes['/dealer/me'] = () => ({ status: 'PENDING', isDealer: false });
    expect(partnerHrefs(await mount())).toEqual(['/ctv', '/dai-ly']);
    mocks.routes['/dealer/me'] = () => ({ status: 'NONE', isDealer: false });
    mocks.routes['/brand/owner/me'] = () => ({ id: 'b1', name: 'Nhãn A' });
    expect(partnerHrefs(await mount())).toEqual(['/ctv', '/dai-ly', '/chu-thuong-hieu']);
  });
});

describe('hub /tai-khoan — dòng Đổi rác theo cờ waste.enabled', () => {
  const recycle = (c: HTMLElement) => link(c, '/doi-rac');
  const openCountCalls = () => mocks.calls.filter((p) => p === '/waste/me/open-count');

  it('chương trình bật: "Đổi rác lấy quà" trỏ /doi-rac, không hỏi số yêu cầu mở', async () => {
    mocks.routes['/config/public'] = () => ({ waste: { enabled: true } });
    mocks.routes['/waste/me/open-count'] = () => ({ count: 3 });
    const row = recycle(await mount())!;
    expect(row.textContent).toContain('Đổi rác lấy quà');
    expect(row.textContent).toContain('Đổi bao bì lấy Điểm Xanh');
    expect(row.textContent).not.toContain('Yêu cầu của tôi');
    expect(openCountCalls()).toHaveLength(0);
  });

  it('chương trình tắt nhưng còn yêu cầu đang mở: dòng đổi thành "Yêu cầu của tôi" (vẫn trỏ /doi-rac)', async () => {
    mocks.routes['/config/public'] = () => ({ waste: { enabled: false } });
    mocks.routes['/waste/me/open-count'] = () => ({ count: 2 });
    const row = recycle(await mount())!;
    expect(row.textContent).toContain('Yêu cầu của tôi');
    expect(row.textContent).toContain('Chương trình đang tạm dừng, xem yêu cầu còn mở');
    expect(row.textContent).not.toContain('Đổi rác lấy quà');
    expect(openCountCalls()).toHaveLength(1);
  });

  it('chương trình tắt và không còn yêu cầu mở (0, API cũ 404): không có dòng Đổi rác', async () => {
    mocks.routes['/config/public'] = () => ({ waste: { enabled: false } });
    mocks.routes['/waste/me/open-count'] = () => ({ count: 0 });
    expect(recycle(await mount())).toBeNull();
    mocks.routes['/waste/me/open-count'] = () => {
      throw new ApiError('Không tìm thấy', 404);
    };
    const c = await mount();
    expect(recycle(c)).toBeNull();
    expect(c.textContent).not.toContain('Đổi rác lấy quà');
    expect(c.textContent).not.toContain('Yêu cầu của tôi');
  });
});

describe('hub /tai-khoan — hàng huy hiệu (cờ engagement.badges_enabled)', () => {
  it('cờ bật: hàng huy hiệu thay dòng Câu chuyện thương hiệu; chạm huy hiệu chưa đạt thì báo điều kiện', async () => {
    mocks.routes['/game/badges'] = () => ({ enabled: true, badges: [{ id: 'FIRST_ORDER', earned: true, earnedAt: '2026-11-17T00:00:00.000Z' }] });
    const c = await mount();
    const row = c.querySelector('[data-testid="badge-row"]')!;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain('1/8');
    const chips = Array.from(row.querySelectorAll('button'));
    expect(chips).toHaveLength(8);
    expect(chips[0]!.getAttribute('aria-label')).toBe('Đơn đầu tiên, đã đạt');
    expect(link(c, '/cau-chuyen')).toBeNull();
    click(chips[1]!);
    const statuses = Array.from(document.body.querySelectorAll('[role="status"]')).map((n) => n.textContent);
    expect(statuses).toContain(chips[1]!.getAttribute('aria-label')!.split('. ').slice(1).join('. '));
  });

  it('cờ tắt hoặc API cũ: không có hàng huy hiệu, dòng Câu chuyện thương hiệu còn', async () => {
    mocks.routes['/game/badges'] = () => ({ enabled: false, badges: [] });
    const c = await mount();
    expect(mocks.calls).toContain('/game/badges');
    expect(c.querySelector('[data-testid="badge-row"]')).toBeNull();
    expect(link(c, '/cau-chuyen')).not.toBeNull();
  });
});

describe('hub /tai-khoan — R35: lối vào Tích điểm đơn sàn', () => {
  it('cờ bật: một dòng ngay dưới hai số dư dẫn tới /quet-ma, có phụ đề ba sàn, đủ 44px', async () => {
    mocks.routes['/config/public'] = () => ({ loyalty: { marketplaceClaimEnabled: true } });
    const c = await mount();
    const rows = c.querySelectorAll<HTMLAnchorElement>('[data-testid="marketplace-scan-entry"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.getAttribute('href')).toBe('/quet-ma');
    expect(rows[0]!.textContent).toContain('Quét mã vận đơn Shopee, Lazada, TikTok để nhận Điểm Xanh');
    expect(rows[0]!.className).toContain('min-h-11');
    const statsGrid = link(c, '/tai-khoan/diem-xanh')!.parentElement!;
    expect(statsGrid.nextElementSibling?.contains(rows[0]!)).toBe(true);
  });

  it('cờ tắt, cờ gõ nhầm hay route chưa sẵn sàng: không có dòng', async () => {
    for (const cfg of [{ loyalty: { marketplaceClaimEnabled: false } }, { loyalty: { marketplaceClaimEnabled: 'true' } }, {}]) {
      mocks.routes['/config/public'] = () => cfg;
      const c = await mount();
      expect(c.querySelector('[data-testid="marketplace-scan-entry"]')).toBeNull();
      mounted.forEach((m) => m.unmount());
      mounted = [];
    }
    mocks.routes['/config/public'] = () => ({ loyalty: { marketplaceClaimEnabled: true } });
    mocks.notReady = new Set(['/quet-ma']);
    const c = await mount();
    expect(c.querySelector('[data-testid="marketplace-scan-entry"]')).toBeNull();
  });
});
