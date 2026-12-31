import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetServerClockForTests } from '@tubutree/app-core/server-clock-sync';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), refresh: vi.fn(), notify: vi.fn() }));
vi.mock('../utils/entry-source', () => ({ getSessionAttribution: () => null }));
vi.mock('../store/auth', () => ({ useAuthStore: (pick: (s: object) => unknown) => pick({ user: { referralCode: 'KHACH01' }, linkZalo: vi.fn() }) }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('zmp-ui', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useNavigate: () => vi.fn(),
}));
vi.mock('../services/zmp-bridge', () => ({ isAllowedExternalUrl: () => false, openExternal: vi.fn(), shareWebLink: vi.fn(), followOA: vi.fn() }));
vi.mock('../utils/clipboard', () => ({ copyText: vi.fn() }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('../services/api', () => ({ getErrorMessage: (e: Error) => e.message, refreshAccessToken: m.refresh }));
vi.mock('../hooks/use-notify', () => ({ useNotify: () => ({ notify: m.notify }) }));
vi.mock('../hooks/use-auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('../components/ui/auth-gate', () => ({ AuthPhaseView: () => null }));
vi.mock('../components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('../components/ui/button', () => ({
  Button: ({ children, onPress, disabled, loading, 'aria-label': label }: { children: ReactNode; onPress?: () => void; disabled?: boolean; loading?: boolean; 'aria-label'?: string }) => (
    <button aria-label={label} disabled={disabled || loading} onClick={onPress}>{children}</button>
  ),
}));
vi.mock('../components/ui/bottom-sheet', () => ({ BottomSheet: () => null }));

import EventWheelPage from './event-wheel';

/** 00:00 ngày 01/01/2027 giờ VN. */
const MIDNIGHT = Date.parse('2026-12-31T17:00:00Z');
const WHEEL = '/event-wheel/events/christmas-2026';
const QUESTS = '/event-quests/christmas-2026';

let serverAhead = 0;
const yesterday = () => Date.now() + serverAhead < MIDNIGHT;
const checkin = () => ({
  code: 'DAILY_CHECKIN', title: 'Điểm danh', url: null, sub: '+1 lượt', waitMs: null, to: 'checkin',
  doneToday: yesterday(),
  ...(yesterday() ? { kind: 'done', label: 'Đã nhận hôm nay' } : { kind: 'go', label: 'Điểm danh ngay' }),
});
const view = () => ({
  event: { slug: 'christmas-2026', title: 'Vòng quay', themeKey: 'christmas', color: null, hero: '#8c1c13', accent: '#1f4d35', bannerImage: null, endsAt: '2027-01-10T17:00:00Z', rules: [], open: true, welcomeTickets: 3 },
  prizes: [
    { id: 'p1', label: '50 Điểm Xanh', type: 'POINTS', d: 'M0 0Z', angle: 90, text: '50 Điểm Xanh', fill: '#8c1c13' },
    { id: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 270, text: 'Ly tre', fill: '#1f4d35' },
  ],
  milestones: [],
  me: null,
});
const mine = () => ({ ...view(), me: { tickets: 2, spins: 1, groups: [{ title: 'Mỗi ngày', collapsed: false, items: [checkin()] }], gifts: [] }, welcomeText: '' });

const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 5_000) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, 5_000))));
};
const asks = (url = WHEEL) => m.get.mock.calls.filter(([u]) => u === url).length;
const open = async () => {
  render(<EventWheelPage path="/su-kien/christmas-2026" />);
  await pass(10);
  m.get.mockClear();
};
/** Việc đã xong thì ẩn khỏi danh sách: nút "Điểm danh" hiện lại nghĩa là đã mở lại. */
const canCheckin = () => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Điểm danh');
const serve = () => m.get.mockImplementation(async (url: string) => (url === WHEEL ? mine() : {}));

beforeEach(() => {
  vi.resetAllMocks();
  resetServerClockForTests();
  vi.useFakeTimers({ now: new Date('2026-12-31T16:58:00Z') });
  serverAhead = 0;
  serve();
  m.post.mockImplementation(async () => mine());
  m.refresh.mockResolvedValue('token-moi');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Vòng quay để mở qua nửa đêm (Mini App)', () => {
  it('qua 00:00: điểm danh mở lại, hỏi đúng một lượt, bảng Thêm lượt quay tải lại', async () => {
    await open();
    expect(canCheckin()).toBe(false);
    await pass(150_000);
    expect(canCheckin()).toBe(true);
    await pass(600_000);
    expect(asks()).toBe(1);
    expect(asks(QUESTS)).toBe(1);
  });

  it('token hết hạn: làm mới phiên rồi hỏi lại đúng một lần', async () => {
    await open();
    let fresh = false;
    m.refresh.mockImplementation(async () => ((fresh = true), 'token-moi'));
    m.get.mockImplementation(async (url: string) => (url !== WHEEL ? {} : fresh ? mine() : view()));
    await pass(150_000);
    expect(canCheckin()).toBe(true);
    expect(m.refresh).toHaveBeenCalledTimes(1);
    expect(m.refresh).toHaveBeenCalledWith(true);
    expect(asks()).toBe(2);
  });

  it('làm mới phiên hỏng: giữ màn cũ, thử tối đa 5 lần rồi thôi', async () => {
    await open();
    m.refresh.mockRejectedValue(new Error('hỏng'));
    m.get.mockImplementation(async (url: string) => (url === WHEEL ? view() : {}));
    await pass(3_600_000);
    expect(canCheckin()).toBe(false);
    expect(asks()).toBe(6);
  });

  it('mất mạng đúng nửa đêm: 60 giây sau hỏi lại', async () => {
    await open();
    let dropped = false;
    m.get.mockImplementation(async (url: string) => {
      if (url !== WHEEL) return {};
      if (dropped) return mine();
      dropped = true;
      throw new Error('mất mạng');
    });
    await pass(210_000);
    expect(canCheckin()).toBe(true);
    expect(asks()).toBe(2);
  });

  it('đang quay lúc nửa đêm: chưa hỏi, quay xong thì hỏi lại', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    await open();
    let fail!: (e: Error) => void;
    m.post.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    await pass(123_000);
    fireEvent.click(screen.getByRole('button', { name: 'Chạm vòng để quay' }));
    await pass(5_000);
    expect(asks()).toBe(0);
    await act(async () => fail(new Error('mất mạng')));
    await pass(70_000);
    expect(canCheckin()).toBe(true);
    expect(asks()).toBe(1);
  });

  it('đồng hồ điện thoại nhanh 4 phút: hỏi lại tới khi máy chủ sang ngày, không quá 4 lượt', async () => {
    serverAhead = -240_000;
    await open();
    await pass(560_000);
    expect(canCheckin()).toBe(true);
    expect(asks()).toBeLessThanOrEqual(4);
  });

  it('khoá màn qua đêm: app hiện lại là hỏi ngay, đúng một lượt', async () => {
    await open();
    vi.setSystemTime(new Date('2027-01-01T01:00:00Z'));
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await pass(10);
    expect(canCheckin()).toBe(true);
    expect(asks()).toBe(1);
  });
});
