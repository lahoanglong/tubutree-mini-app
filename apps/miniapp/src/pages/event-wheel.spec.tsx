import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), navigate: vi.fn(), notify: vi.fn(), open: vi.fn(), copy: vi.fn() }));
vi.mock('zmp-ui', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useNavigate: () => m.navigate,
}));
vi.mock('../services/zmp-bridge', () => ({
  isAllowedExternalUrl: (url: string) => new URL(url).hostname === 'zalo.me',
  openExternal: m.open,
}));
vi.mock('../utils/clipboard', () => ({ copyText: m.copy }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('../services/api', () => ({ getErrorMessage: (e: Error) => e.message }));
vi.mock('../hooks/use-notify', () => ({ useNotify: () => ({ notify: m.notify }) }));
vi.mock('../hooks/use-auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('../components/ui/auth-gate', () => ({ AuthPhaseView: () => null }));
vi.mock('../components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('../components/ui/button', () => ({
  Button: ({ children, onPress, disabled, loading }: { children: ReactNode; onPress?: () => void; disabled?: boolean; loading?: boolean }) => (
    <button disabled={disabled || loading} onClick={onPress}>{children}</button>
  ),
}));
vi.mock('../components/ui/bottom-sheet', () => ({
  BottomSheet: ({ open, title, description, footer }: { open: boolean; title: string; description: string; footer: ReactNode }) =>
    open ? <div role="dialog" aria-label={title}>{description}{footer}</div> : null,
}));

import EventWheelPage from './event-wheel';

const mission = (code: string, title: string, over: object = {}) => ({ code, title, url: 'https://shopee.vn/pineboo', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null, ...over });
const groups = (shopee: object[], rest: object[] = []) => [
  { title: 'Shopee · Ưu tiên', collapsed: false, items: shopee },
  ...(rest.length ? [{ title: 'Xem thêm kênh khác', collapsed: true, items: rest }] : []),
];
const state = (me: object = {}) => ({
  event: { slug: 'christmas-2026', title: 'Vòng quay Giáng Sinh 2026', themeKey: 'christmas', color: null, hero: '#8c1c13', accent: '#1f4d35', bannerImage: null, endsAt: '2027-01-01T00:00:00Z', rules: ['Một quà hiện vật mỗi số điện thoại.'], open: true },
  prizes: [
    { id: 'p1', label: '50 Điểm Xanh', type: 'POINTS', d: 'M0 0Z', angle: 90, text: '50 Điểm Xanh', fill: '#8c1c13' },
    { id: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 270, text: 'Ly tre', fill: '#1f4d35' },
  ],
  milestones: [{ at: 3, name: 'Rương Bạc', labels: [], opened: false }, { at: 5, name: 'Rương Vàng', labels: [], opened: false }],
  me: { tickets: 3, spins: 0, groups: groups([mission('FOLLOW_SHOPEE_PINEBOO', 'Follow Shopee Pineboo')], [mission('FOLLOW_X_TUBUTREE', 'Follow X')]), gifts: [], ...me },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockResolvedValue({ slug: 'christmas-2026' });
  m.open.mockResolvedValue(undefined);
  m.copy.mockResolvedValue(true);
});
afterEach(() => vi.useRealTimers());

describe('Trang quay quà (Mini App)', () => {
  it('lần đầu vào: báo 3 lượt chào mừng và nút quay ghi số lượt', async () => {
    m.post.mockResolvedValue({ ...state(), welcomeText: 'Chào mừng! Bạn nhận ngay 3 lượt quay Giáng Sinh miễn phí' });
    render(<EventWheelPage path="/quay-qua" />);
    expect(await screen.findByRole('button', { name: 'Quay (còn 3 lượt)' })).toBeEnabled();
    expect(m.post).toHaveBeenCalledWith('/event-wheel/events/christmas-2026/enter', undefined);
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'Chào mừng! Bạn nhận ngay 3 lượt quay Giáng Sinh miễn phí' }));
  });

  it('đường dẫn /su-kien/<slug> dùng thẳng slug, không hỏi sự kiện đang mở', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/su-kien/christmas-2026" />);
    await screen.findByText('Vòng quay Giáng Sinh 2026');
    expect(m.get).not.toHaveBeenCalled();
  });

  it('hết lượt: nút quay bị khoá', async () => {
    m.post.mockResolvedValue({ ...state({ tickets: 0 }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    expect(await screen.findByRole('button', { name: 'Hết lượt, làm nhiệm vụ để quay tiếp' })).toBeDisabled();
  });

  it('quay: chờ vòng dừng rồi mới hiện kết quả với nút Quay tiếp', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'Quay (còn 3 lượt)' });
    vi.useFakeTimers();
    m.post.mockResolvedValue({ result: { id: 's1', prizeId: 'p1', label: '50 Điểm Xanh', type: 'POINTS' }, state: state({ tickets: 2, spins: 1 }) });
    await act(async () => fireEvent.click(btn));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => vi.advanceTimersByTime(4300));
    expect(screen.getByRole('dialog', { name: '50 Điểm Xanh' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quay tiếp' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quay (còn 2 lượt)' })).toBeInTheDocument();
  });

  it('mất mạng lúc quay: bấm lại gửi đúng khoá cũ', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const btn = await screen.findByRole('button', { name: 'Quay (còn 3 lượt)' });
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
    const [open] = await screen.findAllByRole('button', { name: 'Chép link & Follow' });
    m.post.mockResolvedValue(state({ groups: groups([mission('FOLLOW_SHOPEE_PINEBOO', 'Follow Shopee Pineboo', { kind: 'claim', label: 'Nhận +1 lượt', waitMs: 5000 })]) }));
    await act(async () => fireEvent.click(open!));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/missions/FOLLOW_SHOPEE_PINEBOO/start', { slug: 'christmas-2026' });
    expect(m.copy).toHaveBeenCalledWith('https://shopee.vn/pineboo');
    expect(m.open).not.toHaveBeenCalled();
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('Đã sao chép link kênh') }));
    expect(await screen.findByRole('button', { name: /Chờ \d giây/ })).toBeDisabled();
  });

  it('nhiệm vụ kênh Zalo: mở qua cầu nối Zalo, không chép link', async () => {
    const zalo = mission('FOLLOW_ZALO_OA', 'Quan tâm Zalo OA', { url: 'https://zalo.me/tubutree' });
    m.post.mockResolvedValue({ ...state({ groups: groups([zalo]) }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const open = await screen.findByRole('button', { name: 'Mở & Follow' });
    await act(async () => void fireEvent.click(open));
    expect(m.open).toHaveBeenCalledWith('https://zalo.me/tubutree');
    expect(m.copy).not.toHaveBeenCalled();
  });

  it('kênh còn lại nằm trong khối thu gọn', async () => {
    m.post.mockResolvedValue({ ...state(), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    const summary = await screen.findByText('Xem thêm kênh khác');
    expect(summary.closest('details')).not.toHaveAttribute('open');
  });

  it('túi quà: còn hạn thì có Nhận quà ngay, bấm đưa vào giỏ', async () => {
    const gift = { id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận' };
    m.post.mockResolvedValue({ ...state({ gifts: [gift] }), welcome: 0 });
    render(<EventWheelPage path="/quay-qua" />);
    expect(await screen.findByText('Còn 7 ngày để nhận')).toBeInTheDocument();
    m.post.mockResolvedValue({ ok: true });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Nhận quà ngay' })));
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/gifts/c1/cart', { on: true });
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
});
