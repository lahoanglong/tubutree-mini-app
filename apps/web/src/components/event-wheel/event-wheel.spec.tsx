// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render as mount, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), push: vi.fn(), add: vi.fn(), zaloLink: vi.fn(async () => {}), logout: vi.fn(async () => {}), track: vi.fn(), phase: 'authenticated' as string, cfg: { isLoaded: true, phoneLinkEnabled: false } as Record<string, unknown> }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => m.cfg }));
vi.mock('@/components/account/phone-link-card', () => ({
  PhoneLinkCard: ({ onLinked }: { onLinked?: (p: string) => void }) => (
    <button type="button" onClick={() => onLinked?.('0901234567')}>ô gắn số điện thoại</button>
  ),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => m.phase }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message, loadErrorText: (e: Error) => e.message }));
vi.mock('@/lib/shop-client', () => ({ addToCart: m.add, formatVnd: (n: number) => `${n.toLocaleString('vi-VN')}đ` }));
vi.mock('@/components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
const fx = vi.hoisted(() => ({ copy: vi.fn(), card: null as null | { png: string; file: File; fileName: string }, render: vi.fn() }));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ startZaloLink: m.zaloLink, logout: m.logout }),
  useOptionalAuth: () => ({ user: { referralCode: 'KHACH01', phone: '0901234567', fullName: 'Nguyễn Văn An' } }),
}));
vi.mock('@/lib/analytics', async (orig) => ({ ...(await orig<object>()), trackPurchase: m.track }));
vi.mock('@/lib/copy-text', () => ({ copyText: fx.copy }));
vi.mock('@/lib/wheel-card-png', () => ({ renderWheelCard: (c: unknown) => (fx.render(c), Promise.resolve(fx.card)) }));
vi.mock('@/components/login-required', () => ({
  AuthLoading: () => null,
  SessionUnavailable: () => null,
}));

import { TET_BANH, TET_DAO, TET_MAI } from '@tubutree/app-core/commerce/wheel-decor';
import EventGiftCard from './gift-card';
import { EventWheelView } from './wheel-view';

let mounted: Rendered[] = [];
const render = (ui: React.ReactElement) => {
  const r = mount(ui);
  mounted.push(r);
  return r.container;
};
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

const shopLinks = (root: ParentNode) => [...root.querySelectorAll('a')].filter((a) => a.textContent === 'Xem sản phẩm').map((a) => a.getAttribute('href'));
const wheelTap = (root: ParentNode) => root.querySelector<HTMLButtonElement>('button[aria-label="Chạm vòng để quay"]')!;

const mission = () => ({ code: 'FOLLOW_SHOPEE_PINEBOO', title: 'Follow Shopee Pineboo', url: 'https://shopee.vn/pineboo', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null });
const state = (me: object = {}) => ({
  event: { slug: 'christmas-2026', title: 'Vòng quay Giáng Sinh 2026', themeKey: 'christmas', color: null, hero: '#8c1c13', accent: '#1f4d35', bannerImage: null, endsAt: '2099-01-01T00:00:00Z', rules: ['Thể lệ một'], open: true, welcomeTickets: 3, giftClaimExpireDays: 7 },
  prizes: [
    { id: 'p1', label: '50 Điểm Xanh', type: 'POINTS', d: 'M0 0Z', angle: 90, text: '50 Điểm Xanh', fill: '#8c1c13' },
    { id: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 270, text: 'Ly tre', fill: '#1f4d35' },
  ],
  milestones: [{ at: 3, name: 'Rương Bạc', labels: [], opened: false }, { at: 5, name: 'Rương Vàng', labels: [], opened: false }],
  me: { tickets: 3, spins: 0, groups: [{ title: 'Shopee · Ưu tiên', collapsed: false, items: [mission()] }], gifts: [], ...me },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.phase = 'authenticated';
  m.get.mockResolvedValue({ slug: 'christmas-2026' });
  m.add.mockResolvedValue({});
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
  vi.useRealTimers();
  document.body.innerHTML = '';
});

async function openWheel(welcome = 0) {
  m.post.mockResolvedValue({ ...state(), welcomeText: welcome ? `Chào mừng! Bạn nhận ngay ${welcome} lượt quay Giáng Sinh miễn phí` : '' });
  const root = render(<EventWheelView />);
  await flush();
  await flush();
  return root;
}

describe('Trang quay quà (web)', () => {
  it.each([['tet', true], ['tet-am', true], ['christmas', false]])('mùa "%s": mai, đào, bánh chưng quanh vòng = %s', async (themeKey, drawn) => {
    const s = state();
    m.post.mockResolvedValue({ ...s, event: { ...s.event, themeKey }, welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    for (const c of [TET_MAI, TET_DAO, TET_BANH]) expect(root.querySelector(`svg path[fill="${c}"]`) !== null).toBe(drawn);
  });

  it.each([['womens_day', true], ['custom', false]])('mùa "%s": hoa đào hồng = %s, không mai, không bánh', async (themeKey, drawn) => {
    const s = state();
    m.post.mockResolvedValue({ ...s, event: { ...s.event, themeKey }, welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    expect(root.querySelector(`svg path[fill="${TET_DAO}"]`) !== null).toBe(drawn);
    for (const c of [TET_MAI, TET_BANH]) expect(root.querySelector(`svg path[fill="${c}"]`)).toBeNull();
  });

  it('vòng hiện ra thì tạo sẵn âm thanh lúc máy rảnh, khách chạm QUAY không phải chờ tạo', async () => {
    const made = vi.fn();
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'suspended';
        resume = async () => undefined;
        constructor() {
          made();
        }
      },
    );
    try {
      await openWheel();
      await vi.waitFor(() => expect(made).toHaveBeenCalledTimes(1), { timeout: 2000 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('khách chưa đăng nhập: thấy vòng quay, danh sách giải, thể lệ, rồi mới mời đăng nhập và quay lại đúng trang; không gọi lệnh ghi', async () => {
    m.phase = 'guest';
    m.get.mockResolvedValue({ ...state(), me: null });
    const root = render(<EventWheelView slug="christmas-2026" />);
    await flush();
    await flush();
    expect(m.get).toHaveBeenCalledWith('/event-wheel/events/christmas-2026');
    expect(root.querySelector('[data-testid=wheel]')).not.toBeNull();
    expect(root.textContent).toContain('Vòng quay Giáng Sinh 2026');
    expect(root.textContent).toContain('Ly tre');
    expect(root.textContent).toContain('Thể lệ một');
    expect(root.textContent).toContain('Đăng nhập để nhận 3 lượt quay miễn phí.');
    const login = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Đăng nhập')!;
    expect(login.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fsu-kien%2Fchristmas-2026');
    expect(m.track).toHaveBeenCalledWith('login_wall_shown', expect.anything());
    // Nút đăng nhập nằm ngay dưới vòng, trước danh sách giải.
    expect(login.compareDocumentPosition(root.querySelector('h3')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    click(wheelTap(root));
    expect(m.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fsu-kien%2Fchristmas-2026');
    expect(m.post).not.toHaveBeenCalled();
  });

  it('khách chưa đăng nhập, không chỉ đích danh sự kiện: tìm sự kiện đang mở rồi xem', async () => {
    m.phase = 'guest';
    m.get.mockImplementation(async (url: string) => (url === '/event-wheel/active' ? { slug: 'christmas-2026' } : { ...state(), me: null }));
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    await flush();
    expect(root.querySelector('a[href="/dang-nhap?returnTo=%2Fquay-qua"]')).not.toBeNull();
    expect(root.querySelector('[data-testid=wheel]')).not.toBeNull();
  });

  it('trúng quà hiện vật đã tự vào giỏ: nút Xem giỏ hàng, không gọi lại lệnh đưa vào giỏ', async () => {
    const root = await openWheel();
    vi.useFakeTimers();
    m.post.mockResolvedValue({ result: { id: 's1', prizeId: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', line: 'Chúc mừng bạn nhận được Ly tre! Quà đã nằm trong giỏ, giữ đến 29/12.' }, state: state({ tickets: 2, spins: 1, gifts: [{ id: 'c1', label: 'Ly tre', status: 'IN_CART', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận' }] }) });
    await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
    await act(async () => void vi.advanceTimersByTime(4300));
    m.post.mockClear();
    const dialog = root.querySelector('[role=dialog]')!;
    expect(dialog.textContent).toContain('Quà đã nằm trong giỏ');
    await act(async () => click(button(dialog, 'Xem giỏ hàng')));
    expect(m.post).not.toHaveBeenCalled();
    expect(m.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('vào từ link mời: lượt quay gửi kèm src/utm/ref (giữ qua bước đăng nhập)', async () => {
    window.history.replaceState(null, '', '/quay-qua?src=zalo-ban-be&utm_campaign=xmas-wheel-2026&ref=ABC12');
    const root = await openWheel();
    window.history.replaceState(null, '', '/quay-qua');
    m.post.mockReturnValue(new Promise(() => undefined));
    await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
    expect(m.post.mock.calls.at(-1)![1]).toMatchObject({ source: 'zalo-ban-be', campaign: 'xmas-wheel-2026', ref: 'ABC12', platform: 'web' });
    sessionStorage.clear();
  });

  it('đã vào từ link mời rồi quay lại bằng dòng ở Tài khoản: đổi nguồn theo màn, giữ chiến dịch và mã giới thiệu', async () => {
    sessionStorage.setItem('tubu_wheel_src', JSON.stringify({ source: 'zalo-ads', campaign: 'noel', ref: 'ABC12' }));
    window.history.replaceState(null, '', '/quay-qua?src=tai-khoan');
    const root = await openWheel();
    m.post.mockReturnValue(new Promise(() => undefined));
    await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
    expect(m.post.mock.calls.at(-1)![1]).toMatchObject({ source: 'tai-khoan', campaign: 'noel', ref: 'ABC12', platform: 'web' });
    window.history.replaceState(null, '', '/quay-qua');
    sessionStorage.clear();
  });

  it('nguồn đã lưu bị hỏng: link mời mới vẫn được ghi', async () => {
    sessionStorage.setItem('tubu_wheel_src', '{hong');
    window.history.replaceState(null, '', '/quay-qua?src=fb-page&utm_campaign=tet');
    const root = await openWheel();
    m.post.mockReturnValue(new Promise(() => undefined));
    await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
    expect(m.post.mock.calls.at(-1)![1]).toMatchObject({ source: 'fb-page', campaign: 'tet', platform: 'web' });
    window.history.replaceState(null, '', '/quay-qua');
    sessionStorage.clear();
  });

  it('tài khoản chưa có SĐT: chữ cần thêm số; cờ gắn số bật thì hiện ô gắn số ngay tại trang', async () => {
    m.cfg = { isLoaded: true, phoneLinkEnabled: true };
    m.post.mockResolvedValue({ ...state({ tickets: 0, needsPhone: true, groups: [] }), welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    expect(root.textContent).toContain('Để nhận 3 lượt quay, bạn cần thêm số điện thoại vào tài khoản.');
    expect(root.textContent).toContain('ô gắn số điện thoại');
    m.post.mockResolvedValue({ ...state(), welcomeText: 'Chào mừng! Bạn nhận ngay 3 lượt quay Giáng Sinh miễn phí' });
    await act(async () => click(button(root, 'ô gắn số điện thoại')));
    await flush();
    expect(m.post.mock.calls.at(-1)![0]).toBe('/event-wheel/events/christmas-2026/enter');
    expect(button(root, 'QUAY NGAYCòn 3 lượt')).toBeDefined();
    m.cfg = { isLoaded: true, phoneLinkEnabled: false };
  });

  it('sự kiện chỉ cho Zalo, tài khoản đăng nhập email: luôn có nút Đăng nhập bằng Zalo quay lại đúng trang, kể cả khi cờ zaloLinkPublic tắt; chạm vòng cũng mở Zalo', async () => {
    m.post.mockResolvedValue({ ...state({ tickets: 3, needsZalo: true }), welcomeText: '' });
    m.cfg = { isLoaded: true, zaloLinkPublic: false };
    m.zaloLink.mockReturnValue(new Promise(() => undefined));
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    expect(root.textContent).toContain('Vòng quay này dành cho tài khoản Zalo.');
    expect(root.textContent).not.toContain('QUAY NGAY');
    expect(button(root, 'Đăng nhập bằng Zalo')).toBeDefined();
    await act(async () => click(wheelTap(root)));
    expect(m.zaloLink).toHaveBeenCalledTimes(1);
    expect(m.zaloLink).toHaveBeenCalledWith('/quay-qua');
    expect(button(root, 'Đang mở Zalo…').disabled).toBe(true);
    m.zaloLink.mockResolvedValue(undefined);
    m.cfg = { isLoaded: true, phoneLinkEnabled: false };
  });

  it('Zalo này đã thuộc tài khoản khác: nút đổi sang đăng xuất rồi vào bằng Zalo, không lặp lại đúng lỗi cũ', async () => {
    sessionStorage.setItem('tubu_zalo_link_result', JSON.stringify({ kind: 'conflict', message: 'Tài khoản Zalo này đang dùng cho một tài khoản Tubu Tree khác.' }));
    m.post.mockResolvedValue({ ...state({ needsZalo: true }), welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    expect(root.querySelector('[role=alert]')?.textContent).toContain('đang dùng cho một tài khoản Tubu Tree khác');
    await act(async () => click(button(root, 'Đăng xuất và vào bằng Zalo')));
    expect(m.logout).toHaveBeenCalled();
    expect(m.zaloLink).not.toHaveBeenCalled();
    expect(m.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fquay-qua');
    sessionStorage.clear();
  });

  it('sự kiện chỉ cho Zalo, tài khoản chưa nối Zalo: một lối nối Zalo, không mời làm nhiệm vụ hay mở rương sẽ bị từ chối', async () => {
    m.cfg = { isLoaded: true, zaloLinkPublic: true };
    m.post.mockResolvedValue({ ...state({ tickets: 3, spins: 3, needsZalo: true }), welcomeText: '' });
    const root = render(<EventWheelView slug="christmas-2026" />);
    await flush();
    await flush();
    expect([...root.querySelectorAll('button')].filter((b) => b.textContent === 'Đăng nhập bằng Zalo')).toHaveLength(1);
    expect(button(root, 'Theo dõi')).toBeUndefined();
    expect(button(root, 'Mở Rương Bạc')).toBeUndefined();
    expect(m.get).not.toHaveBeenCalledWith('/event-quests/christmas-2026');
    m.cfg = { isLoaded: true, phoneLinkEnabled: false };
  });

  it('sự kiện vừa bật bắt buộc Zalo lúc trang đang mở: nhận lượt bị từ chối thì hiện nút nối Zalo thay cho lỗi', async () => {
    m.cfg = { isLoaded: true, zaloLinkPublic: true };
    m.post.mockResolvedValue({ ...state({ groups: [{ title: 'Shopee', collapsed: false, items: [{ ...mission(), kind: 'claim', label: 'Nhận +1 lượt' }] }] }), welcomeText: '' });
    const root = render(<EventWheelView slug="christmas-2026" />);
    await flush();
    await flush();
    m.post.mockRejectedValue(Object.assign(new Error('Bạn đăng nhập bằng Zalo để quay nhé.'), { status: 400, code: 'NEED_ZALO' }));
    m.get.mockResolvedValue(state({ needsZalo: true }));
    await act(async () => click(button(root, 'Nhận lượt')));
    await flush();
    expect(m.get).toHaveBeenCalledWith('/event-wheel/events/christmas-2026');
    expect(root.querySelector('[role=status]')).toBeNull();
    expect(button(root, 'Đăng nhập bằng Zalo')).toBeDefined();
    m.cfg = { isLoaded: true, phoneLinkEnabled: false };
  });

  it('tài khoản chưa có SĐT mà cờ gắn số tắt: chỉ chữ, không có ô gắn số', async () => {
    m.post.mockResolvedValue({ ...state({ tickets: 0, needsPhone: true, groups: [] }), welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    expect(root.textContent).toContain('bạn cần thêm số điện thoại');
    expect(root.textContent).not.toContain('ô gắn số điện thoại');
  });

  it('hết lượt và không còn nhiệm vụ: nút Đã hết lượt quay và lời cảm ơn', async () => {
    m.post.mockResolvedValue({ ...state({ tickets: 0, spins: 3, groups: [] }), welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    expect(button(root, 'Đã hết lượt quay').disabled).toBe(true);
    expect(root.textContent).toContain('Bạn đã dùng hết 3 lượt quay. Cảm ơn bạn đã tham gia!');
    expect(shopLinks(root)).toEqual(['/san-pham']);
  });

  it('hết lượt khi còn ngày điểm danh: mời mai quay lại', async () => {
    const s = state({ tickets: 0, spins: 3, groups: [] });
    m.post.mockResolvedValue({ ...s, event: { ...s.event, dailyCheckin: true }, welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    expect(root.textContent).toContain('Mai điểm danh để có thêm 1 lượt nhé!');
  });

  it('đủ lượt mở rương: câu mời mở rương', async () => {
    m.post.mockResolvedValue({ ...state({ tickets: 0, spins: 3, groups: [] }), welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    expect(root.textContent).toContain('Bạn đã quay đủ 3 lượt! Mở Rương Bạc để nhận thêm một món quà nhỏ.');
  });

  it('sự kiện đã kết thúc: báo kết thúc, quà vẫn giữ', async () => {
    const s = state({ tickets: 0, groups: [] });
    m.post.mockResolvedValue({ ...s, event: { ...s.event, open: false, endsAt: '2025-12-31T17:00:00.000Z' }, welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    expect(root.textContent).toContain('đã kết thúc ngày 31/12. Quà đã trúng vẫn giữ đủ 7 ngày');
    expect(shopLinks(root)).toEqual(['/san-pham']);
  });

  it('lần đầu vào: báo 3 lượt chào mừng', async () => {
    const root = await openWheel(3);
    expect(root.textContent).toContain('Chào mừng! Bạn nhận ngay 3 lượt quay Giáng Sinh miễn phí');
    expect(button(root, 'QUAY NGAYCòn 3 lượt').disabled).toBe(false);
  });

  it('nhiệm vụ kênh: mở tab mới ngay trong lần bấm, trước khi máy chủ trả lời', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const root = await openWheel();
    m.post.mockReturnValue(new Promise(() => undefined));
    click(button(root, 'Theo dõi'));
    expect(open).toHaveBeenCalledWith('https://shopee.vn/pineboo', '_blank', 'noopener,noreferrer');
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/missions/FOLLOW_SHOPEE_PINEBOO/start', { slug: 'christmas-2026' });
    open.mockRestore();
  });

  it('trúng quà hiện vật: chờ vòng dừng rồi hiện Nhận quà ngay, bấm thì quà vào giỏ', async () => {
    const root = await openWheel();
    vi.useFakeTimers();
    m.post.mockResolvedValue({ result: { id: 's1', prizeId: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT' }, state: state({ tickets: 2, spins: 1, gifts: [{ id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận' }] }) });
    await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
    expect(root.querySelector('[role=dialog]')).toBeNull();
    await act(async () => void vi.advanceTimersByTime(4300));
    m.post.mockResolvedValue({ ok: true });
    const dialog = root.querySelector('[role=dialog]')!;
    await act(async () => click(button(dialog, 'Nhận quà ngay')));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/gifts/c1/cart', expect.objectContaining({ on: true, platform: 'web' }));
    expect(m.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('mất mạng lúc quay: bấm lại gửi đúng khoá cũ', async () => {
    const root = await openWheel();
    m.post.mockClear();
    m.post.mockRejectedValue(new Error('mất mạng'));
    await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
    await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
    expect(m.post).toHaveBeenCalledTimes(2);
    expect(m.post.mock.calls[0]![1]).toEqual(m.post.mock.calls[1]![1]);
  });

  it('chạm vào vòng (chữ QUAY) cũng quay, đổi trạng thái ngay trong lần bấm; bấm dồn chỉ gửi một lượt', async () => {
    const root = await openWheel();
    m.post.mockClear();
    m.post.mockReturnValue(new Promise(() => undefined));
    act(() => {
      click(wheelTap(root));
      click(wheelTap(root));
    });
    expect(button(root, 'Đang quay…').disabled).toBe(true);
    expect(m.post).toHaveBeenCalledTimes(1);
    expect(m.post.mock.calls[0]![0]).toBe('/event-wheel/events/christmas-2026/spin');
  });

  it('máy chủ quá 8 giây: báo chậm, nút Thử lại gửi đúng khoá cũ; câu trả lời muộn không mở hộp quà', async () => {
    const root = await openWheel();
    m.post.mockClear();
    vi.useFakeTimers();
    let late: (v: unknown) => void = () => undefined;
    m.post.mockReturnValue(new Promise((r) => (late = r)));
    await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
    await act(async () => void vi.advanceTimersByTime(8100));
    expect(root.querySelector('[role=alert]')?.textContent).toContain('lượt này không bị trừ hai lần');
    expect(button(root, 'QUAY NGAYCòn 3 lượt').disabled).toBe(false);
    await act(async () => late({ result: { id: 's1', prizeId: 'p1', label: '50 Điểm Xanh', type: 'POINTS' }, state: state({ tickets: 2 }) }));
    await act(async () => void vi.advanceTimersByTime(5000));
    expect(root.querySelector('[role=dialog]')).toBeNull();
    await act(async () => click(button(root, 'Thử lại')));
    expect(m.post).toHaveBeenCalledTimes(2);
    expect((m.post.mock.calls[1]![1] as { key: string }).key).toBe((m.post.mock.calls[0]![1] as { key: string }).key);
    expect(root.querySelector('[role=alert]')).toBeNull();
  });

  it('máy chủ từ chối (hết lượt ở tab khác): nói lý do, không mời thử lại, tải lại số lượt', async () => {
    const root = await openWheel();
    m.post.mockRejectedValue(Object.assign(new Error('Bạn đã hết lượt quay.'), { status: 400 }));
    m.get.mockResolvedValue(state({ tickets: 0 }));
    await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
    await flush();
    expect(root.querySelector('[role=alert]')?.textContent).toBe('Bạn đã hết lượt quay.');
    expect(button(root, 'Hết lượt, làm nhiệm vụ để quay tiếp')).toBeDefined();
  });

  it('hết lượt còn nhiệm vụ: nút chính và vòng đưa khách xuống nhiệm vụ; nhiệm vụ nằm ngay dưới vòng, trước rương và túi quà', async () => {
    m.post.mockResolvedValue({ ...state({ tickets: 0, gifts: [{ id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: '' }] }), welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    const scroll = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scroll;
    click(button(root, 'Hết lượt, làm nhiệm vụ để quay tiếp'));
    click(wheelTap(root));
    expect(scroll).toHaveBeenCalledTimes(2);
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    const text = root.textContent!;
    expect(text.indexOf('Pineboo+1')).toBeLessThan(text.indexOf('Đã quay 0 lượt'));
    expect(text.indexOf('Pineboo+1')).toBeLessThan(text.indexOf('Túi quà của tôi'));
  });

  it('nhận lượt nhiệm vụ: nút hiện đang xử lý, xong báo số lượt cộng ngay tại dòng; lỗi cũng báo tại dòng', async () => {
    const claim = { groups: [{ title: 'Shopee', collapsed: false, items: [{ ...mission(), kind: 'claim', label: 'Nhận +1 lượt' }] }] };
    m.post.mockResolvedValue({ ...state(claim), welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    let answer: (v: unknown) => void = () => undefined;
    m.post.mockReturnValue(new Promise((_, no) => (answer = no)));
    await act(async () => click(button(root, 'Nhận lượt')));
    expect(button(root, 'Đang xử lý…').disabled).toBe(true);
    await act(async () => answer(new Error('Mất mạng rồi.')));
    expect(root.querySelector('[role=alert]')?.textContent).toBe('Mất mạng rồi.');
    m.post.mockResolvedValue(state({ tickets: 4, groups: [{ title: 'Shopee', collapsed: false, items: [{ ...mission(), kind: 'done', label: 'Đã nhận' }] }] }));
    await act(async () => click(button(root, 'Nhận lượt')));
    expect(root.querySelector('[role=status]')?.textContent).toBe('Đã cộng 1 lượt quay cho bạn.');
  });

  it('không mở được vòng quay: có nút Thử lại, bấm thì tải lại', async () => {
    m.get.mockRejectedValueOnce(new Error('Tải chậm quá, thử lại nhé.'));
    m.post.mockResolvedValue({ ...state(), welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    expect(root.textContent).toContain('Tải chậm quá');
    await act(async () => click(button(root, 'Thử lại')));
    await flush();
    expect(button(root, 'QUAY NGAYCòn 3 lượt')).toBeDefined();
  });
});

describe('Quà 0đ ở giỏ và thanh toán (web)', () => {
  const gift = { claimId: 'c1', label: 'Ly tre', productName: 'Ly tre Pineboo', imageUrl: null, expiresAt: '2026-12-30T00:00:00Z', freeshipThresholdVnd: 199_000, flatFee: 19_000, freeLine: 'Đơn đã được miễn phí giao', moreLine: 'Mua thêm {0} để được miễn phí giao' };
  const suggestions = [1, 2, 3].map((n) => ({ variationId: `v${n}`, name: `Món nhỏ ${n}`, price: 30_000, imageUrl: null }));
  const show = async (props: { subtotal: number; free?: boolean; cart?: boolean; empty?: boolean }) => {
    const root = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <EventGiftCard {...props} />
      </QueryClientProvider>,
    );
    await flush();
    await flush();
    return root;
  };
  beforeEach(() => m.get.mockResolvedValue({ gift, suggestions }));

  it('dưới 199k: dòng quà 0đ, câu mua thêm, ba gợi ý một chạm', async () => {
    const root = await show({ cart: true, subtotal: 150_000 });
    const card = root.querySelector('.tubu-gift-card')!;
    expect(card.textContent).toMatch(/^Quà vòng quayLy tre Pineboo.*0.*đ.*x1Bỏ quàQuà giao cùng đơn hàng$/);
    expect(root.querySelector('[role=status]')?.textContent).toBe('Mua thêm 49.000đ để được miễn phí giao');
    const add = [...root.querySelectorAll('button')].filter((b) => b.textContent === 'Thêm');
    expect(add).toHaveLength(3);
    await act(async () => click(add[1]!));
    expect(m.add).toHaveBeenCalledWith('v2', 1);
  });

  it('từ 199k: báo đã miễn phí giao, không còn gợi ý', async () => {
    const root = await show({ cart: true, subtotal: 199_000 });
    expect(root.textContent).toContain('Đơn đã được miễn phí giao');
    expect(button(root, 'Thêm')).toBeUndefined();
  });

  it('phí giao đã 0đ (hạng có mức thấp hơn, mã freeship): không mời mua thêm dù tiền hàng dưới mức của sự kiện', async () => {
    const root = await show({ cart: true, subtotal: 150_000, free: true });
    expect(root.querySelector('[role=status]')?.textContent).toBe(gift.freeLine);
    expect(root.textContent).not.toContain('Mua thêm');
    expect(button(root, 'Thêm')).toBeUndefined();
  });

  it('giỏ trống có quà: link đặt đơn nhận quà tới thanh toán', async () => {
    const root = await show({ cart: true, empty: true, subtotal: 0 });
    const link = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Đặt đơn nhận quà');
    expect(link?.getAttribute('href')).toBe('/thanh-toan');
  });

  it('thanh toán: không gợi ý mua thêm, vẫn có nút Bỏ quà để gỡ khi số nhận hàng đã nhận quà', async () => {
    const root = await show({ subtotal: 0 });
    expect(root.textContent).toContain('Ly tre Pineboo');
    expect([...root.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Bỏ quà']);
    m.post.mockResolvedValue({ ok: true });
    await act(async () => click(button(root, 'Bỏ quà')));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/gifts/c1/cart', expect.objectContaining({ on: false }));
  });
});

describe('Trang quay quà (web): hiệu ứng, mở quà, chia sẻ', () => {
  const winGift = (over: object = {}) => ({
    result: { id: 's1', prizeId: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', line: 'Quà đã nằm trong giỏ.', imageUrl: 'https://cdn.example.vn/ly-tre.jpg', ...over },
    state: state({ tickets: 2, spins: 1, gifts: [{ id: 'c1', label: 'Ly tre', status: 'IN_CART', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: '' }] }),
  });
  async function spinTo(root: HTMLElement, out: object) {
    vi.useFakeTimers();
    m.post.mockResolvedValue(out);
    await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
    await act(async () => void vi.advanceTimersByTime(4300));
    vi.useRealTimers();
    return root.querySelector<HTMLElement>('[role=dialog]')!;
  }
  const remount = async () => {
    mounted.forEach((r) => r.unmount());
    mounted = [];
    return openWheel();
  };

  beforeEach(() => {
    localStorage.clear();
    fx.card = null;
    fx.copy.mockResolvedValue(true);
  });

  it('trúng quà, máy không chạy hiệu ứng (hoặc khách bật giảm chuyển động): hộp quà đã mở nắp, ảnh món thật hiện ngay', async () => {
    const box = await spinTo(await openWheel(), winGift());
    expect(box.querySelector('[data-testid="win-box"]')).not.toBeNull();
    expect(box.querySelector('img')?.getAttribute('src')).toContain('ly-tre.jpg');
    expect(box.querySelector('[data-testid="win-box"]')!.parentElement!.innerHTML).toContain('data-testid="win-lid"');
  });

  it('máy chạy được hiệu ứng: nắp bật ra và ảnh món nảy lên', async () => {
    const moved: Element[] = [];
    const proto = Element.prototype as { animate?: unknown };
    proto.animate = function (this: Element) {
      moved.push(this);
    };
    try {
      const box = await spinTo(await openWheel(), winGift());
      expect(moved).toContain(box.querySelector('[data-testid="win-lid"]'));
      expect(moved.some((e) => e.contains(box.querySelector('img')))).toBe(true);
      expect(box.querySelector('img')!.getAttribute('loading')).toBe('eager');
    } finally {
      delete proto.animate;
    }
  });

  it('ảnh món hỏng: thử ảnh gốc rồi rơi về hộp quà vẽ sẵn, không để ô trắng', async () => {
    const box = await spinTo(await openWheel(), winGift());
    for (let i = 0; i < 3; i++) {
      const img = box.querySelector('img');
      if (img) await act(async () => void img.dispatchEvent(new Event('error')));
    }
    expect(box.querySelector('img')).toBeNull();
    expect(box.querySelector('[data-testid="win-photo"] svg')).not.toBeNull();
  });

  it('khách bật giảm chuyển động: không phần nào của hộp quà chạy hiệu ứng', async () => {
    const animate = vi.fn();
    const proto = Element.prototype as { animate?: unknown };
    proto.animate = animate;
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
    try {
      const box = await spinTo(await openWheel(), winGift());
      expect(box.querySelector('[data-testid="win-lid"]')).not.toBeNull();
      expect(animate).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      delete proto.animate;
    }
  });

  it('nút âm thanh dùng công tắc tắt tiếng chung của app: bấm thì tắt, nhớ trên máy, mở lại vẫn tắt; bấm lại thì bật', async () => {
    const root = await openWheel();
    const sound = root.querySelector<HTMLButtonElement>('button[aria-label="Âm thanh"]')!;
    expect(sound.getAttribute('aria-pressed')).toBe('true');
    await act(async () => click(sound));
    expect(sound.getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem('tubu.sfx.muted')).toBe('1');
    const again = await remount();
    const next = again.querySelector<HTMLButtonElement>('button[aria-label="Âm thanh"]')!;
    expect(next.getAttribute('aria-pressed')).toBe('false');
    await act(async () => click(next));
    expect(next.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('tubu.sfx.muted')).toBe('0');
  });

  it('vòng quay không dùng chuyển động CSS (vẽ từng khung hình) và dừng đúng múi trúng sau ít nhất 5 vòng', async () => {
    const root = await openWheel();
    const wheel = root.querySelector<SVGElement>('[data-testid=wheel]')!;
    expect(wheel.style.transition).toBe('');
    await spinTo(root, winGift());
    const deg = Number(/rotate\((-?[\d.]+)deg\)/.exec(wheel.style.transform)![1]);
    expect(deg).toBeGreaterThanOrEqual(1800);
    // Múi p2 (thứ 2 trên 2) dừng dưới kim ở 12 giờ: 360 - 1,5 × 180 = 90.
    expect(((deg % 360) + 360) % 360).toBeCloseTo(90);
  });

  it('trúng quà hiện vật: thẻ có ảnh sản phẩm thật, nút chính Xem giỏ hàng và nút Chia sẻ', async () => {
    const root = await openWheel();
    const dialog = await spinTo(root, winGift());
    const img = dialog.querySelector('img')!;
    expect(img.getAttribute('src')).toContain('ly-tre.jpg');
    expect(img.getAttribute('alt')).toBe('');
    expect([...dialog.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Xem giỏ hàng', 'Chia sẻ']);
  });

  it('chưa có ảnh sản phẩm: vẽ hộp quà thay ảnh; trúng lượt quay thêm thì không mời chia sẻ', async () => {
    const root = await openWheel();
    const dialog = await spinTo(root, winGift({ imageUrl: undefined }));
    expect(dialog.querySelector('img')).toBeNull();
    expect(dialog.querySelector('svg')).not.toBeNull();
    const again = await remount();
    const extra = await spinTo(again, winGift({ prizeId: 'p1', label: 'Thêm 1 lượt', type: 'EXTRA_SPIN', imageUrl: null }));
    expect(button(extra, 'Quay tiếp · còn 2 lượt')).toBeDefined();
    expect(button(extra, 'Chia sẻ')).toBeUndefined();
  });

  it('máy gửi được tệp: mở hộp chia sẻ với ảnh thẻ trúng và link mời có mã của khách; dữ liệu vẽ không có SĐT hay tên', async () => {
    fx.card = { png: 'data:image/png;base64,AA', file: new File(['x'], 'tubu-tree-trung-thuong.png', { type: 'image/png' }), fileName: 'tubu-tree-trung-thuong.png' };
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { canShare: () => true, share });
    try {
      const root = await openWheel();
      const dialog = await spinTo(root, winGift({ id: 'ckspin0000000000000001' }));
      await act(async () => click(button(dialog, 'Chia sẻ')));
      await flush();
      const input = fx.render.mock.calls.at(-1)![0] as Record<string, unknown>;
      expect(input).toMatchObject({ prize: 'Ly tre', eventTitle: 'Vòng quay Giáng Sinh 2026', imageUrl: 'https://cdn.example.vn/ly-tre.jpg' });
      // Luôn tubutree.com (không theo tên miền đang mở) và kèm mã lượt trúng cho thẻ chia sẻ.
      expect(input.link).toBe('https://tubutree.com/su-kien/christmas-2026?src=share&ref=KHACH01&w=ckspin0000000000000001');
      expect(JSON.stringify(input)).not.toMatch(/0901234567|Nguyễn Văn An/);
      expect(share).toHaveBeenCalledWith(expect.objectContaining({ files: [fx.card.file], title: 'Mình vừa trúng Ly tre ở Vòng quay Giáng Sinh 2026' }));
      expect(button(dialog, 'Sao chép link')).toBeUndefined();
    } finally {
      Object.assign(navigator, { canShare: undefined, share: undefined });
    }
  });

  it('máy không chia sẻ được tệp: hiện Tải ảnh (tệp PNG) và Sao chép link; chép xong báo đã chép', async () => {
    fx.card = { png: 'data:image/png;base64,AA', file: new File(['x'], 'a.png'), fileName: 'tubu-tree-trung-thuong.png' };
    const root = await openWheel();
    const dialog = await spinTo(root, winGift());
    await act(async () => click(button(dialog, 'Chia sẻ')));
    await flush();
    const save = [...dialog.querySelectorAll('a')].find((a) => a.textContent?.trim() === 'Tải ảnh')!;
    expect(save.getAttribute('download')).toBe('tubu-tree-trung-thuong.png');
    expect(save.getAttribute('href')).toBe('data:image/png;base64,AA');
    await act(async () => click(button(dialog, 'Sao chép link')));
    await flush();
    expect(fx.copy).toHaveBeenCalledWith(expect.stringMatching(/\/su-kien\/christmas-2026\?src=share&ref=KHACH01$/));
    expect(dialog.textContent).toContain('Đã sao chép link');
  });

  it('rời trang giữa lúc quay: trang khác không kêu tiếng trúng, không rung, không hiện hộp trúng', async () => {
    const vibrate = vi.fn();
    Object.assign(navigator, { vibrate });
    try {
      const root = await openWheel();
      vi.useFakeTimers();
      m.post.mockResolvedValue(winGift());
      await act(async () => click(button(root, 'QUAY NGAYCòn 3 lượt')));
      await act(async () => void vi.advanceTimersByTime(1000));
      mounted.forEach((r) => r.unmount());
      mounted = [];
      await act(async () => void vi.advanceTimersByTime(4000));
      expect(vibrate).not.toHaveBeenCalledWith([20, 60, 30]);
      expect(document.querySelector('[role=dialog]')).toBeNull();
    } finally {
      Object.assign(navigator, { vibrate: undefined });
    }
  });

  it('hộp chia sẻ bị trình duyệt chặn (hết quyền cú chạm): giữ nút Chia sẻ để bấm lại, không đổi sang Tải ảnh; ảnh vẽ sẵn lúc hộp trúng mở', async () => {
    fx.card = { png: 'data:image/png;base64,AA', file: new File(['x'], 'a.png'), fileName: 'tubu-tree-trung-thuong.png' };
    const share = vi.fn().mockRejectedValueOnce(new DOMException('no gesture', 'NotAllowedError')).mockResolvedValueOnce(undefined);
    Object.assign(navigator, { canShare: () => true, share });
    try {
      const root = await openWheel();
      const dialog = await spinTo(root, winGift());
      await flush();
      expect(fx.render).toHaveBeenCalledTimes(1);
      await act(async () => click(button(dialog, 'Chia sẻ')));
      await flush();
      expect(button(dialog, 'Chia sẻ')).toBeDefined();
      expect([...dialog.querySelectorAll('a')].some((a) => a.textContent?.includes('Tải ảnh'))).toBe(false);
      await act(async () => click(button(dialog, 'Chia sẻ')));
      await flush();
      expect(share).toHaveBeenCalledTimes(2);
      expect(fx.render).toHaveBeenCalledTimes(1);
    } finally {
      Object.assign(navigator, { canShare: undefined, share: undefined });
    }
  });

  it('trình duyệt không vẽ được ảnh: chỉ còn Sao chép link', async () => {
    const root = await openWheel();
    const dialog = await spinTo(root, winGift());
    await act(async () => click(button(dialog, 'Chia sẻ')));
    await flush();
    expect([...dialog.querySelectorAll('a')].some((a) => a.textContent?.includes('Tải ảnh'))).toBe(false);
    expect(button(dialog, 'Sao chép link')).toBeDefined();
  });
});

describe('Vòng quay đóng mà khách còn quà (web)', () => {
  const NONE = 'Hiện chưa có sự kiện quay quà nào.';
  const GIFTS = '/event-wheel/gifts';
  const gift = (over: object = {}) => ({ id: 'c9', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-05T00:00:00Z', live: true, sub: 'Còn 5 ngày để nhận', ...over });
  const serve = (gifts: object[] | Error) =>
    m.get.mockImplementation(async (url: string) => {
      if (url === '/event-wheel/active') return { slug: null };
      if (url === GIFTS && !(gifts instanceof Error)) return { gifts };
      throw gifts instanceof Error ? gifts : new Error(`lạ: ${url}`);
    });
  const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });
  const open = async (slug?: string) => {
    const root = render(<EventWheelView slug={slug} />);
    for (let i = 0; i < 4; i += 1) await flush();
    return root;
  };

  it('hết sự kiện: /quay-qua hiện Túi quà, bấm Nhận quà ngay đưa đúng món vào giỏ rồi mở giỏ', async () => {
    serve([gift()]);
    m.post.mockResolvedValue({ ok: true });
    const root = await open();
    expect(root.textContent).toContain('Túi quà của tôi');
    expect(root.textContent).toContain('Còn 5 ngày để nhận');
    expect(root.textContent).not.toContain(NONE);
    expect(root.querySelector('[data-testid=wheel]')).toBeNull();
    await act(async () => click(button(root, 'Nhận quà ngay')));
    expect(m.post).toHaveBeenCalledWith('/event-wheel/gifts/c9/cart', expect.objectContaining({ on: true, platform: 'web' }));
    expect(m.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('cờ tắt, mở link /su-kien/<slug>: 404 thì vẫn hiện Túi quà; quà đang trong giỏ chỉ mở giỏ', async () => {
    serve([gift({ status: 'IN_CART' })]);
    m.post.mockRejectedValue(httpError(404, 'Sự kiện chưa mở hoặc đã kết thúc.'));
    const root = await open('christmas-2026');
    expect(root.textContent).toContain('Ly tre');
    m.post.mockClear();
    await act(async () => click(button(root, 'Xem giỏ')));
    expect(m.post).not.toHaveBeenCalled();
    expect(m.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('khách không có quà: thấy đúng câu như cũ', async () => {
    serve([]);
    const root = await open();
    expect(root.textContent).toContain(NONE);
    expect(root.textContent).not.toContain('Túi quà');
  });

  it('khách chưa đăng nhập: thấy như cũ, không hỏi Túi quà', async () => {
    m.phase = 'guest';
    serve([gift()]);
    const root = await open();
    expect(root.textContent).toContain(NONE);
    expect(m.get).not.toHaveBeenCalledWith(GIFTS);
  });

  it('máy chủ lỗi 500: báo lỗi thật, không nói vòng quay đã đóng', async () => {
    serve([gift()]);
    m.post.mockRejectedValue(httpError(500, 'Máy chủ đang bận'));
    const root = await open('christmas-2026');
    expect(root.textContent).toContain('Máy chủ đang bận');
    expect(root.textContent).not.toContain('Túi quà');
  });

  it('hỏi Túi quà bị lỗi: báo lỗi, không nói là không có sự kiện (khách còn quà sẽ tưởng mất)', async () => {
    serve(new Error('mất mạng'));
    const root = await open();
    expect(root.textContent).toContain('mất mạng');
    expect(root.textContent).not.toContain(NONE);
  });

  it('hai quà cùng tên: bấm món nào đưa đúng món đó vào giỏ', async () => {
    serve([gift({ id: 'moi' }), gift({ id: 'cu' })]);
    m.post.mockResolvedValue({ ok: true });
    const root = await open();
    await act(async () => click([...root.querySelectorAll('button')].filter((b) => b.textContent === 'Nhận quà ngay')[1]!));
    expect(m.post.mock.calls.at(-1)![0]).toBe('/event-wheel/gifts/cu/cart');
  });
});

describe('Mặt vòng quay "Đèn lễ hội" (web)', () => {
  const rich = () => {
    const s = state();
    s.event = { ...s.event, startsAt: '2026-12-20T17:00:00Z', endsAt: '2026-12-31T17:00:00Z', dailyCheckin: true } as typeof s.event;
    s.prizes = [
      { id: 'p1', label: '2.000 Điểm Xanh', type: 'POINTS', d: 'M0 0Z', angle: 90, text: '2.000 Điểm Xanh', fill: '#8c1c13' },
      { id: 'p2', label: 'Nước giặt cho bé Pineboo 2,1L', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 150, text: 'x', fill: '#1f4d35', shortLabel: 'Pineboo/2,1L', imageUrl: 'https://cdn.example.vn/pineboo.jpg' },
      { id: 'p3', label: 'Dầu gội thảo dược PƠ LANG 300g', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 210, text: 'x', fill: '#1f4d35', imageUrl: null },
      { id: 'p4', label: 'Chúc may mắn lần sau', type: 'NONE', d: 'M0 0Z', angle: 270, text: 'x', fill: '#1f4d35' },
    ] as typeof s.prizes;
    return s;
  };
  async function open() {
    m.post.mockResolvedValue({ ...rich(), welcomeText: '' });
    const root = render(<EventWheelView />);
    await flush();
    await flush();
    return root;
  }

  it('mỗi ô có tên đầy đủ làm aria-label; nhãn trên ô là nhãn ngắn 2 dòng', async () => {
    const root = await open();
    const names = [...root.querySelectorAll('[data-testid=wheel] [role=img]')].map((g) => g.getAttribute('aria-label'));
    expect(names).toEqual(['2.000 Điểm Xanh', 'Nước giặt cho bé Pineboo 2,1L', 'Dầu gội thảo dược PƠ LANG 300g', 'Chúc may mắn lần sau']);
    const texts = [...root.querySelectorAll('[data-testid=wheel] text')].map((t) => t.textContent);
    expect(texts).toEqual(expect.arrayContaining(['2.000', 'điểm', 'Pineboo', '2,1L', 'May mắn', 'lần sau']));
    expect(texts).not.toContain('Nước giặt cho bé Pineboo 2,1L');
  });

  it('quà hiện vật có ảnh tải lười; ảnh lỗi thì rơi về hộp quà vẽ sẵn, không còn ảnh gãy', async () => {
    const root = await open();
    const imgs = root.querySelectorAll<HTMLImageElement>('[data-testid=wheel] img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.getAttribute('loading')).toBe('lazy');
    expect(imgs[0]!.getAttribute('alt')).toBe('');
    // Lần lỗi đầu thử ảnh gốc, lần hai mới bỏ ảnh.
    await act(async () => void root.querySelector('[data-testid=wheel] img')?.dispatchEvent(new Event('error')));
    await act(async () => void root.querySelector('[data-testid=wheel] img')?.dispatchEvent(new Event('error')));
    expect(root.querySelectorAll('[data-testid=wheel] img')).toHaveLength(0);
  });

  it('nút chính: QUAY NGAY + Còn N lượt; dòng phụ dưới tên sự kiện đúng nguyên văn', async () => {
    const root = await open();
    const cta = button(root, 'QUAY NGAYCòn 3 lượt');
    expect(cta.getAttribute('aria-label')).toBe('QUAY NGAY. Còn 3 lượt');
    expect(root.textContent).toContain('21/12 – 31/12 · Điểm danh mỗi ngày thêm 1 lượt');
  });
});
