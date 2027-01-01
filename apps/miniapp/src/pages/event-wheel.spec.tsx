import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), navigate: vi.fn(), notify: vi.fn(), open: vi.fn(), copy: vi.fn(), attr: vi.fn(), share: vi.fn(), shareWeb: vi.fn(), haptic: vi.fn(), linkZalo: vi.fn(), at: { pathname: '/quay-qua', search: '' } }));
vi.mock('../utils/entry-source', () => ({ getSessionAttribution: m.attr }));
vi.mock('../store/auth', () => ({
  useAuthStore: (pick: (s: object) => unknown) => pick({ user: { referralCode: 'KHACH01', phone: '0901234567', name: 'Nguyễn Văn An' }, linkZalo: m.linkZalo }),
}));
vi.mock('../utils/haptic', () => ({ haptic: m.haptic }));
vi.mock('zmp-ui', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useNavigate: () => m.navigate,
  useLocation: () => m.at,
}));
vi.mock('../services/zmp-bridge', () => ({
  isAllowedExternalUrl: (url: string) => new URL(url).hostname === 'zalo.me',
  openExternal: m.open,
  shareLink: m.share,
  shareWebLink: m.shareWeb,
}));
vi.mock('../utils/clipboard', () => ({ copyText: m.copy }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('../services/api', () => ({ getErrorMessage: (e: Error) => e.message }));
vi.mock('../hooks/use-notify', () => ({ useNotify: () => ({ notify: m.notify }) }));
vi.mock('../hooks/use-auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('../components/ui/auth-gate', () => ({ AuthPhaseView: () => null }));
vi.mock('../components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('../components/ui/button', () => ({
  Button: ({ children, onPress, disabled, loading, 'aria-label': label }: { children: ReactNode; onPress?: () => void; disabled?: boolean; loading?: boolean; 'aria-label'?: string }) => (
    <button aria-label={label} disabled={disabled || loading} onClick={onPress}>{children}</button>
  ),
}));
vi.mock('../components/ui/bottom-sheet', () => ({
  BottomSheet: ({ open, title, description, footer, children }: { open: boolean; title: string; description: string; footer: ReactNode; children?: ReactNode }) =>
    open ? <div role="dialog" aria-label={title}>{children}{description}{footer}</div> : null,
}));

import { TET_BANH, TET_DAO, TET_MAI } from '@tubutree/app-core/commerce/wheel-decor';
import EventWheelPage from './event-wheel';
import NotFoundPage from './not-found';

const mission = (code: string, title: string, over: object = {}) => ({ code, title, url: 'https://shopee.vn/pineboo', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null, ...over });
const groups = (shopee: object[], rest: object[] = []) => [
  { title: 'Shopee · Ưu tiên', collapsed: false, items: shopee },
  ...(rest.length ? [{ title: 'Xem thêm kênh khác', collapsed: true, items: rest }] : []),
];
const state = (me: object = {}) => ({
  event: { slug: 'christmas-2026', title: 'Vòng quay Giáng Sinh 2026', themeKey: 'christmas', color: null, hero: '#8c1c13', accent: '#1f4d35', bannerImage: null, endsAt: '2027-01-01T00:00:00Z', rules: ['Một quà hiện vật mỗi số điện thoại.'], open: true, welcomeTickets: 3, giftClaimExpireDays: 7 },
  prizes: [
    { id: 'p1', label: '50 Điểm Xanh', type: 'POINTS', d: 'M0 0Z', angle: 90, text: '50 Điểm Xanh', fill: '#8c1c13' },
    { id: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 270, text: 'Ly tre', fill: '#1f4d35' },
  ],
  milestones: [{ at: 3, name: 'Rương Bạc', labels: [], opened: false }, { at: 5, name: 'Rương Vàng', labels: [], opened: false }],
  me: { tickets: 3, spins: 0, groups: groups([mission('FOLLOW_SHOPEE_PINEBOO', 'Follow Shopee Pineboo')], [mission('FOLLOW_X_TUBUTREE', 'Follow X')]), gifts: [], ...me },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.attr.mockReturnValue(null);
  m.get.mockResolvedValue({ slug: 'christmas-2026' });
  m.open.mockResolvedValue(undefined);
  m.copy.mockResolvedValue(true);
  m.share.mockResolvedValue(undefined);
  m.shareWeb.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe('Trang quay quà (Mini App)', () => {
  it('mở từ dòng trong app (qua route * như máy khách): lượt quay ghi nguồn của màn, giữ chiến dịch và mã giới thiệu đã mở app', async () => {
    m.attr.mockReturnValue({ source: 'zalo-ads', campaign: 'noel', refCode: 'CTV01' });
    m.at = { pathname: '/quay-qua', search: '?src=tai-khoan' };
    m.post.mockImplementation((p: string) => (p.endsWith('/enter') ? Promise.resolve({ ...state(), welcomeText: '' }) : new Promise(() => undefined)));
    render(<NotFoundPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' }));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/events/christmas-2026/spin', { platform: 'miniapp', source: 'tai-khoan', campaign: 'noel', ref: 'CTV01', key: expect.any(String) });
  });

  it('link sâu không phải dòng trong app: nguồn vẫn là nguồn mở app đã suy từ link (ref, card), không bị tham số lẻ trên link thay', async () => {
    m.attr.mockReturnValue({ source: 'card-2610', campaign: 'noel' });
    m.post.mockImplementation((p: string) => (p.endsWith('/enter') ? Promise.resolve({ ...state(), welcomeText: '' }) : new Promise(() => undefined)));
    render(<EventWheelPage path="/quay-qua" search="?card=2610&utm_campaign=noel" />);
    fireEvent.click(await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' }));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/events/christmas-2026/spin', { platform: 'miniapp', source: 'card-2610', campaign: 'noel', key: expect.any(String) });
  });

  it.each([['tet', true], ['tet-am', true], ['christmas', false]])('mùa "%s": mai, đào, bánh chưng quanh vòng = %s', async (themeKey, drawn) => {
    const s = state();
    m.post.mockResolvedValue({ ...s, event: { ...s.event, themeKey }, welcomeText: '' });
    const { container } = render(<EventWheelPage path="/quay-qua" />);
    await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' });
    for (const c of [TET_MAI, TET_DAO, TET_BANH]) expect(container.querySelector(`svg path[fill="${c}"]`) !== null).toBe(drawn);
  });

  it.each([['womens_day', true], ['custom', false]])('mùa "%s": hoa đào hồng = %s, không mai, không bánh', async (themeKey, drawn) => {
    const s = state();
    m.post.mockResolvedValue({ ...s, event: { ...s.event, themeKey }, welcomeText: '' });
    const { container } = render(<EventWheelPage path="/quay-qua" />);
    await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' });
    expect(container.querySelector(`svg path[fill="${TET_DAO}"]`) !== null).toBe(drawn);
    for (const c of [TET_MAI, TET_BANH]) expect(container.querySelector(`svg path[fill="${c}"]`)).toBeNull();
  });

  it('lần đầu vào: báo 3 lượt chào mừng và nút quay ghi số lượt', async () => {
    m.post.mockResolvedValue({ ...state(), welcomeText: 'Chào mừng! Bạn nhận ngay 3 lượt quay Giáng Sinh miễn phí' });
    render(<EventWheelPage path="/quay-qua" />);
    expect(await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' })).toBeEnabled();
    expect(m.post).toHaveBeenCalledWith('/event-wheel/events/christmas-2026/enter', undefined);
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'Chào mừng! Bạn nhận ngay 3 lượt quay Giáng Sinh miễn phí' }));
  });

  it('đường dẫn /su-kien/<slug> dùng thẳng slug, không hỏi sự kiện đang mở', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/su-kien/christmas-2026" />);
    await screen.findByText('Vòng quay Giáng Sinh 2026');
    expect(m.get).not.toHaveBeenCalledWith('/event-wheel/active');
  });

  it('hết lượt còn nhiệm vụ: nút chính và vòng đưa khách xuống nhiệm vụ, nhiệm vụ nằm trước rương', async () => {
    m.post.mockResolvedValue({ ...state({ tickets: 0 }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const cta = await screen.findByRole('button', { name: 'Hết lượt, làm nhiệm vụ để quay tiếp' });
    const scroll = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scroll;
    fireEvent.click(cta);
    fireEvent.click(screen.getByRole('button', { name: 'Chạm vòng để quay' }));
    expect(scroll).toHaveBeenCalledTimes(2);
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    expect(screen.getByText('Pineboo').compareDocumentPosition(screen.getByText('Đã quay 0 lượt')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('chạm vào vòng (chữ QUAY) cũng quay, đổi trạng thái ngay; quá 8 giây thì báo chậm và Thử lại gửi đúng khoá cũ', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const wheel = await screen.findByRole('button', { name: 'Chạm vòng để quay' });
    vi.useFakeTimers();
    m.post.mockClear();
    m.post.mockReturnValue(new Promise(() => undefined));
    act(() => void fireEvent.click(wheel));
    expect(screen.getByRole('button', { name: 'Đang quay…' })).toBeDisabled();
    act(() => void fireEvent.click(wheel));
    expect(m.post).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(8100));
    expect(screen.getByRole('alert')).toHaveTextContent('lượt này không bị trừ hai lần');
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Thử lại' })));
    expect(m.post).toHaveBeenCalledTimes(2);
    expect(m.post.mock.calls[1]![1]).toEqual(m.post.mock.calls[0]![1]);
  });

  describe('sự kiện bắt buộc Zalo, phiên chưa nối Zalo', () => {
    const LINK = 'Đăng nhập bằng Zalo';
    const enter = '/event-wheel/events/christmas-2026/enter';

    it('một nút nối Zalo, không mời làm nhiệm vụ, mở rương hay báo hết lượt', async () => {
      m.post.mockResolvedValue({ ...state({ tickets: 0, spins: 3, needsPhone: true, needsZalo: true, groups: [] }), welcomeText: '' });
      render(<EventWheelPage path="/su-kien/christmas-2026" />);
      expect(await screen.findAllByRole('button', { name: LINK })).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Mở Rương Bạc' })).toBeNull();
      expect(screen.queryByText(/dùng hết/)).toBeNull();
      expect(screen.queryByText(/cần thêm số điện thoại/)).toBeNull();
      expect(m.get).not.toHaveBeenCalledWith('/event-quests/christmas-2026');
    });

    it('nhiệm vụ bị ẩn tới khi nối xong; nối xong vào lại sự kiện, nhận lượt chào mừng và hiện nhiệm vụ', async () => {
      m.post.mockResolvedValue({ ...state({ needsZalo: true }), welcomeText: '' });
      render(<EventWheelPage path="/su-kien/christmas-2026" />);
      const link = await screen.findByRole('button', { name: LINK });
      expect(screen.queryByText('Pineboo')).toBeNull();
      m.linkZalo.mockResolvedValue(true);
      m.post.mockClear();
      m.post.mockResolvedValue({ ...state(), welcomeText: 'Chào mừng!' });
      await act(async () => fireEvent.click(link));
      expect(m.post).toHaveBeenCalledWith(enter, undefined);
      expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'Chào mừng!' }));
      expect(screen.queryByRole('button', { name: LINK })).toBeNull();
      expect(screen.getByText('Pineboo')).toBeInTheDocument();
    });

    it('chưa nối được: báo thử lại, không gọi lại sự kiện, nút còn đó', async () => {
      m.post.mockResolvedValue({ ...state({ needsZalo: true }), welcomeText: '' });
      render(<EventWheelPage path="/su-kien/christmas-2026" />);
      const link = await screen.findByRole('button', { name: LINK });
      m.post.mockClear();
      m.linkZalo.mockResolvedValue(false);
      await act(async () => fireEvent.click(link));
      expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
      expect(m.post).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: LINK })).toBeInTheDocument();
    });

    it('sự kiện vừa bật bắt buộc Zalo lúc trang đang mở: nhận lượt bị từ chối thì hiện nút nối Zalo thay cho lỗi', async () => {
      m.post.mockResolvedValue({ ...state({ groups: groups([mission('FOLLOW_SHOPEE_PINEBOO', 'Follow Shopee Pineboo', { kind: 'claim', label: 'Nhận +1 lượt' })]) }), welcomeText: '' });
      render(<EventWheelPage path="/su-kien/christmas-2026" />);
      const claim = await screen.findByRole('button', { name: 'Nhận lượt Pineboo trên Shopee' });
      m.post.mockRejectedValue(Object.assign(new Error('Bạn đăng nhập bằng Zalo để quay nhé.'), { response: { status: 400, data: { code: 'NEED_ZALO' } } }));
      m.get.mockResolvedValue(state({ needsZalo: true }));
      await act(async () => fireEvent.click(claim));
      expect(await screen.findByRole('button', { name: LINK })).toBeInTheDocument();
      expect(m.notify).not.toHaveBeenCalled();
    });
  });

  it('quay: chờ vòng dừng rồi mới hiện kết quả với nút Quay tiếp', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' });
    vi.useFakeTimers();
    m.post.mockResolvedValue({ result: { id: 's1', prizeId: 'p1', label: '50 Điểm Xanh', type: 'POINTS' }, state: state({ tickets: 2, spins: 1 }) });
    await act(async () => fireEvent.click(btn));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => vi.advanceTimersByTime(4300));
    expect(screen.getByRole('dialog', { name: '50 Điểm Xanh' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quay tiếp · còn 2 lượt' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'QUAY NGAY. Còn 2 lượt' })).toBeInTheDocument();
  });

  it('mất mạng lúc quay: bấm lại gửi đúng khoá cũ', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' });
    m.post.mockClear();
    m.post.mockRejectedValue(new Error('mất mạng'));
    await act(async () => fireEvent.click(btn));
    await waitFor(() => expect(btn).toBeEnabled());
    await act(async () => fireEvent.click(btn));
    expect(m.post).toHaveBeenCalledTimes(2);
    expect(m.post.mock.calls[0]![1]).toEqual(m.post.mock.calls[1]![1]);
  });

  it('nhiệm vụ kênh ngoài Zalo: không điều hướng ra ngoài, chép link, ghi mốc ở máy chủ, nút chuyển sang chờ', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const [open] = await screen.findAllByRole('button', { name: 'Chép link Pineboo trên Shopee' });
    m.post.mockResolvedValue(state({ groups: groups([mission('FOLLOW_SHOPEE_PINEBOO', 'Follow Shopee Pineboo', { kind: 'claim', label: 'Nhận +1 lượt', waitMs: 5000 })]) }));
    await act(async () => fireEvent.click(open!));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/missions/FOLLOW_SHOPEE_PINEBOO/start', { slug: 'christmas-2026' });
    expect(m.copy).toHaveBeenCalledWith('https://shopee.vn/pineboo');
    expect(m.open).not.toHaveBeenCalled();
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('Đã sao chép link kênh') }));
    expect(await screen.findByRole('button', { name: /Chờ \d giây/ })).toBeDisabled();
  });

  it.each([[true, 'success'], [false, 'warning']])('nhiệm vụ Google Maps: chép link, chữ không nói follow hay theo dõi (chép được: %s)', async (copied, type) => {
    const url = 'https://search.google.com/local/writereview?placeid=x';
    const maps = mission('FOLLOW_GOOGLEMAPS_TUBUTREE', 'Ghé Tubu Tree trên Google Maps', { url, label: 'Ghé xem' });
    m.copy.mockResolvedValue(copied);
    m.post.mockResolvedValue({ ...state({ groups: groups([maps]) }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'Chép link Tubu Tree trên Google Maps' });
    await act(async () => void fireEvent.click(btn));
    expect(m.copy).toHaveBeenCalledWith(url);
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/missions/FOLLOW_GOOGLEMAPS_TUBUTREE/start', { slug: 'christmas-2026' });
    const said = m.notify.mock.calls.at(-1)![0] as { text: string; type: string };
    expect(said.type).toBe(type);
    expect(said.text).toMatch(/quay lại nhận lượt/);
    expect(said.text).not.toMatch(/theo dõi|follow|đánh giá/i);
  });

  it('thẻ Google Maps nói lượt không phụ thuộc đánh giá, có nút chép link trang cửa hàng và bấm không cộng lượt; không có nhiệm vụ thì không có thẻ', async () => {
    const maps = mission('FOLLOW_GOOGLEMAPS_TUBUTREE', 'Ghé Tubu Tree trên Google Maps', { url: 'https://search.google.com/local/writereview?placeid=x', label: 'Ghé xem' });
    m.post.mockResolvedValue({ ...state({ groups: groups([maps]) }), welcome: 0 });
    const first = render(<EventWheelPage path="/quay-qua" />);
    expect(await screen.findByText(/không phụ thuộc bạn có viết đánh giá hay chấm mấy sao/)).toBeInTheDocument();
    const calls = m.post.mock.calls.length;
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Chép link trang cửa hàng' })));
    expect(m.copy).toHaveBeenCalledWith('https://maps.app.goo.gl/YvyHoDZ2NQi9TxuHA');
    expect(m.post.mock.calls).toHaveLength(calls);
    first.unmount();

    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    await screen.findByText('Pineboo');
    expect(screen.queryByText(/đánh giá/)).toBeNull();
  });

  it('nhiệm vụ kênh Zalo: mở qua cầu nối Zalo, không chép link', async () => {
    const zalo = mission('FOLLOW_ZALO_OA', 'Quan tâm Zalo OA', { url: 'https://zalo.me/tubutree' });
    m.post.mockResolvedValue({ ...state({ groups: groups([zalo]) }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const open = await screen.findByRole('button', { name: 'Theo dõi OA trên Zalo' });
    await act(async () => void fireEvent.click(open));
    expect(m.open).toHaveBeenCalledWith('https://zalo.me/tubutree');
    expect(m.copy).not.toHaveBeenCalled();
  });

  it('nhiệm vụ Mời bạn: share sheet Zalo gửi link vòng quay WEB có mã của khách, không sang trang Tài khoản (link Mini App)', async () => {
    const invite = mission('REFER_FRIEND', 'Mời bạn quay', { kind: 'go', label: 'Mời bạn', to: 'invite', url: null });
    m.post.mockResolvedValue({ ...state({ groups: groups([invite]) }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'Mời bạn mới' });
    await act(async () => void fireEvent.click(btn));
    expect(m.shareWeb).toHaveBeenCalledWith('https://tubutree.com/su-kien/christmas-2026?src=share&ref=KHACH01');
    expect(m.navigate).not.toHaveBeenCalled();
  });

  it('nhiệm vụ Mời bạn: khách đóng share sheet (huỷ -2003) thì im lặng; lỗi khác thì báo', async () => {
    const invite = mission('REFER_FRIEND', 'Mời bạn quay', { kind: 'go', label: 'Mời bạn', to: 'invite', url: null });
    m.post.mockResolvedValue({ ...state({ groups: groups([invite]) }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'Mời bạn mới' });
    m.shareWeb.mockRejectedValueOnce({ code: -2003 });
    await act(async () => void fireEvent.click(btn));
    expect(m.notify).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    m.shareWeb.mockRejectedValueOnce(new Error('Không mở được'));
    await act(async () => void fireEvent.click(btn));
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'Không mở được', type: 'error' }));
  });

  it('nhiệm vụ đi tới màn khác (mua hàng): vẫn chuyển màn', async () => {
    const shop = mission('ORDER_199K', 'Đơn từ 199k', { kind: 'go', label: 'Mua sắm', to: 'products', url: null });
    m.post.mockResolvedValue({ ...state({ groups: groups([shop]) }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'Mua Đơn từ 199k' });
    await act(async () => void fireEvent.click(btn));
    expect(m.navigate).toHaveBeenCalledWith('/browse');
    expect(m.shareWeb).not.toHaveBeenCalled();
  });

  it('một thẻ Nhiệm vụ như web: việc xong không hiện, tối đa 5 việc, Xem thêm, tiến độ, 3 cột cố định', async () => {
    const codes = ['SHOPEE_TUBUTREE', 'TIKTOK_TUBUTREE', 'X_TUBUTREE', 'YOUTUBE_TUBUTREE', 'INSTAGRAM_TUBUTREE', 'LAZADA_FUWA3E', 'FACEBOOK_TUBUTREE'];
    const items = codes.map((c, i) => mission(`FOLLOW_${c}`, c, i === 0 ? { kind: 'done', label: 'Đã nhận' } : {}));
    m.post.mockResolvedValue({ ...state({ groups: groups(items.slice(0, 2), items.slice(2)) }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const box = await screen.findByRole('region', { name: 'Nhiệm vụ' });
    expect(box.textContent).toContain('Đã làm 1/7');
    expect(box.querySelectorAll('li')).toHaveLength(5);
    expect([...box.querySelectorAll('li > div')].every((x) => (x as HTMLElement).style.gridTemplateColumns === '1.75rem minmax(0,1fr) 6rem')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm 1 nhiệm vụ' }));
    expect(box.querySelectorAll('li')).toHaveLength(6);
  });

  it('túi quà: còn hạn thì có Nhận quà ngay, bấm đưa vào giỏ', async () => {
    const gift = { id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận' };
    m.post.mockResolvedValue({ ...state({ gifts: [gift] }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    expect(await screen.findByText('Còn 7 ngày để nhận')).toBeInTheDocument();
    m.post.mockResolvedValue({ ok: true });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Nhận quà ngay' })));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/gifts/c1/cart', expect.objectContaining({ on: true, platform: 'miniapp' }));
    expect(m.navigate).toHaveBeenCalledWith('/cart');
  });

  it('đủ mốc 3 lượt thì có đúng một nút mở Rương Bạc', async () => {
    m.post.mockResolvedValue({ ...state({ spins: 3 }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    expect(await screen.findByRole('button', { name: 'Mở Rương Bạc' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mở Rương Vàng' })).toBeNull();
  });

  it('thanh tiến độ rương có tên đọc được, cùng tên với web (axe aria-progressbar-name)', async () => {
    m.post.mockResolvedValue({ ...state({ spins: 3 }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const bar = await screen.findByRole('progressbar', { name: 'Tiến độ mở rương' });
    expect(bar).toHaveAttribute('aria-valuenow', '3');
  });

  const openWheel = async (s: object) => {
    m.post.mockResolvedValue({ ...s, welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    await screen.findByText('Vòng quay Giáng Sinh 2026');
  };
  const physicalWin = { id: 's1', prizeId: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', line: 'Chúc mừng bạn nhận được Ly tre! Quà đã nằm trong giỏ, giữ đến 29/12.' };
  const gift = (status: string) => ({ id: 'c1', label: 'Ly tre', status, expiresAt: '2027-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận' });

  it('quay: gửi kèm nguồn mở app (src, utm, ref) và nền tảng miniapp', async () => {
    m.attr.mockReturnValue({ source: 'zalo-ban-be', campaign: 'xmas-wheel-2026', medium: 'share', refCode: 'ABC12' });
    await openWheel(state());
    m.post.mockReturnValue(new Promise(() => undefined));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' })));
    expect(m.post.mock.calls.at(-1)![0]).toBe('/event-wheel/events/christmas-2026/spin');
    expect(m.post.mock.calls.at(-1)![1]).toMatchObject({ source: 'zalo-ban-be', campaign: 'xmas-wheel-2026', medium: 'share', ref: 'ABC12', platform: 'miniapp', key: expect.any(String) });
  });

  it('quay: nguồn thiếu thì bỏ khỏi thân gửi, không gửi trường rỗng', async () => {
    m.attr.mockReturnValue({ source: 'oa' });
    await openWheel(state());
    m.post.mockReturnValue(new Promise(() => undefined));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' })));
    expect(m.post.mock.calls.at(-1)![1]).toEqual({ source: 'oa', platform: 'miniapp', key: expect.any(String) });
  });

  it('quay: mở app không kèm nguồn thì chỉ gửi nền tảng và khoá', async () => {
    await openWheel(state());
    m.post.mockReturnValue(new Promise(() => undefined));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' })));
    expect(m.post.mock.calls.at(-1)![1]).toEqual({ platform: 'miniapp', key: expect.any(String) });
  });

  it('Nhận quà ngay: gửi kèm nguồn mở app', async () => {
    m.attr.mockReturnValue({ source: 'oa', refCode: 'ABC12' });
    await openWheel(state({ gifts: [gift('AVAILABLE')] }));
    m.post.mockResolvedValue({ ok: true });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Nhận quà ngay' })));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/gifts/c1/cart', { source: 'oa', ref: 'ABC12', platform: 'miniapp', on: true });
  });

  it('trúng quà hiện vật đã tự vào giỏ: nút Xem giỏ hàng, chỉ mở giỏ, không gọi lại lệnh đưa vào giỏ', async () => {
    await openWheel(state());
    vi.useFakeTimers();
    m.post.mockResolvedValue({ result: physicalWin, state: state({ tickets: 2, spins: 1, gifts: [gift('IN_CART')] }) });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' })));
    await act(async () => vi.advanceTimersByTime(4300));
    m.post.mockClear();
    const dialog = screen.getByRole('dialog', { name: 'Ly tre' });
    expect(dialog).toHaveTextContent('Quà đã nằm trong giỏ');
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Xem giỏ hàng' })));
    expect(m.post).not.toHaveBeenCalled();
    expect(m.navigate).toHaveBeenCalledWith('/cart');
  });

  it('túi quà: quà đã trong giỏ có nút Xem giỏ, chỉ mở giỏ, không gọi lệnh đưa vào giỏ', async () => {
    await openWheel(state({ gifts: [gift('IN_CART')] }));
    m.post.mockClear();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Xem giỏ' })));
    expect(m.post).not.toHaveBeenCalled();
    expect(m.navigate).toHaveBeenCalledWith('/cart');
  });

  it('đủ lượt mở rương: có câu mời mở rương phía trên nút mở rương', async () => {
    await openWheel(state({ spins: 3 }));
    const line = screen.getByText('Bạn đã quay đủ 3 lượt! Mở Rương Bạc để nhận thêm một món quà nhỏ.');
    const button = screen.getByRole('button', { name: 'Mở Rương Bạc' });
    expect(line.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('hết lượt và không còn nhiệm vụ: nút Đã hết lượt quay bị khoá và có lời cảm ơn', async () => {
    await openWheel(state({ tickets: 0, spins: 3, groups: [] }));
    expect(screen.getByRole('button', { name: 'Đã hết lượt quay' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Bạn đã dùng hết 3 lượt quay. Cảm ơn bạn đã tham gia!');
    fireEvent.click(screen.getByRole('button', { name: 'Xem sản phẩm' }));
    expect(m.navigate).toHaveBeenCalledWith('/browse');
  });

  it('hết lượt khi còn ngày điểm danh: mời mai quay lại', async () => {
    const s = state({ tickets: 0, spins: 3, groups: [] });
    await openWheel({ ...s, event: { ...s.event, dailyCheckin: true, endsAt: '2099-01-01T00:00:00Z' } });
    expect(screen.getByRole('status')).toHaveTextContent('Mai điểm danh để có thêm 1 lượt nhé!');
  });

  it('hết lượt nhưng còn nhiệm vụ chưa xong: giữ chữ làm nhiệm vụ, không có lời cảm ơn', async () => {
    await openWheel(state({ tickets: 0 }));
    expect(screen.getByRole('button', { name: 'Hết lượt, làm nhiệm vụ để quay tiếp' })).toBeEnabled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('sự kiện đã kết thúc: nút Sự kiện đã kết thúc bị khoá và có chữ báo kết thúc', async () => {
    const s = state({ tickets: 0, groups: [] });
    await openWheel({ ...s, event: { ...s.event, open: false, endsAt: '2025-12-31T17:00:00.000Z' } });
    expect(screen.getByRole('button', { name: 'Sự kiện đã kết thúc' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('đã kết thúc ngày 31/12. Quà đã trúng vẫn giữ đủ 7 ngày');
    fireEvent.click(screen.getByRole('button', { name: 'Xem sản phẩm' }));
    expect(m.navigate).toHaveBeenCalledWith('/browse');
  });

  it('sự kiện chưa mở: giữ nút Sự kiện chưa mở, không báo kết thúc', async () => {
    const s = state();
    await openWheel({ ...s, event: { ...s.event, open: false, endsAt: '2099-01-01T00:00:00Z' } });
    expect(screen.getByRole('button', { name: 'Sự kiện chưa mở' })).toBeDisabled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('tài khoản chưa có SĐT: hiện chữ cần thêm số, không có nút quay', async () => {
    await openWheel(state({ tickets: 0, needsPhone: true, groups: [] }));
    expect(screen.getByText(/Để nhận 3 lượt quay, bạn cần thêm số điện thoại vào tài khoản\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Quay \(còn|Hết lượt|Đã hết lượt quay/ })).toBeNull();
    expect(screen.queryByText(/Bạn đã dùng hết/)).toBeNull();
  });
});

describe('Trang quay quà (Mini App): hiệu ứng, mở quà, chia sẻ Zalo', () => {
  const winGift = (over: object = {}) => ({
    result: { id: 's1', prizeId: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', line: 'Quà đã nằm trong giỏ.', imageUrl: 'https://cdn.example.vn/ly-tre.jpg', ...over },
    state: state({ tickets: 2, spins: 1, gifts: [{ id: 'c1', label: 'Ly tre', status: 'IN_CART', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: '' }] }),
  });
  async function spinTo(out: object) {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    const view = render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' });
    vi.useFakeTimers();
    m.post.mockResolvedValue(out);
    await act(async () => fireEvent.click(btn));
    await act(async () => vi.advanceTimersByTime(4300));
    vi.useRealTimers();
    return view;
  }

  beforeEach(() => localStorage.clear());

  it('nút âm thanh dùng công tắc tắt tiếng chung của app (Vườn Xanh), nhớ trên máy', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const sound = await screen.findByRole('button', { name: 'Âm thanh' });
    expect(sound).toHaveAttribute('aria-pressed', 'true');
    await act(async () => fireEvent.click(sound));
    expect(sound).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem('tubu.sfx.muted')).toBe('1');
    await act(async () => fireEvent.click(sound));
    expect(sound).toHaveAttribute('aria-pressed', 'true');
  });

  it('vòng không dùng chuyển động CSS, dừng đúng múi trúng sau ít nhất 5 vòng; trúng thì rung báo', async () => {
    const view = await spinTo(winGift());
    const wheel = view.container.querySelector<SVGElement>('[data-testid=wheel]')!;
    expect(wheel.style.transition).toBe('');
    const deg = Number(/rotate\((-?[\d.]+)deg\)/.exec(wheel.style.transform)![1]);
    expect(deg).toBeGreaterThanOrEqual(1800);
    expect(((deg % 360) + 360) % 360).toBeCloseTo(90);
    expect(m.haptic).toHaveBeenCalledWith('success');
  });

  it('trúng ở mùa Tết: hình rơi là mai, đào, bánh chưng', async () => {
    const out = winGift();
    await spinTo({ ...out, state: { ...out.state, event: { ...out.state.event, themeKey: 'tet-am' } } });
    const bits = [...screen.getByRole('dialog', { name: 'Ly tre' }).querySelectorAll('svg.tubu-confetti')];
    expect(new Set(bits.map((b) => b.querySelector('path')!.getAttribute('fill')))).toEqual(new Set([TET_MAI, TET_DAO, TET_BANH]));
  });

  it('trúng quà hiện vật: bảng có ảnh sản phẩm thật, nút chính Xem giỏ hàng, nút Chia sẻ mở share sheet Zalo với link mời WEB có mã của khách (không link Mini App)', async () => {
    await spinTo(winGift({ id: 'ckspin0000000000000001' }));
    const dialog = screen.getByRole('dialog', { name: 'Ly tre' });
    expect(dialog.querySelector('img')!.getAttribute('src')).toContain('ly-tre.jpg');
    const buttons = within(dialog).getAllByRole('button').map((b) => b.textContent);
    expect(buttons).toEqual(['Xem giỏ hàng', 'Chia sẻ']);
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Chia sẻ' })));
    // w = mã lượt trúng: thẻ chia sẻ của trang web hiện tên + ảnh quà.
    expect(m.shareWeb).toHaveBeenCalledWith('https://tubutree.com/su-kien/christmas-2026?src=share&ref=KHACH01&w=ckspin0000000000000001');
    expect(m.share).not.toHaveBeenCalled();
    expect(JSON.stringify(m.shareWeb.mock.calls)).not.toMatch(/0901234567|Nguyễn Văn An|zalo\.me/);
  });

  it('chạm đúp nút quay: chỉ một lệnh quay, một lần báo trúng', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' });
    vi.useFakeTimers();
    m.post.mockClear();
    m.post.mockResolvedValue(winGift());
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    await act(async () => vi.advanceTimersByTime(4300));
    vi.useRealTimers();
    expect(m.post.mock.calls.filter(([url]) => String(url).endsWith('/spin'))).toHaveLength(1);
    expect(m.haptic.mock.calls.filter(([level]) => level === 'success')).toHaveLength(1);
  });

  it('rời trang giữa lúc quay: không rung báo trúng ở trang khác', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    const view = render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' });
    vi.useFakeTimers();
    m.post.mockResolvedValue(winGift());
    await act(async () => fireEvent.click(btn));
    await act(async () => vi.advanceTimersByTime(1000));
    view.unmount();
    await act(async () => vi.advanceTimersByTime(4000));
    vi.useRealTimers();
    expect(m.haptic).not.toHaveBeenCalledWith('success');
  });

  it('chưa có ảnh sản phẩm thì vẽ hộp quà; trúng lượt quay thêm thì không mời chia sẻ', async () => {
    await spinTo(winGift({ prizeId: 'p1', label: 'Thêm 1 lượt', type: 'EXTRA_SPIN', imageUrl: null }));
    const dialog = screen.getByRole('dialog', { name: 'Thêm 1 lượt' });
    expect(dialog.querySelector('img')).toBeNull();
    expect(dialog.querySelector('svg')).not.toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Chia sẻ' })).toBeNull();
  });
});

describe('Vòng quay hết giờ khi trang đang mở (Mini App)', () => {
  const END = '2026-12-31T16:59:00.000Z';
  const at = (open: boolean) => {
    const s = state();
    return { ...s, event: { ...s.event, endsAt: END, open }, welcomeText: '' };
  };

  it('còn lượt mà sự kiện vừa đóng: trang tự hỏi lại máy chủ, tắt nút quay và nói đã kết thúc', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T16:58:00Z') });
    const now = () => at(Date.now() < Date.parse(END));
    m.post.mockImplementation(async () => now());
    m.get.mockImplementation(async () => now());
    render(<EventWheelPage path="/su-kien/christmas-2026" />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    expect(screen.getByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' })).toBeEnabled();
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));
    expect(screen.queryByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Xem sản phẩm' })).toBeEnabled();
  });

  it('token hết hạn đúng lúc hỏi lại (máy chủ trả me: null), khách còn thiếu số: vẫn nói đã kết thúc, không kẹt ở màn chờ, không mời thêm số', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T16:58:00Z') });
    const now = () => at(Date.now() < Date.parse(END));
    m.post.mockImplementation(async () => ({ ...now(), me: { ...now().me, needsPhone: true } }));
    m.get.mockImplementation(async () => ({ ...now(), me: null }));
    render(<EventWheelPage path="/su-kien/christmas-2026" />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    expect(document.body.textContent).toContain('bạn cần thêm số điện thoại');
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));
    expect(screen.queryByText('Đang mở vòng quay…')).toBeNull();
    expect(screen.getByRole('button', { name: 'Xem sản phẩm' })).toBeEnabled();
    expect(document.body.textContent).not.toContain('bạn cần thêm số điện thoại');
  });

  it('đủ lượt mà chưa mở rương: đã kết thúc thì thôi mời mở, vì máy chủ từ chối', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T16:58:00Z') });
    const now = () => ({ ...at(Date.now() < Date.parse(END)), me: state({ spins: 3 }).me });
    m.post.mockImplementation(async () => now());
    m.get.mockImplementation(async () => now());
    render(<EventWheelPage path="/su-kien/christmas-2026" />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    expect(document.body.textContent).toContain('Bạn đã quay đủ 3 lượt!');
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));
    expect(document.body.textContent).not.toContain('Bạn đã quay đủ 3 lượt!');
  });

  it('sự kiện bị tắt hẳn (404) lúc hỏi lại: về màn đã đóng, không gọi lặp', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T16:58:00Z') });
    m.post.mockImplementation(async () => at(true));
    render(<EventWheelPage path="/su-kien/christmas-2026" />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    const gone = Object.assign(new Error('Sự kiện chưa mở'), { response: { status: 404 }, status: 404 });
    m.get.mockImplementation(async (url: string) => {
      if (url === '/event-wheel/gifts') return { gifts: [] };
      throw gone;
    });
    m.post.mockRejectedValue(gone);
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));
    expect(screen.queryByRole('button', { name: /^QUAY NGAY/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Xem sản phẩm' })).toBeEnabled();
    m.get.mockClear();
    await act(async () => void (await vi.advanceTimersByTimeAsync(180_000)));
    expect(m.get).not.toHaveBeenCalled();
  });

  it('không còn sự kiện nào: ngoài Thử lại còn có đường sang sản phẩm', async () => {
    m.get.mockImplementation(async (url: string) => (url === '/event-wheel/active' ? { slug: null } : { gifts: [] }));
    render(<EventWheelPage path="/quay-qua" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem sản phẩm' }));
    expect(m.navigate).toHaveBeenCalledWith('/browse');
  });
});

describe('Vòng quay đóng mà khách còn quà (Mini App)', () => {
  const NONE = 'Hiện chưa có sự kiện quay quà nào.';
  const GIFTS = '/event-wheel/gifts';
  const gift = (over: object = {}) => ({ id: 'c9', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-05T00:00:00Z', live: true, sub: 'Còn 5 ngày để nhận', ...over });
  const httpError = (status: number, message: string) => Object.assign(new Error(message), { response: { status } });
  const serve = (gifts: object[] | Error) =>
    m.get.mockImplementation(async (url: string) => {
      if (url === '/event-wheel/active') return { slug: null };
      if (url === GIFTS && !(gifts instanceof Error)) return { gifts };
      throw gifts instanceof Error ? gifts : new Error(`lạ: ${url}`);
    });

  it('hết sự kiện: /quay-qua hiện Túi quà, bấm Nhận quà ngay đưa đúng món vào giỏ rồi mở giỏ', async () => {
    serve([gift({ id: 'moi' }), gift()]);
    m.post.mockResolvedValue({ ok: true });
    render(<EventWheelPage path="/quay-qua" />);
    const take = await screen.findAllByRole('button', { name: 'Nhận quà ngay' });
    expect(screen.getByText('Túi quà của tôi')).toBeInTheDocument();
    expect(screen.queryByText(NONE)).toBeNull();
    expect(screen.queryByTestId('wheel')).toBeNull();
    await act(async () => fireEvent.click(take[1]!));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/gifts/c9/cart', expect.objectContaining({ on: true, platform: 'miniapp' }));
    expect(m.navigate).toHaveBeenCalledWith('/cart');
  });

  it('cờ tắt, mở link /su-kien/<slug>: 404 thì vẫn hiện Túi quà; quà đang trong giỏ chỉ mở giỏ', async () => {
    serve([gift({ status: 'IN_CART' })]);
    m.post.mockRejectedValue(httpError(404, 'Sự kiện chưa mở hoặc đã kết thúc.'));
    render(<EventWheelPage path="/su-kien/christmas-2026" />);
    const go = await screen.findByRole('button', { name: 'Xem giỏ' });
    m.post.mockClear();
    await act(async () => fireEvent.click(go));
    expect(m.post).not.toHaveBeenCalled();
    expect(m.navigate).toHaveBeenCalledWith('/cart');
  });

  it('khách không có quà: thấy đúng câu như cũ', async () => {
    serve([]);
    render(<EventWheelPage path="/quay-qua" />);
    expect(await screen.findByText(NONE)).toBeInTheDocument();
    expect(screen.queryByText('Túi quà của tôi')).toBeNull();
  });

  it('máy chủ lỗi 500: báo lỗi thật, không hỏi Túi quà', async () => {
    serve([gift()]);
    m.post.mockRejectedValue(httpError(500, 'Máy chủ đang bận'));
    render(<EventWheelPage path="/su-kien/christmas-2026" />);
    expect(await screen.findByText('Máy chủ đang bận')).toBeInTheDocument();
    expect(m.get).not.toHaveBeenCalledWith(GIFTS);
  });

  it('hỏi Túi quà bị lỗi: báo lỗi, không nói là không có sự kiện', async () => {
    serve(httpError(500, 'Máy chủ đang bận'));
    render(<EventWheelPage path="/quay-qua" />);
    expect(await screen.findByText('Máy chủ đang bận')).toBeInTheDocument();
    expect(screen.queryByText(NONE)).toBeNull();
  });
});

describe('Mặt vòng quay "Đèn lễ hội" (Mini App)', () => {
  const rich = () => {
    const s = state();
    s.event = { ...s.event, startsAt: '2026-12-20T17:00:00Z', endsAt: '2026-12-31T17:00:00Z', dailyCheckin: true } as typeof s.event;
    s.prizes = [
      { id: 'p1', label: '2.000 Điểm Xanh', type: 'POINTS', d: 'M0 0Z', angle: 90, text: 'x', fill: '#8c1c13' },
      { id: 'p2', label: 'Nước giặt cho bé Pineboo 2,1L', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 150, text: 'x', fill: '#1f4d35', shortLabel: 'Pineboo/2,1L', imageUrl: 'https://cdn.example.vn/pineboo.jpg' },
      { id: 'p3', label: 'Chúc may mắn lần sau', type: 'NONE', d: 'M0 0Z', angle: 270, text: 'x', fill: '#1f4d35' },
    ] as typeof s.prizes;
    return s;
  };

  it('mỗi ô có tên đầy đủ làm aria-label, nhãn trên ô là nhãn ngắn; dòng ngày đúng nguyên văn', async () => {
    m.post.mockResolvedValue({ ...rich(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' });
    const wheel = screen.getByTestId('wheel');
    expect([...wheel.querySelectorAll('[role=img]')].map((g) => g.getAttribute('aria-label'))).toEqual(['2.000 Điểm Xanh', 'Nước giặt cho bé Pineboo 2,1L', 'Chúc may mắn lần sau']);
    const texts = [...wheel.querySelectorAll('text')].map((t) => t.textContent);
    expect(texts).toEqual(expect.arrayContaining(['2.000', 'điểm', 'Pineboo', '2,1L', 'May mắn', 'lần sau']));
    expect(document.body.textContent).toContain('21/12 – 31/12 · Điểm danh mỗi ngày thêm 1 lượt');
  });

  it('ảnh quà tải lười; ảnh lỗi thì rơi về hộp quà vẽ sẵn', async () => {
    m.post.mockResolvedValue({ ...rich(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    await screen.findByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' });
    const imgs = screen.getByTestId('wheel').querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.getAttribute('loading')).toBe('lazy');
    // Ảnh đã đổi cỡ lỗi thì thử ảnh gốc một lần trước; host lạ không có bản đổi cỡ nên bỏ ngay.
    for (let i = 0; i < 2; i++) {
      const img = screen.getByTestId('wheel').querySelector('img');
      if (img) await act(async () => void fireEvent.error(img));
    }
    expect(screen.getByTestId('wheel').querySelectorAll('img')).toHaveLength(0);
  });
});
