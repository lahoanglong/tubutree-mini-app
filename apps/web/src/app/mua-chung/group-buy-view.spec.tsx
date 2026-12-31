// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { headingProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { formatVnd } from '@/lib/format-vnd';
import { ApiError, NetworkError } from '@/lib/client-api';

// Cùng ý nghĩa group-buy.tsx của Mini App: danh sách nhóm, nhóm được mời, tham gia cần đăng nhập, chia sẻ có ref, nút theo trạng thái.

const mocks = vi.hoisted(() => ({
  phase: 'authenticated' as 'authenticated' | 'guest' | 'loading' | 'unavailable',
  user: null as { referralCode?: string } | null,
  push: vi.fn(),
  retrySession: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  share: vi.fn(),
  list: [] as unknown[],
  one: null as unknown,
  oneError: false as false | Error,
  flash: [] as unknown[],
  offer: null as null | { amount: number; minOrder: number },
}));
vi.mock('@/lib/use-welcome-offer', () => ({ useWelcomeOffer: () => mocks.offer }));
vi.mock('@/lib/use-flash-sales', () => ({ useActiveFlashSales: () => mocks.flash }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: mocks.user, retrySession: mocks.retrySession }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/mua-chung' }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/shop-client')>()), getCart: async () => ({ itemCount: 3 }) }));
vi.mock('@/lib/platform-bridge', () => ({ platformBridge: { share: mocks.share } }));

import { GroupBuyView } from './group-buy-view';
import { captureUnhandledRejections } from '@/test-utils/unhandled';

const HOUR = 3600 * 1000;
const GROUP = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  product: { name: `Sản phẩm ${id}`, slug: `sp-${id}`, thumbnail: `https://img.test/${id}.jpg` },
  targetSize: 5,
  currentSize: 2,
  unitPrice: 80_000,
  basePrice: 100_000,
  discountPct: 20,
  status: 'OPEN',
  expiresAt: new Date(Date.now() + 2.5 * HOUR).toISOString(),
  joined: false,
  isOwner: false,
  ...over,
});

let mounted: Rendered[] = [];
const mount = async (invitedId?: string) => {
  const r = render(<GroupBuyView invitedId={invitedId} />);
  mounted.push(r);
  await flush(5);
  return r.container;
};
const btn = (c: HTMLElement, name: string | RegExp) =>
  Array.from(c.querySelectorAll('button')).find((b) => {
    const t = (b.getAttribute('aria-label') ?? b.textContent ?? '').trim();
    return typeof name === 'string' ? t === name : name.test(t);
  });

beforeEach(() => {
  mocks.flash = [];
  mocks.offer = null;
  mocks.phase = 'authenticated';
  mocks.user = null;
  mocks.list = [GROUP('a'), GROUP('b', { joined: true })];
  mocks.one = null;
  mocks.oneError = false;
  mocks.push.mockReset();
  mocks.retrySession.mockReset();
  mocks.share.mockReset().mockResolvedValue('shared');
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/group-buy') return mocks.list;
    if (mocks.oneError) throw mocks.oneError;
    return mocks.one;
  });
  mocks.post.mockReset().mockResolvedValue({ joined: true, currentSize: 3, status: 'OPEN' });
});
describe('lời báo vừa mở nhóm (?moi=1)', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('có cờ → hiện lời báo như Mini App rồi gỡ cờ khỏi địa chỉ, giữ tham số khác', async () => {
    window.history.replaceState(null, '', '/mua-chung/g1?ref=A&moi=1');
    mocks.one = GROUP('g1', { isOwner: true, joined: true });
    const c = await mount('g1');
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã mở nhóm mua chung! Rủ bạn bè tham gia nhé');
    expect(window.location.search).toBe('?ref=A');
  });

  it('không có cờ → không có lời báo', async () => {
    mocks.one = GROUP('g1', { isOwner: true, joined: true });
    const c = await mount('g1');
    expect(c.querySelector('[role="status"]')).toBeNull();
  });
});

afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/mua-chung — danh sách nhóm', () => {
  it('hiện tên, giá nhóm, giá gốc, % giảm, số người và thời hạn của từng nhóm', async () => {
    const c = await mount();
    expect(c.querySelector('h1')?.textContent).toBe('Mua chung giá tốt');
    expect(c.textContent).toContain('Đủ nhóm, ai cũng có mã giảm giá');
    expect(c.textContent).toContain('Sản phẩm a');
    expect(c.textContent).toContain(formatVnd(80_000));
    expect(c.textContent).toContain(formatVnd(100_000));
    expect(c.textContent).toContain('−20%');
    // Còn dưới 24 giờ: đồng hồ sống (role=timer), tên đọc theo phút.
    const timers = Array.from(c.querySelectorAll('[role="timer"]'));
    expect(timers).toHaveLength(2);
    for (const t of timers) expect(t.getAttribute('aria-label')).toMatch(/^Kết thúc sau 2 giờ (29|30) phút$/);
    expect(c.textContent).toContain('2/5 người · còn');
    expect(mocks.get).toHaveBeenCalledWith('/group-buy');
  });

  it.each([
    ['danh sách nhóm', undefined, '/uu-dai'],
    ['trang mời', 'a', '/mua-chung'],
  ])('%s: không có hàng tab, nút lùi về trang cha', async (_ten, invitedId, parent) => {
    const c = await mount(invitedId);
    expect(c.querySelectorAll('nav, [role="tablist"]')).toHaveLength(0);
    expect(c.querySelector('header')!.getAttribute('data-back-href')).toBe(parent);
    expect(c.querySelector('header a[aria-label="Quay lại"]')!.getAttribute('href')).toBe(parent);
  });

  it('đầu trang có nút Giỏ 44×44 cho điện thoại kèm số lượng (một chạm vào /gio-hang), ẩn từ md', async () => {
    const c = await mount();
    const cart = c.querySelector<HTMLAnchorElement>('header a[href="/gio-hang"]')!;
    expect(cart.getAttribute('aria-label')).toBe('Giỏ hàng, 3 sản phẩm');
    expect(cart.className).toContain('h-11');
    expect(cart.className).toContain('w-11');
    expect(cart.className).toContain('md:hidden');
    expect(cart.textContent).toContain('3');
  });

  it('lưới nhóm có cột co được (minmax(0,1fr)) để tên dài cắt bằng dấu ba chấm thay vì đẩy trang tràn ngang ở 320px', async () => {
    mocks.list = [GROUP('g1', { product: { name: 'Một sản phẩm có tên rất dài '.repeat(4), slug: 'sp', thumbnail: null } })];
    const c = await mount();
    // Mini App: thẻ không viền, chữ body-sm/caption (lớn hơn text-sm/xs cũ).
    const article = c.querySelector('article')!;
    expect(article.className).toContain('max-md:border-0');
    expect(article.className).toContain('max-md:[box-shadow:var(--elevation-1)]');
    expect(c.querySelector('article a span.font-semibold')!.className).toContain('max-md:text-[length:var(--type-body-sm-size)]');
    const grid = c.querySelector('article')?.parentElement;
    expect(grid?.className).toContain('grid-cols-[minmax(0,1fr)]');
  });

  it('bấm ảnh/tên sản phẩm mở trang sản phẩm web', async () => {
    const c = await mount();
    expect(c.querySelector('a[href="/san-pham/sp-a"]')).not.toBeNull();
  });

  it('nói rõ cơ chế: đủ người thì nhận mã giảm theo % của nhóm (mã giảm % trên biến thể khách mua, không phải số tiền cố định)', async () => {
    const c = await mount();
    expect(c.textContent).toContain(`Đủ nhóm: mỗi người nhận mã giảm giá 20% cho đơn từ ${formatVnd(80_000)}`);
    expect(c.textContent).not.toContain(`mã giảm ${formatVnd(20_000)}`);
  });

  it('E-100: "Còn thiếu N người" là dòng riêng, tách khỏi điều nhận được khi đủ nhóm; người đã trong nhóm có dòng trạng thái riêng nên không lặp', async () => {
    const c = await mount();
    // Nhóm a chưa tham gia (2/5), nhóm b đã tham gia.
    expect(c.textContent!.match(/Còn thiếu 3 người/g)).toHaveLength(1);
    expect(c.textContent).toContain('Bạn đã ở trong nhóm · cần thêm 3 người');
  });

  it('Q18: đơn từ ghi đúng đơn tối thiểu của mã (minOrder) khi API trả, thiếu thì dùng giá nhóm', async () => {
    mocks.list = [GROUP('a', { unitPrice: 365_500, basePrice: 430_000, minOrder: 102_000, discountPct: 15 })];
    const c = await mount();
    expect(c.textContent).toContain(`Đủ nhóm: mỗi người nhận mã giảm giá 15% cho đơn từ ${formatVnd(102_000)}`);
    expect(c.textContent).not.toContain(`dùng cho đơn từ ${formatVnd(365_500)}`);
  });

  it('% lấy từ discountPct của nhóm, không tính lại từ basePrice - unitPrice', async () => {
    mocks.list = [GROUP('a', { discountPct: 15, basePrice: 100_000, unitPrice: 80_000 })];
    const c = await mount();
    expect(c.textContent).toContain('mỗi người nhận mã giảm giá 15%');
    expect(c.textContent).not.toContain('mã giảm 20%');
  });

  it('thời hạn: dưới 24 giờ là đồng hồ sống, từ 24 giờ "còn N ngày", quá hạn thì "đã hết hạn"', async () => {
    mocks.list = [
      GROUP('m', { expiresAt: new Date(Date.now() + 30.5 * 60_000).toISOString() }),
      GROUP('d', { expiresAt: new Date(Date.now() + 49 * HOUR).toISOString() }),
      GROUP('x', { expiresAt: new Date(Date.now() - 1000).toISOString(), status: 'FAILED' }),
    ];
    const c = await mount();
    expect(c.querySelector('[role="timer"]')?.getAttribute('aria-label')).toBe('Kết thúc sau 30 phút');
    expect(c.textContent).toContain('còn 2 ngày');
    expect(c.textContent).toContain('đã hết hạn');
  });

  it('chưa có nhóm nào: trạng thái trống, "Khám phá sản phẩm" sang /san-pham', async () => {
    mocks.list = [];
    const c = await mount();
    expect(c.textContent).toContain('Chưa có nhóm mua chung nào');
    expect(c.querySelector('a[href="/san-pham"]')?.textContent).toBe('Khám phá sản phẩm');
  });

  it('lỗi tải: báo lỗi và Thử lại tải lại', async () => {
    mocks.get.mockRejectedValueOnce(new Error('boom'));
    const c = await mount();
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    click(btn(c, 'Thử lại')!);
    await flush(4);
    expect(c.textContent).toContain('Sản phẩm a');
  });
});

describe('/mua-chung — tham gia', () => {
  it('đã đăng nhập, chưa tham gia: gửi POST /group-buy/:id/join, báo đã tham gia rồi tải lại danh sách', async () => {
    const c = await mount();
    click(btn(c, 'Tham gia mua chung (−20%)')!);
    await flush(5);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith('/group-buy/a/join');
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Đã tham gia nhóm');
    expect(mocks.get.mock.calls.filter((x) => x[0] === '/group-buy').length).toBeGreaterThanOrEqual(2);
  });

  it('nhóm đủ người sau khi tham gia: báo mã giảm giá đã vào ví', async () => {
    mocks.post.mockResolvedValue({ joined: true, currentSize: 5, status: 'SUCCESS' });
    const c = await mount();
    click(btn(c, /^Tham gia mua chung/)!);
    await flush(5);
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Nhóm đã đủ người! Mã giảm giá đã vào ví của bạn.');
  });

  it('tham gia lỗi: hiện thông báo lỗi và không tải lại danh sách', async () => {
    mocks.post.mockRejectedValue(new Error('Nhóm đã đủ người'));
    const c = await mount();
    const before = mocks.get.mock.calls.length;
    click(btn(c, /^Tham gia mua chung/)!);
    await flush(5);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Nhóm đã đủ người');
    expect(mocks.get.mock.calls.length).toBe(before);
  });

  it('đã tham gia: chữ trạng thái kèm số người còn thiếu, không còn nút "Đã tham gia" bị khoá', async () => {
    const c = await mount();
    expect(btn(c, 'Đã tham gia')).toBeUndefined();
    expect(c.textContent).toMatch(/Bạn đã ở trong nhóm · cần thêm \d+ người/);
    expect(btn(c, 'Mời bạn bè')).toBeDefined();
  });

  it('B-72: ghi giá nhóm và giá mua một mình, không gạch giá', async () => {
    mocks.list = [GROUP('a', { unitPrice: 102_000, basePrice: 120_000, discountPct: 15 })];
    const c = await mount();
    expect(c.textContent).toContain(`Giá nhóm ${formatVnd(102_000)}`);
    expect(c.textContent).toContain(`Mua một mình ${formatVnd(120_000)}`);
    expect(c.querySelector('.line-through')).toBeNull();
  });

  it('B-72: Giờ vàng của phân loại giá nhóm dựa trên, còn đắt hơn giá nhóm: "Mua một mình" theo giá Giờ vàng hiện nay, không theo giá lưu', async () => {
    mocks.list = [GROUP('a', { unitPrice: 85_000, basePrice: 120_000, variationId: 'v1' })];
    mocks.flash = [{ itemId: 'f', variationId: 'v1', productSlug: 'sp-a', flashPrice: 90_000, retailPrice: 120_000, salePrice: null, endAt: new Date(Date.now() + 3_600_000).toISOString() }];
    const c = await mount();
    expect(c.textContent).toContain(`Mua một mình ${formatVnd(90_000)}`);
    expect(c.textContent).not.toContain(`Mua một mình ${formatVnd(120_000)}`);
  });

  it('B-72: Giờ vàng rẻ hơn cả giá nhóm: không còn nhãn "Mua một mình", ghi "Giờ vàng đang rẻ hơn"; suất của phân loại khác không tính', async () => {
    mocks.list = [GROUP('a', { unitPrice: 102_000, basePrice: 120_000, variationId: 'v1' })];
    mocks.flash = [{ itemId: 'f', variationId: 'v1', productSlug: 'sp-a', flashPrice: 90_000, retailPrice: 120_000, salePrice: null, endAt: new Date(Date.now() + 3_600_000).toISOString() }];
    const c = await mount();
    expect(c.textContent).toContain(`Giờ vàng đang rẻ hơn: ${formatVnd(90_000)}`);
    expect(c.textContent).not.toContain('Mua một mình');
    mocks.flash = [{ ...({ itemId: 'f', variationId: 'v1', productSlug: 'sp-a', flashPrice: 90_000, retailPrice: 120_000, salePrice: null, endAt: new Date(Date.now() + 3_600_000).toISOString() }), variationId: 'v-khac' }];
    mounted.forEach((m) => m.unmount());
    mounted = [];
    const c2 = await mount();
    expect(c2.textContent).toContain(`Mua một mình ${formatVnd(120_000)}`);
  });

  it('đang gửi tham gia: bấm lại không gửi thêm', async () => {
    let release!: (v: unknown) => void;
    mocks.post.mockReturnValue(new Promise((r) => (release = r)));
    const c = await mount();
    click(btn(c, /^Tham gia mua chung/)!);
    await flush(2);
    click(btn(c, /^Tham gia mua chung|Đang gửi/)!);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    release({ joined: true, currentSize: 3, status: 'OPEN' });
    await flush(3);
  });

  it('khách chưa đăng nhập: cả màn một nút Đăng nhập, món vẫn có "Mở nhóm ngay" và nhớ món đã chọn qua đăng nhập', async () => {
    mocks.phase = 'guest';
    mocks.list = [];
    mocks.get.mockImplementation(async (path: string) =>
      path === '/group-buy'
        ? mocks.list
        : { data: [{ id: 'p1', slug: 'p1', name: 'Món một', thumbnail: null, basePrice: 10_000, salePrice: null, inStock: true }], meta: { page: 1, limit: 8, total: 1 } },
    );
    const c = await mount();
    await flush(4);
    const shelf = c.querySelector('[data-testid="group-buy-starter-shelf"]')!;
    expect(shelf.textContent).toContain('Món một');
    const logins = Array.from(c.querySelectorAll('a, button')).filter((e) => /Đăng nhập/.test(e.textContent ?? ''));
    expect(logins.map((e) => e.textContent)).toEqual(['Đăng nhập']);
    expect(logins[0]!.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fmua-chung');
    click(btn(c, /Mở nhóm ngay cho Món một/)!);
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fmua-chung');
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('khách chưa đăng nhập: khung chờ kệ món chừa chỗ cho nút như kệ thật', async () => {
    mocks.phase = 'guest';
    mocks.list = [];
    mocks.get.mockImplementation((path: string) => (path === '/group-buy' ? Promise.resolve(mocks.list) : new Promise(() => {})));
    const c = await mount();
    const items = Array.from(c.querySelectorAll('[data-testid="group-buy-starter-shelf-loading"] > div:last-child > div'));
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((el) => el.children.length === 2)).toBe(true);
  });

  it('khách chưa đăng nhập: nút "Tham gia" sang đăng nhập rồi quay lại, không gửi tham gia (kể cả nhóm joined)', async () => {
    mocks.phase = 'guest';
    mocks.list = [GROUP('a'), GROUP('b', { joined: true })];
    const c = await mount();
    const buttons = Array.from(c.querySelectorAll('button')).filter((b) => /^Tham gia mua chung/.test(b.textContent ?? ''));
    expect(buttons).toHaveLength(2);
    expect(buttons.every((b) => !b.disabled)).toBe(true);
    click(buttons[0]!);
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fmua-chung');
    expect(mocks.post).not.toHaveBeenCalled();
    expect(btn(c, 'Mời bạn bè')).toBeUndefined();
  });

  it('khách mở link nhóm: quay lại đúng /mua-chung/:id sau đăng nhập', async () => {
    mocks.phase = 'guest';
    const c = await mount('g 1');
    click(btn(c, /^(Đăng nhập để tham gia|Tham gia mua chung)/)!);
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fmua-chung%2Fg%201');
  });
});

describe('/mua-chung — nhóm của mình và mời bạn', () => {
  it('người mở nhóm thấy chữ trạng thái thay vì "Tham gia", nút chính là mời bạn', async () => {
    mocks.list = [GROUP('mine', { joined: true, isOwner: true })];
    const c = await mount();
    expect(btn(c, 'Nhóm của bạn')).toBeUndefined();
    expect(c.textContent).toContain('Bạn đã ở trong nhóm');
    expect(btn(c, /^Tham gia mua chung/)).toBeUndefined();
    expect(btn(c, 'Mời bạn bè')).toBeDefined();
  });

  it('"Mời bạn bè" chia sẻ đường dẫn thẳng tới nhóm web, có tiêu đề và nội dung nêu số người còn thiếu', async () => {
    mocks.list = [GROUP('mine', { joined: true, isOwner: true })];
    const c = await mount();
    click(btn(c, 'Mời bạn bè')!);
    await flush(2);
    expect(mocks.share).toHaveBeenCalledTimes(1);
    expect(mocks.share).toHaveBeenCalledWith({
      title: 'Mua chung Sản phẩm mine giảm 20%',
      text: 'Tubu Tree tặng khách mới mã giảm giá cho đơn đầu. Còn thiếu 3 người nữa là đủ nhóm, vào tham gia cùng mình nhé',
      path: '/mua-chung/mine',
    });
  });

  it('có mã chào mừng thật: lời mời nhóm mở bằng đúng ưu đãi đó', async () => {
    mocks.offer = { amount: 30000, minOrder: 199000 };
    mocks.list = [GROUP('mine', { joined: true, isOwner: true })];
    const c = await mount();
    click(btn(c, 'Mời bạn bè')!);
    await flush(2);
    expect(mocks.share.mock.calls[0]![0].text).toBe('Tubu Tree tặng khách mới mã 30.000đ cho đơn đầu từ 199k. Còn thiếu 3 người nữa là đủ nhóm, vào tham gia cùng mình nhé');
  });

  it('người chia sẻ có mã giới thiệu: đường dẫn mang ?ref=', async () => {
    mocks.user = { referralCode: 'ABCD1234' };
    mocks.list = [GROUP('mine', { joined: true, isOwner: true })];
    const c = await mount();
    click(btn(c, 'Mời bạn bè')!);
    await flush(2);
    expect(mocks.share.mock.calls[0]![0].path).toBe('/mua-chung/mine?ref=ABCD1234');
  });

  it('kết quả chia sẻ: khách đóng hộp thì im; thất bại thì dòng lỗi cố định nói chép tay; chép link (máy tính không có hộp chia sẻ) thì thông báo nổi và gỡ dòng lỗi cũ', async () => {
    mocks.list = [GROUP('mine', { joined: true, isOwner: true })];
    const c = await mount();
    // Thông báo nổi đưa ra body (portal), không phải dòng chữ dưới đầu trang.
    const toast = () => Array.from(document.body.querySelectorAll<HTMLElement>('[role="status"]')).find((el) => !c.contains(el) && el.textContent);
    mocks.share.mockResolvedValueOnce('cancelled');
    click(btn(c, 'Mời bạn bè')!);
    await flush(3);
    expect(toast()).toBeUndefined();
    expect(c.querySelector('[role="alert"]')).toBeNull();

    mocks.share.mockResolvedValueOnce('failed');
    click(btn(c, 'Mời bạn bè')!);
    await flush(3);
    expect(c.querySelector('p[role="alert"]')?.textContent).toBe('Không sao chép được. Bạn chép liên kết trên thanh địa chỉ nhé.');
    expect(toast()).toBeUndefined();

    mocks.share.mockResolvedValueOnce('copied');
    click(btn(c, 'Mời bạn bè')!);
    await flush(3);
    expect(toast()?.textContent).toBe('Đã sao chép link mời mua chung');
    expect(c.querySelector('p[role="alert"]')).toBeNull();
    expect(c.querySelector('p[role="status"]')).toBeNull();
  });

  it('bấm Mời không xoá lời báo khác đang hiện (vừa tham gia nhóm)', async () => {
    mocks.list = [GROUP('a'), GROUP('mine', { joined: true, isOwner: true })];
    const c = await mount();
    click(btn(c, 'Tham gia mua chung (−20%)')!);
    await flush(5);
    expect(c.querySelector('p[role="status"]')?.textContent).toBe('Đã tham gia nhóm');
    mocks.share.mockResolvedValueOnce('cancelled');
    click(btn(c, 'Mời bạn bè')!);
    await flush(3);
    expect(c.querySelector('p[role="status"]')?.textContent).toBe('Đã tham gia nhóm');
  });

  it('thành viên (không phải người mở) cũng mời được; nhóm chưa tham gia thì không có nút mời; nhóm đã đóng không có nút mời', async () => {
    const c = await mount();
    expect(Array.from(c.querySelectorAll('button')).filter((b) => b.textContent === 'Mời bạn bè')).toHaveLength(1);
    mounted.pop()!.unmount();
    mocks.list = [GROUP('done', { joined: true, status: 'SUCCESS' })];
    const c2 = await mount();
    expect(btn(c2, 'Mời bạn bè')).toBeUndefined();
  });
});

describe('/mua-chung/[id] — nhóm được mời', () => {
  it('nhóm được mời hiện đầu danh sách, không lặp ở danh sách chung, có biểu ngữ mời', async () => {
    mocks.one = GROUP('b');
    mocks.list = [GROUP('a'), GROUP('b')];
    const c = await mount('b');
    expect(c.textContent).toContain('Bạn được mời vào nhóm này');
    const names = Array.from(c.querySelectorAll('a[href^="/san-pham/"]'))
      .map((a) => a.getAttribute('href'))
      .filter((h, i, all) => all.indexOf(h) === i);
    expect(names).toEqual(['/san-pham/sp-b', '/san-pham/sp-a']);
    expect(mocks.get).toHaveBeenCalledWith('/group-buy/b');
  });

  it('nhóm của chính mình không có biểu ngữ mời', async () => {
    mocks.one = GROUP('mine', { joined: true, isOwner: true });
    mocks.list = [];
    const c = await mount('mine');
    expect(c.textContent).toContain('Bạn đã ở trong nhóm');
    expect(c.textContent).not.toContain('Bạn được mời vào nhóm này');
  });

  it('link tới nhóm đã hết hạn: báo nhóm đã đóng và không cho tham gia', async () => {
    mocks.one = GROUP('old', { status: 'FAILED' });
    mocks.list = [];
    const c = await mount('old');
    expect(c.querySelector('article')!.textContent).toContain('Nhóm đã hết hạn');
    expect(c.querySelector('article button')).toBeNull();
  });

  it('E-44: khách chưa đăng nhập mở link mời vẫn thấy nhóm được mời đầu danh sách, kèm "Đăng nhập để tham gia"', async () => {
    mocks.phase = 'guest';
    mocks.one = GROUP('b');
    mocks.list = [GROUP('a')];
    const c = await mount('b');
    expect(mocks.get).toHaveBeenCalledWith('/group-buy/b');
    expect(c.textContent).toContain('Bạn được mời vào nhóm này');
    expect(c.textContent).toContain('Sản phẩm b');
    const first = c.querySelector('article')!;
    expect(first.textContent).toContain('Sản phẩm b');
    expect(Array.from(first.querySelectorAll('button')).map((b) => b.textContent)).toContain('Đăng nhập để tham gia');
    click(btn(first as HTMLElement, 'Đăng nhập để tham gia')!);
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fmua-chung%2Fb');
  });

  it('E-44: khách xem nhóm đã đủ người thì không thấy mã giảm dù dữ liệu có couponCode', async () => {
    mocks.phase = 'guest';
    mocks.one = GROUP('b', { status: 'SUCCESS', currentSize: 5, joined: true, couponCode: 'GBUY-LO-RA' });
    mocks.list = [];
    const c = await mount('b');
    expect(c.textContent).toContain('Sản phẩm b');
    expect(c.textContent).not.toContain('GBUY-LO-RA');
  });

  it('E-44: link mời không tìm thấy nhóm (404) thì vẫn hiện danh sách chung, không vỡ trang', async () => {
    mocks.phase = 'guest';
    mocks.oneError = new ApiError('Không tìm thấy nhóm', 404);
    const c = await mount('zzz');
    expect(c.textContent).toContain('Sản phẩm a');
    expect(c.textContent).not.toContain('Bạn được mời vào nhóm này');
  });

  it('link mời hết hạn/sai: báo nhóm không còn, kể cả khi danh sách chung có nhóm khác', async () => {
    mocks.phase = 'guest';
    mocks.oneError = new ApiError('Không tìm thấy nhóm', 404);
    const c = await mount('zzz');
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Nhóm này không còn hoặc đã đóng');
    expect(c.textContent).toContain('Sản phẩm a');
  });

  it('link mời gặp lỗi mạng/5xx: KHÔNG kết luận nhóm đã đóng, hiện lỗi tải kèm nút Thử lại', async () => {
    mocks.phase = 'guest';
    mocks.oneError = new ApiError('Máy chủ lỗi', 503);
    const c = await mount('zzz');
    expect(c.textContent).not.toContain('không còn hoặc đã đóng');
    const retry = Array.from(c.querySelectorAll('button')).filter((b) => b.textContent === 'Thử lại');
    expect(retry.length).toBeGreaterThanOrEqual(1);
  });

  it('link mời lỗi 503: khối lỗi có tiêu đề riêng; bấm Thử lại gọi lại GET /group-buy/<mã> rồi thẻ nhóm hiện kèm "Bạn được mời vào nhóm này" (C20)', async () => {
    mocks.phase = 'guest';
    mocks.oneError = new ApiError('Máy chủ lỗi', 503);
    const c = await mount('zzz');
    expect(c.textContent).toContain('Chưa tải được nhóm bạn được mời');
    expect(c.textContent).not.toContain('Bạn được mời vào nhóm này');
    const before = mocks.get.mock.calls.filter((a) => a[0] === '/group-buy/zzz').length;
    mocks.oneError = false;
    mocks.one = GROUP('zzz');
    const retry = Array.from(c.querySelectorAll('button')).find((b) => b.textContent === 'Thử lại')!;
    click(retry);
    await flush(5);
    expect(mocks.get.mock.calls.filter((a) => a[0] === '/group-buy/zzz').length).toBe(before + 1);
    expect(c.textContent).toContain('Bạn được mời vào nhóm này');
    expect(c.textContent).toContain('Sản phẩm zzz');
    expect(c.textContent).not.toContain('Chưa tải được nhóm bạn được mời');
  });

  it('link mời gặp NetworkError (mất mạng/hết giờ, không có status): KHÔNG hiện "không còn hoặc đã đóng", hiện lỗi tải kèm Thử lại (C20)', async () => {
    mocks.phase = 'guest';
    for (const timedOut of [false, true]) {
      mocks.oneError = new NetworkError(timedOut);
      const c = await mount(`net${timedOut ? 't' : 'f'}`);
      expect(c.textContent).not.toContain('không còn hoặc đã đóng');
      expect(c.textContent).toContain('Chưa tải được nhóm bạn được mời');
      expect(Array.from(c.querySelectorAll('button')).some((b) => b.textContent === 'Thử lại')).toBe(true);
    }
  });

  it('link mời trả 410/400: báo nhóm không còn', async () => {
    mocks.phase = 'guest';
    for (const status of [410, 400]) {
      mocks.oneError = new ApiError('x', status);
      const c = await mount(`zzz${status}`);
      expect(c.querySelector('[role="alert"]')?.textContent).toContain('Nhóm này không còn hoặc đã đóng');
    }
  });

  it('link mời hết hạn và danh sách chung trống: vẫn báo nhóm không còn, không chỉ "Chưa có nhóm mua chung nào"', async () => {
    mocks.phase = 'guest';
    mocks.list = [];
    mocks.oneError = new ApiError('Không tìm thấy nhóm', 404);
    const c = await mount('zzz');
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Nhóm này không còn hoặc đã đóng');
  });

  it('nhóm của mình đã đủ người: mục riêng, hiện mã giảm và nút mua ngay sang trang sản phẩm', async () => {
    mocks.list = [GROUP('a'), GROUP('done', { joined: true, isOwner: true, status: 'SUCCESS', currentSize: 5, couponCode: 'GBUY-DONE-ME' })];
    const c = await mount();
    expect(Array.from(c.querySelectorAll('h2')).map((h) => h.textContent)).toContain('Nhóm đã đủ người của bạn');
    expect(c.textContent).toContain('GBUY-DONE-ME');
    expect(c.textContent).toContain('5/5 người · đã đủ nhóm');
    const buy = Array.from(c.querySelectorAll('a')).find((a) => a.textContent === 'Mua ngay với mã giảm giá 20%');
    // Mã đi theo link để trang sản phẩm áp vào giỏ sau khi thêm giỏ.
    expect(buy?.getAttribute('href')).toBe('/san-pham/sp-done?ma=GBUY-DONE-ME');
    expect(c.querySelector('a[href="/san-pham/sp-done"]')).not.toBeNull();
    expect(btn(c, 'Nhóm đã đủ người')).toBeUndefined();
  });

  it('E-9: nhóm đủ người mà API chưa trả mã thì nút mua ngay về trang sản phẩm trơn, không có ?ma=', async () => {
    mocks.list = [GROUP('done', { joined: true, status: 'SUCCESS', currentSize: 5 })];
    const c = await mount();
    const buy = Array.from(c.querySelectorAll('a')).find((a) => a.textContent === 'Mua ngay với mã giảm giá 20%');
    expect(buy?.getAttribute('href')).toBe('/san-pham/sp-done');
  });
});

describe('/mua-chung — cấu trúc và trợ năng', () => {
  it('một h1 ở mọi trạng thái, thanh tiến độ đúng phần trăm, điều khiển có tên, vùng chạm đủ 44px', async () => {
    const c = await mount();
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
    expect(c.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('2');
    expect(c.querySelector('[role="progressbar"]')?.getAttribute('aria-valuemax')).toBe('5');
  });

  it('nhóm không có chỉ tiêu thì thanh tiến độ 0%', async () => {
    mocks.list = [GROUP('z', { targetSize: 0, currentSize: 0 })];
    const c = await mount();
    expect(c.querySelector<HTMLElement>('[data-testid="progress-fill"]')?.style.width).toBe('0%');
  });

  it('đang tải và lỗi vẫn có đúng một h1', async () => {
    const r = render(<GroupBuyView />);
    mounted.push(r);
    expect(r.container.querySelectorAll('h1')).toHaveLength(1);
  });

  it('R-103: ảnh và tên gộp một liên kết cao từ 44px (min-h-14), không có ảnh thì vẫn một liên kết có tên sản phẩm', async () => {
    mocks.list = [GROUP('n', { product: { name: 'Không ảnh', slug: 'khong-anh', thumbnail: null } })];
    const c = await mount();
    const links = c.querySelectorAll('a[href="/san-pham/khong-anh"]');
    expect(links).toHaveLength(1);
    expect(links[0]!.className).toContain('min-h-14');
    expect(links[0]!.textContent).toContain('Không ảnh');
  });
});

describe('/mua-chung — khoá chạm đúp', () => {
  const gate = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  };
  const tapTogether = async (...els: HTMLElement[]) => {
    await act(async () => {
      for (const e of els) e.click();
    });
  };
  const joins = (id?: string) => mocks.post.mock.calls.filter((x) => (id ? x[0] === `/group-buy/${id}/join` : String(x[0]).endsWith('/join')));
  const listGets = () => mocks.get.mock.calls.filter((x) => x[0] === '/group-buy').length;

  it('tham gia: hai cú chạm cùng khung hình chỉ POST một lần; nút báo aria-busy/aria-disabled, không disabled', async () => {
    const g = gate<unknown>();
    mocks.post.mockReturnValue(g.promise);
    const c = await mount();
    const b = btn(c, /^Tham gia mua chung/)!;
    await tapTogether(b, b);
    await flush(2);
    expect(joins()).toHaveLength(1);
    expect(b.getAttribute('aria-busy')).toBe('true');
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(b.disabled).toBe(false);
    g.resolve({ joined: true, currentSize: 3, status: 'OPEN' });
    await flush(6);
    expect(joins()).toHaveLength(1);
  });

  it('tham gia: khoá giữ tới khi danh sách mới về, chạm lúc thẻ còn nút "Tham gia" theo số cũ không gửi lần hai', async () => {
    let joined = false;
    mocks.get.mockImplementation(async (path: string) => {
      if (path !== '/group-buy') return null;
      await refreshGate.promise;
      return [GROUP('a', { joined }), GROUP('b', { joined: true })];
    });
    const refreshGate = gate<void>();
    refreshGate.resolve();
    const c = await mount();
    const fresh = gate<void>();
    Object.assign(refreshGate, fresh);
    mocks.post.mockImplementation(async () => {
      joined = true;
      return { joined: true, currentSize: 3, status: 'OPEN' };
    });
    const b = btn(c, /^Tham gia mua chung/)!;
    click(b);
    await flush(6);
    expect(joins()).toHaveLength(1);
    // POST xong nhưng danh sách mới chưa về: thẻ còn "Tham gia" theo số cũ, nút vẫn bận, chạm thêm không gửi lệnh thứ hai.
    expect(b.getAttribute('aria-busy')).toBe('true');
    await tapTogether(b, b);
    await flush(2);
    expect(joins()).toHaveLength(1);
    fresh.resolve();
    await flush(8);
    expect(joins()).toHaveLength(1);
    expect(btn(c, /^Tham gia mua chung/)).toBeUndefined();
    expect(listGets()).toBeGreaterThanOrEqual(2);
  });

  it('tham gia hai nhóm khác nhau cùng khung hình: song song, mỗi nhóm một lần', async () => {
    mocks.list = [GROUP('a'), GROUP('c')];
    const c = await mount();
    const bs = Array.from(c.querySelectorAll<HTMLButtonElement>('button')).filter((b) => b.textContent?.startsWith('Tham gia mua chung'));
    expect(bs).toHaveLength(2);
    await tapTogether(bs[0]!, bs[0]!, bs[1]!, bs[1]!);
    await flush(6);
    expect(joins('a')).toHaveLength(1);
    expect(joins('c')).toHaveLength(1);
  });

  it('tham gia nhóm A rồi nhóm B khi A còn bay: CẢ HAI nút còn aria-busy/aria-disabled (không disabled), bấm lại A không gọi thêm API', async () => {
    mocks.list = [GROUP('a'), GROUP('c')];
    const ga = gate<unknown>();
    const gc = gate<unknown>();
    mocks.post.mockImplementation((path: string) => (path === '/group-buy/a/join' ? ga.promise : gc.promise));
    const c = await mount();
    const joinBtns = () => Array.from(c.querySelectorAll<HTMLButtonElement>('button')).filter((b) => b.textContent?.startsWith('Tham gia mua chung'));
    expect(joinBtns()).toHaveLength(2);
    click(joinBtns()[0]!);
    await flush(2);
    click(joinBtns()[1]!);
    await flush(2);
    expect(joins('a')).toHaveLength(1);
    expect(joins('c')).toHaveLength(1);
    for (const b of joinBtns()) {
      expect(b.getAttribute('aria-busy')).toBe('true');
      expect(b.getAttribute('aria-disabled')).toBe('true');
      expect(b.disabled).toBe(false);
    }
    await tapTogether(joinBtns()[0]!, joinBtns()[0]!, joinBtns()[1]!);
    await flush(2);
    expect(joins('a')).toHaveLength(1);
    expect(joins('c')).toHaveLength(1);
    ga.resolve({ joined: true, currentSize: 3, status: 'OPEN' });
    await flush(6);
    gc.resolve({ joined: true, currentSize: 3, status: 'OPEN' });
    await flush(8);
    expect(joins()).toHaveLength(2);
  });

  it('tham gia lỗi: role="alert", nhả khoá, bấm lại gọi lần hai', async () => {
    mocks.post.mockRejectedValueOnce(new Error('Nhóm đã đủ người'));
    const c = await mount();
    const b = btn(c, /^Tham gia mua chung/)!;
    await tapTogether(b, b);
    await flush(5);
    expect(joins()).toHaveLength(1);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Nhóm đã đủ người');
    expect(b.getAttribute('aria-busy')).toBeNull();
    click(b);
    await flush(5);
    expect(joins()).toHaveLength(2);
  });

  it('mời bạn bè: hai cú chạm cùng khung hình chỉ mở hộp chia sẻ một lần; nút báo bận không disabled; xong thì bấm lại được', async () => {
    mocks.list = [GROUP('mine', { joined: true, isOwner: true })];
    const g = gate<string>();
    mocks.share.mockReturnValue(g.promise);
    const c = await mount();
    const b = btn(c, 'Mời bạn bè')!;
    await tapTogether(b, b);
    await flush(2);
    expect(mocks.share).toHaveBeenCalledTimes(1);
    expect(b.getAttribute('aria-busy')).toBe('true');
    expect(b.disabled).toBe(false);
    g.resolve('shared');
    await flush(4);
    expect(b.getAttribute('aria-busy')).toBeNull();
    mocks.share.mockResolvedValue('shared');
    click(b);
    await flush(3);
    expect(mocks.share).toHaveBeenCalledTimes(2);
  });

  it('mời bạn bè: hộp chia sẻ ném lỗi vẫn nhả khoá để chia sẻ lại được', async () => {
    mocks.list = [GROUP('mine', { joined: true, isOwner: true })];
    mocks.share.mockRejectedValueOnce(new Error('hỏng'));
    const c = await mount();
    const b = btn(c, 'Mời bạn bè')!;
    const seen = await captureUnhandledRejections(async () => {
      await tapTogether(b);
      await flush(3);
    });
    expect(seen.map((e) => (e as Error).message)).toEqual(['hỏng']);
    expect(b.getAttribute('aria-busy')).toBeNull();
    mocks.share.mockResolvedValue('shared');
    click(b);
    await flush(3);
    expect(mocks.share).toHaveBeenCalledTimes(2);
  });

  it('phiên chưa khôi phục được: "Đăng nhập để tham gia" chạm đúp cùng khung hình chỉ thử khôi phục một lần', async () => {
    mocks.phase = 'unavailable';
    const g = gate<void>();
    mocks.retrySession.mockReturnValue(g.promise);
    const c = await mount();
    const b = btn(c, /^Tham gia mua chung/)!;
    await tapTogether(b, b);
    expect(mocks.retrySession).toHaveBeenCalledTimes(1);
    g.resolve();
    await flush(3);
    click(b);
    expect(mocks.retrySession).toHaveBeenCalledTimes(2);
  });

  it('danh sách lỗi tải: Thử lại chạm đúp cùng khung hình chỉ tải lại một lần; nút báo bận tới khi xong', async () => {
    mocks.get.mockRejectedValueOnce(new Error('mất mạng'));
    const c = await mount();
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    const before = listGets();
    const g = gate<unknown[]>();
    mocks.get.mockReturnValue(g.promise);
    const retry = btn(c, 'Thử lại')!;
    await tapTogether(retry, retry);
    await flush(2);
    expect(listGets()).toBe(before + 1);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.disabled).toBe(false);
    g.resolve([GROUP('a')]);
    await flush(5);
    expect(listGets()).toBe(before + 1);
  });
});

describe('/mua-chung — khoá giữ tới khi danh sách làm mới về, có hạn 4 giây (W83B)', () => {
  const gate = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  };
  const tapTogether = async (...els: HTMLElement[]) => {
    await act(async () => {
      for (const e of els) e.click();
    });
  };
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const joins = () => mocks.post.mock.calls.filter((x) => String(x[0]).endsWith('/join')).length;
  const listGets = () => mocks.get.mock.calls.filter((x) => x[0] === '/group-buy').length;

  describe('danh sách không bao giờ về', () => {
    beforeEach(() => {
      // shouldAdvanceTime để `flush` (setTimeout 0) và bộ đếm giờ của react-query vẫn chạy; chỉ cần giả setTimeout để tua tới hạn.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    });
    afterEach(() => vi.useRealTimers());

    it('tham gia: còn khoá ở 3 giây (chạm thêm không gửi lệnh), nhả sau 4 giây dù danh sách chưa về', async () => {
      const c = await mount();
      mocks.get.mockImplementation(() => new Promise(() => undefined));
      click(btn(c, /^Tham gia mua chung/)!);
      await flush(6);
      expect(joins()).toBe(1);
      expect(listGets()).toBe(2);
      await advance(3_000);
      const b = btn(c, /^Tham gia mua chung/)!;
      expect(b.getAttribute('aria-busy')).toBe('true');
      await tapTogether(b, b);
      expect(joins()).toBe(1);
      await advance(1_500);
      await flush(4);
      expect(b.hasAttribute('aria-busy')).toBe(false);
      click(b);
      await flush(6);
      expect(joins()).toBe(2);
    });
  });

  // Truy vấn chưa có dữ liệu thì react-query gộp hai lần refetch làm một, nên chỉ ca còn dữ liệu cũ mà lần làm mới lỗi mới chứng minh được khoá của nút
  // (refetch thứ hai sẽ huỷ rồi chạy lại).
  describe('"Thử lại" danh sách (truy vấn ĐÃ có dữ liệu rồi mới lỗi)', () => {
    async function mountThenRefreshError() {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
      const r = render(<GroupBuyView />, qc);
      mounted.push(r);
      await flush(5);
      expect(btn(r.container, /^Tham gia mua chung/)).toBeTruthy();
      mocks.get.mockRejectedValueOnce(new Error('mất mạng'));
      await act(async () => {
        await qc.invalidateQueries({ queryKey: ['group-buy'] });
      });
      await flush(2);
      const retry = btn(r.container, 'Thử lại')!;
      expect(retry).toBeTruthy();
      return { c: r.container, retry };
    }

    it('chạm đúp trong cùng một khung hình chỉ tải lại một lần; nút báo bận tới khi danh sách về', async () => {
      const { c, retry } = await mountThenRefreshError();
      const next = gate<unknown[]>();
      mocks.get.mockReturnValue(next.promise);
      const before = listGets();
      await tapTogether(retry, retry);
      await flush(2);
      expect(listGets() - before).toBe(1);
      expect(retry.getAttribute('aria-busy')).toBe('true');
      next.resolve([GROUP('a')]);
      await flush(6);
      expect(btn(c, /^Tham gia mua chung/)).toBeTruthy();
      expect(listGets() - before).toBe(1);
    });

    it('hai cú chạm ở hai lần act liên tiếp (lượt tải chưa về) vẫn chỉ một lần', async () => {
      const { retry } = await mountThenRefreshError();
      const next = gate<unknown[]>();
      mocks.get.mockReturnValue(next.promise);
      const before = listGets();
      await tapTogether(retry);
      await tapTogether(retry);
      expect(listGets() - before).toBe(1);
      next.resolve([GROUP('a')]);
      await flush(6);
    });
  });
});

describe('/mua-chung — kệ Mở nhóm Mua chung mới (W173)', () => {
  it('hiện sản phẩm Tubu giao đủ điều kiện và tạo phòng 1 chạm sang /mua-chung/:id?moi=1', async () => {
    mocks.list = [];
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/group-buy') return [];
      if (path === '/products') {
        return {
          data: [
            {
              id: 'p-fuwa',
              slug: 'nuoc-rua-chen-fuwa3e',
              brand: 'Fuwa3e',
              name: 'Nước rửa chén sinh học Fuwa3e',
              thumbnail: null,
              basePrice: 125_000,
              salePrice: 109_000,
              isFeatured: true,
              inStock: true,
              fulfiller: { kind: 'TUBU', name: 'Tubu Tree', shippingFee: 0, freeShipFrom: 0 },
            },
            {
              id: 'p-merchant',
              slug: 'mon-doi-tac',
              brand: 'Partner',
              name: 'Món đối tác tự giao',
              thumbnail: null,
              basePrice: 90_000,
              salePrice: null,
              isFeatured: false,
              inStock: true,
              fulfiller: { kind: 'MERCHANT', name: 'Đối tác', shippingFee: 20_000, freeShipFrom: null },
            },
          ],
          meta: { page: 1, limit: 8, total: 2 },
        };
      }
      return null;
    });
    mocks.post.mockResolvedValueOnce({ id: 'gb-99' });

    const c = await mount();
    const shelf = c.querySelector('[data-testid="group-buy-starter-shelf"]')!;
    expect(shelf).not.toBeNull();
    expect(shelf.textContent).toContain('Mở nhóm mới');
    expect(shelf.textContent).toContain('Nước rửa chén sinh học Fuwa3e');
    expect(shelf.textContent).not.toContain('Món đối tác tự giao');
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);

    click(btn(c, /Mở nhóm ngay cho Nước rửa chén sinh học Fuwa3e/)!);
    await flush(5);
    expect(mocks.post).toHaveBeenCalledWith('/group-buy', { productId: 'p-fuwa' });
    expect(mocks.push).toHaveBeenCalledWith('/mua-chung/gb-99?moi=1');
  });

  it('kệ nói số người và % lấy từ cấu hình', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/group-buy') return [];
      if (path === '/config/public') return { groupBuy: { targetSize: 4, discountPct: 12 } };
      if (path === '/products') {
        return { data: [{ id: 'p1', slug: 'p1', name: 'Món một', thumbnail: null, basePrice: 10_000, salePrice: null, inStock: true }], meta: {} };
      }
      return null;
    });
    const c = await mount();
    expect(c.querySelector('[data-testid="group-buy-starter-shelf"]')!.textContent).toContain('Đủ 4 người, mỗi người nhận mã giảm giá 12%.');
  });
});

describe('/mua-chung — đồng hồ sống dưới 24 giờ, dòng suất và khung tin mời ở trang mời (w24-03)', () => {
  const original = window.matchMedia;
  const setReducedMotion = (reduce: boolean) => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (q: string) => ({ matches: reduce && q.includes('prefers-reduced-motion'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    });
  };
  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
  });

  it('dưới 24 giờ: ô số HH:MM:SS tabular-nums kèm chữ "còn"; giảm chuyển động: chữ đổi theo phút, không ô số', async () => {
    setReducedMotion(false);
    mocks.list = [GROUP('soon', { expiresAt: new Date(Date.now() + 5 * HOUR + 7 * 60_000 + 9_500).toISOString() })];
    let c = await mount();
    const timer = c.querySelector('[role="timer"]')!;
    expect(Array.from(timer.querySelectorAll('[data-testid="countdown-cell"]')).map((x) => x.textContent)).toEqual(['05', '07', expect.stringMatching(/^(09|10)$/)]);
    expect(timer.getAttribute('style')).toContain('tabular-nums');
    expect(timer.parentElement!.textContent).toMatch(/^còn/);
    mounted.forEach((m) => m.unmount());
    mounted = [];

    setReducedMotion(true);
    mocks.list = [GROUP('soon', { expiresAt: new Date(Date.now() + 2 * HOUR + 5 * 60_000 + 30_000).toISOString() })];
    c = await mount();
    const calm = c.querySelector('[role="timer"]')!;
    expect(calm.querySelectorAll('[data-testid="countdown-cell"]')).toHaveLength(0);
    expect(calm.textContent).toBe('Kết thúc sau 2 giờ 05 phút');
  });

  it('ranh giới hết hạn: đồng hồ chạm 0 thì thẻ tự đổi sang "đã hết hạn" và khoá nút Tham gia, không tải lại', async () => {
    mocks.list = [GROUP('edge', { expiresAt: new Date(Date.now() + 1_200).toISOString() })];
    const c = await mount();
    expect(btn(c, 'Tham gia mua chung (−20%)')!.disabled).toBe(false);
    expect(c.querySelector('[role="timer"]')).not.toBeNull();
    for (let i = 0; i < 40 && !c.textContent!.includes('đã hết hạn'); i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100));
      });
    }
    expect(c.textContent).toContain('2/5 người · đã hết hạn');
    expect(c.querySelector('article')!.textContent).toContain('Nhóm đã hết hạn');
    expect(c.querySelector('article button')).toBeNull();
    expect(c.querySelector('[role="timer"]')).toBeNull();
    expect(mocks.get.mock.calls.filter(([p]) => p === '/group-buy')).toHaveLength(1);
  });

  it('thẻ mở lúc còn hơn 24 giờ tự đổi sang đồng hồ sống đúng mốc 24 giờ, không tải lại', async () => {
    mocks.list = [GROUP('far', { expiresAt: new Date(Date.now() + 24 * HOUR + 1_200).toISOString() })];
    const c = await mount();
    expect(c.textContent).toContain('2/5 người · còn 1 ngày');
    expect(c.querySelector('[role="timer"]')).toBeNull();
    for (let i = 0; i < 40 && !c.querySelector('[role="timer"]'); i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100));
      });
    }
    expect(c.querySelector('[role="timer"]')).not.toBeNull();
    expect(c.textContent).not.toContain('còn 1 ngày');
    expect(mocks.get.mock.calls.filter(([p]) => p === '/group-buy')).toHaveLength(1);
  });

  it('trang mời (chưa vào nhóm): "Còn N suất · Tiết kiệm X" thay dòng "Còn thiếu", khung tin mời đúng tin sẽ gửi, Chia sẻ một chạm ≥ 44px', async () => {
    mocks.list = [];
    mocks.one = GROUP('inv', { currentSize: 3 });
    const c = await mount('inv');
    expect(c.textContent).toContain(`Còn 2 suất · Tiết kiệm ${formatVnd(20_000)}`);
    const preview = c.querySelector('[data-testid="group-share-preview"]')!;
    expect(c.textContent!.replace(preview.textContent!, '')).not.toContain('Còn thiếu 2 người');
    expect(preview.textContent).toContain('Tin mời sẽ gửi');
    expect(preview.textContent).toContain('Mua chung Sản phẩm inv giảm 20%');
    const shareBtn = btn(c, 'Chia sẻ nhóm mua chung Sản phẩm inv')!;
    expect(shareBtn.className).toContain('min-h-11');
    await act(async () => {
      click(shareBtn);
    });
    await flush(3);
    expect(mocks.share).toHaveBeenCalledTimes(1);
    const sent = mocks.share.mock.calls[0]![0] as { title: string; text: string; path: string };
    expect(sent.path).toBe('/mua-chung/inv');
    expect(preview.textContent).toContain(sent.title);
    expect(preview.textContent).toContain(sent.text);
    expect(btn(c, 'Tham gia mua chung (−20%)')).toBeTruthy();
    expect(btn(c, /^Mời bạn bè/)).toBeUndefined();
    expect(smallTouchTargets(c)).toEqual([]);
  });

  it('trang mời của thành viên: khung chỉ để xem, nút chia sẻ duy nhất là "Mời bạn bè"; danh sách thường không có khung hay dòng suất', async () => {
    mocks.list = [GROUP('other')];
    mocks.one = GROUP('own', { joined: true, isOwner: true });
    const c = await mount('own');
    expect(btn(c, /Mời bạn bè/)).toBeTruthy();
    const previews = c.querySelectorAll('[data-testid="group-share-preview"]');
    expect(previews).toHaveLength(1);
    expect(btn(c, /^Chia sẻ nhóm mua chung/)).toBeUndefined();
    expect(c.textContent).not.toMatch(/Còn \d+ suất/);
    expect(c.textContent!.replace(previews[0]!.textContent!, '')).toContain('Còn thiếu 3 người');
  });

  it('trang mời: nhóm đã quá hạn thì không có dòng suất hay khung tin mời', async () => {
    mocks.list = [];
    mocks.one = GROUP('old', { expiresAt: new Date(Date.now() - HOUR).toISOString() });
    const c = await mount('old');
    expect(c.querySelector('article')!.textContent).toContain('Nhóm đã hết hạn');
    expect(c.querySelector('[data-testid="group-share-preview"]')).toBeNull();
    expect(c.textContent).not.toMatch(/Còn \d+ suất/);
  });
});

describe('/mua-chung: một lỗi một hộp, nhóm đóng có lối đi tiếp', () => {
  it('mất mạng cả nhóm được mời lẫn danh sách: một hộp lỗi, một nút tải lại cả hai', async () => {
    mocks.get.mockRejectedValue(new NetworkError(false));
    const c = await mount('g1');
    expect(c.querySelectorAll('[role="alert"]')).toHaveLength(1);
    const retries = [...c.querySelectorAll('button')].filter((b) => b.textContent === 'Thử lại');
    expect(retries).toHaveLength(1);
    mocks.get.mockClear();
    await act(async () => click(retries[0]!));
    await flush(5);
    const paths = mocks.get.mock.calls.map(([p]) => String(p));
    expect(paths).toContain('/group-buy');
    expect(paths.some((p) => p.includes('g1'))).toBe(true);
  });

  it.each([
    ['hết hạn', { expiresAt: new Date(Date.now() - HOUR).toISOString() }, 'Nhóm đã hết hạn'],
    ['đã đủ người', { status: 'SUCCESS' }, 'Nhóm đã đủ người'],
  ])('nhóm %s: còn dòng trạng thái, nút xám đổi thành "Xem sản phẩm"', async (_t, over, label) => {
    mocks.one = GROUP('g1', over);
    mocks.list = [];
    const c = await mount('g1');
    expect(c.querySelector('article')!.textContent).toContain(label);
    expect(c.querySelector('article button:disabled')).toBeNull();
    const link = [...c.querySelectorAll('article a')].find((a) => a.textContent === 'Xem sản phẩm')!;
    expect(link.getAttribute('href')).toBe('/san-pham/sp-g1');
  });
});
