import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), notify: vi.fn(), share: vi.fn(), shareWeb: vi.fn(), tickets: vi.fn() }));
vi.mock('../../store/auth', () => ({
  useAuthStore: (pick: (s: object) => unknown) => pick({ user: { referralCode: 'KHACH01' } }),
}));
vi.mock('../../services/zmp-bridge', () => ({
  followOA: vi.fn(),
  isAllowedExternalUrl: () => false,
  openExternal: vi.fn(),
  shareLink: m.share,
  shareWebLink: m.shareWeb,
}));
vi.mock('../../utils/clipboard', () => ({ copyText: vi.fn() }));
vi.mock('../../services/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('../../services/api', () => ({ getErrorMessage: (e: Error) => e.message }));
vi.mock('../../hooks/use-notify', () => ({ useNotify: () => ({ notify: m.notify }) }));
vi.mock('../ui/button', () => ({
  Button: ({ children, onPress, disabled }: { children: ReactNode; onPress?: () => void; disabled?: boolean }) => (
    <button disabled={disabled} onClick={onPress}>{children}</button>
  ),
}));

import { EventQuestsPanel } from './quests-panel';

const shareQuest = { id: 'q1', kind: 'SHARE_WIN', platform: 'tubu', title: 'Chia sẻ thẻ trúng', url: null, reward: 1, period: 'DAILY', max: 1, verify: 'share', done: 0, openedAt: null, waitMs: null };
const state = (done = 0) => ({
  enabled: true,
  open: true,
  dailyBonusCap: 3,
  quiz: { enabled: false, perDay: 0, passScore: 0, tickets: 0 },
  game: { enabled: false, seconds: 0, passScore: 0, tickets: 0 },
  quests: [{ ...shareQuest, done }],
  me: { usedToday: 0, roomToday: 3, quizToday: null, gameWonToday: false },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockResolvedValue(state());
  m.post.mockResolvedValue(state(1));
  m.share.mockResolvedValue(undefined);
  m.shareWeb.mockResolvedValue(undefined);
});

describe('Nhiệm vụ chia sẻ thẻ trúng (Mini App)', () => {
  it('chia sẻ link web tubutree.com kèm mã giới thiệu, không dùng link Mini App, rồi mới nhận lượt', async () => {
    render(<EventQuestsPanel slug="christmas-2026" onTickets={m.tickets} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Chia sẻ' }));
    await waitFor(() => expect(m.tickets).toHaveBeenCalled());
    expect(m.shareWeb).toHaveBeenCalledTimes(1);
    const link = new URL(m.shareWeb.mock.calls[0]![0] as string);
    expect(link.origin).toBe('https://tubutree.com');
    expect(link.pathname).toBe('/su-kien/christmas-2026');
    expect(link.search).toContain('KHACH01');
    expect(m.share).not.toHaveBeenCalled();
    expect(m.post).toHaveBeenCalledWith('/event-quests/christmas-2026/quests/q1/claim');
  });

  it('khách đóng bảng chia sẻ (mã -2003): im lặng và không nhận lượt', async () => {
    m.shareWeb.mockRejectedValue({ code: -2003 });
    render(<EventQuestsPanel slug="christmas-2026" onTickets={m.tickets} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Chia sẻ' }));
    await waitFor(() => expect(m.shareWeb).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Chia sẻ' })).toBeEnabled());
    expect(m.post).not.toHaveBeenCalled();
    expect(m.notify).not.toHaveBeenCalled();
  });

  it('máy chủ đòi nối Zalo: báo trang quay tải lại để hiện nút nối Zalo, không báo lỗi trần', async () => {
    m.post.mockRejectedValue(Object.assign(new Error('Bạn đăng nhập bằng Zalo để quay nhé.'), { response: { status: 400, data: { code: 'NEED_ZALO' } } }));
    render(<EventQuestsPanel slug="christmas-2026" onTickets={m.tickets} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Chia sẻ' }));
    await waitFor(() => expect(m.tickets).toHaveBeenCalledTimes(1));
    expect(m.notify).not.toHaveBeenCalled();
  });

  it('lỗi chia sẻ khác: báo lỗi và không nhận lượt', async () => {
    m.shareWeb.mockRejectedValue(new Error('hỏng'));
    render(<EventQuestsPanel slug="christmas-2026" onTickets={m.tickets} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Chia sẻ' }));
    await waitFor(() => expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'hỏng', type: 'error' })));
    expect(m.post).not.toHaveBeenCalled();
  });

  it('mỗi việc một dòng như nhiệm vụ của vòng quay: logo, tên ngắn, +1, nút ngắn; kênh ngoài Zalo giữ "Chép link"; việc xong không hiện', async () => {
    const shop = { ...shareQuest, id: 'q2', kind: 'SOCIAL', platform: 'shopee', title: 'Follow Shopee Tubu Tree', url: 'https://shopee.vn/x', period: 'ONCE' };
    m.get.mockResolvedValue({ ...state(), quests: [{ ...shareQuest, done: 1 }, shop, { ...shop, id: 'q3', title: 'Follow Shopee Fuwa3e', waitMs: 0 }] });
    render(<EventQuestsPanel slug="christmas-2026" onTickets={m.tickets} />);
    const rows = await screen.findAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual(['Tubu TreeTheo dõi Shopee+1Chép link', 'Fuwa3eTheo dõi Shopee+1Nhận lượt']);
    expect(rows.every((r) => r.querySelector('svg'))).toBe(true);
  });
});

describe('Thêm lượt quay (Mini App): cùng khuôn dòng với web', () => {
  const many = (n: number, done: number) => ({ ...state(), quests: Array.from({ length: n }, (_, i) => ({ ...shareQuest, id: `q${i}`, done: i < done ? 1 : 0 })) });

  it('việc xong không hiện, tối đa 5 việc chưa làm, Xem thêm mở phần còn lại, đầu khối có tiến độ', async () => {
    m.get.mockResolvedValue(many(8, 1));
    const { container } = render(<EventQuestsPanel slug="christmas-2026" onTickets={m.tickets} />);
    expect(await screen.findByText('Đã làm 1/8')).toBeInTheDocument();
    expect(container.querySelectorAll('li')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm 2 nhiệm vụ' }));
    expect(container.querySelectorAll('li')).toHaveLength(7);
    expect([...container.querySelectorAll('li > div')].every((x) => (x as HTMLElement).style.gridTemplateColumns === '1.75rem minmax(0,1fr) 2.5rem 6rem')).toBe(true);
  });

  it('làm hết thì còn một câu báo xong', async () => {
    m.get.mockResolvedValue(many(2, 2));
    render(<EventQuestsPanel slug="christmas-2026" onTickets={m.tickets} />);
    expect(await screen.findByText('Bạn đã làm hết nhiệm vụ.')).toBeInTheDocument();
  });
});
