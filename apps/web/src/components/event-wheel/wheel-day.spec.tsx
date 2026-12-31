// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WheelState } from '@tubutree/app-core/api/event-wheel';
import { resetServerClockForTests } from '@tubutree/app-core/server-clock-sync';
import { click, render, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ isLoaded: true }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('@/lib/client-api', async (orig) => ({ ...(await orig<object>()), refreshSession: m.refresh }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'authenticated', PrebuiltGuest: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({}), useOptionalAuth: () => null }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message, loadErrorText: (e: Error) => e.message }));
vi.mock('@/lib/analytics', async (orig) => ({ ...(await orig<object>()), trackPurchase: vi.fn() }));
vi.mock('@/components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/components/login-required', () => ({ AuthLoading: () => null, SessionUnavailable: () => null }));
vi.mock('@/components/event-quests/quests-panel', () => ({ EventQuestsPanel: ({ day }: { day?: number }) => <div data-testid="quests" data-day={day ?? 0} /> }));

import { EventWheelView } from './wheel-view';

/** 00:00 ngày 01/01/2027 giờ VN. */
const MIDNIGHT = Date.parse('2026-12-31T17:00:00Z');
const WHEEL = '/event-wheel/events/christmas-2026';

/** Giờ máy chủ trừ giờ điện thoại. */
let serverAhead = 0;
const yesterday = () => Date.now() + serverAhead < MIDNIGHT;
const checkin = () => ({
  code: 'DAILY_CHECKIN', title: 'Điểm danh', url: null, sub: '+1 lượt', waitMs: null, to: 'checkin' as const,
  doneToday: yesterday(),
  ...(yesterday() ? { kind: 'done' as const, label: 'Đã nhận hôm nay' } : { kind: 'go' as const, label: 'Điểm danh ngay' }),
});
const view = (): WheelState => ({
  event: { slug: 'christmas-2026', title: 'Vòng quay', themeKey: 'christmas', color: null, hero: '#8c1c13', accent: '#1f4d35', bannerImage: null, startsAt: '2026-12-20T17:00:00Z', endsAt: '2027-01-10T17:00:00Z', rules: [], open: true, welcomeTickets: 3 },
  prizes: [
    { id: 'p1', label: '50 Điểm Xanh', type: 'POINTS', d: 'M0 0Z', angle: 90, text: '50 Điểm Xanh', fill: '#8c1c13' },
    { id: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 270, text: 'Ly tre', fill: '#1f4d35' },
  ],
  milestones: [],
  me: null,
});
const mine = () => ({ ...view(), me: { tickets: 2, spins: 1, groups: [{ title: 'Mỗi ngày', collapsed: false, items: [checkin()] }], gifts: [] }, welcomeText: '' });

let mounted: Rendered | undefined;
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 5_000) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, 5_000))));
};
const open = async () => {
  mounted = render(<EventWheelView slug="christmas-2026" />);
  await pass(10);
  m.get.mockClear();
  return mounted.container;
};
const asks = () => m.get.mock.calls.filter(([url]) => url === WHEEL).length;
const serveWheel = () => m.get.mockImplementation(async (url: string) => (url === WHEEL ? mine() : {}));
/** Lượt hỏi vòng quay đầu tiên rớt mạng; lượt đo giờ không bị tính. */
const dropFirstAsk = () => {
  let dropped = false;
  m.get.mockImplementation(async (url: string) => {
    if (url !== WHEEL) return {};
    if (dropped) return mine();
    dropped = true;
    throw new Error('mất mạng');
  });
};
/** Việc đã xong thì ẩn khỏi danh sách: nút "Điểm danh" hiện lại nghĩa là đã mở lại. */
const canCheckin = (c: HTMLElement) => [...c.querySelectorAll('button')].some((b) => b.textContent === 'Điểm danh');
const reopened = (c: HTMLElement) => expect(canCheckin(c)).toBe(true);
const locked = (c: HTMLElement) => expect(canCheckin(c)).toBe(false);

beforeEach(() => {
  vi.resetAllMocks();
  resetServerClockForTests();
  vi.useFakeTimers({ now: new Date('2026-12-31T16:58:00Z') });
  serverAhead = 0;
  serveWheel();
  m.post.mockImplementation(async () => mine());
  m.refresh.mockResolvedValue({ kind: 'ok' });
});
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Vòng quay để mở qua nửa đêm (web)', () => {
  it('qua 00:00: điểm danh mở lại, hỏi đúng một lượt, bảng Thêm lượt quay được báo ngày mới', async () => {
    const c = await open();
    locked(c);
    await pass(150_000);
    reopened(c);
    await pass(600_000);
    expect(asks()).toBe(1);
    expect(c.querySelector('[data-testid="quests"]')!.getAttribute('data-day')).toBe('1');
  });

  it('lượt hỏi nửa đêm trễ ngẫu nhiên tới 20 giây', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    await open();
    await pass(140_000);
    expect(asks()).toBe(0);
    await pass(10_000);
    expect(asks()).toBe(1);
  });

  it('token hết hạn: làm mới phiên rồi hỏi lại đúng một lần', async () => {
    const c = await open();
    let fresh = false;
    m.refresh.mockImplementation(async () => ((fresh = true), { kind: 'ok' }));
    m.get.mockImplementation(async (url: string) => (url !== WHEEL ? {} : fresh ? mine() : view()));
    await pass(150_000);
    reopened(c);
    expect(m.refresh).toHaveBeenCalledTimes(1);
    expect(asks()).toBe(2);
  });

  it('làm mới phiên hỏng: giữ màn cũ, không đẩy khách ra, thử tối đa 5 lần rồi thôi', async () => {
    const c = await open();
    m.refresh.mockResolvedValue({ kind: 'transient' });
    m.get.mockImplementation(async (url: string) => (url === WHEEL ? view() : {}));
    await pass(3_600_000);
    locked(c);
    expect(c.textContent).not.toContain('Đăng nhập');
    expect(asks()).toBe(6);
  });

  it('mất mạng đúng nửa đêm: 60 giây sau hỏi lại, không chờ tới nửa đêm sau', async () => {
    const c = await open();
    dropFirstAsk();
    await pass(150_000);
    locked(c);
    await pass(60_000);
    reopened(c);
    expect(asks()).toBe(2);
  });

  it('mất mạng kéo dài: 1 lượt hỏi và 5 lần thử lại rồi thôi', async () => {
    await open();
    m.get.mockRejectedValue(new Error('mất mạng'));
    await pass(3_600_000);
    expect(asks()).toBe(6);
  });

  it('đang quay lúc nửa đêm: chưa hỏi, quay xong thì 60 giây sau hỏi lại', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const c = await open();
    let fail!: (e: Error) => void;
    m.post.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    await pass(123_000);
    click(c.querySelector('button[aria-label="Chạm vòng để quay"]'));
    await pass(5_000);
    expect(asks()).toBe(0);
    await act(async () => fail(new Error('mất mạng')));
    await pass(70_000);
    reopened(c);
    expect(asks()).toBe(1);
  });

  it('đồng hồ điện thoại nhanh 4 phút: máy chủ chưa sang ngày thì hỏi lại sau vài phút', async () => {
    serverAhead = -240_000;
    const c = await open();
    await pass(160_000);
    locked(c);
    await pass(400_000);
    reopened(c);
    expect(asks()).toBeLessThanOrEqual(4);
  });

  it('máy chủ mãi chưa sang ngày: 1 lượt hỏi và 3 lần hỏi lại rồi thôi', async () => {
    serverAhead = -86_400_000;
    await open();
    await pass(3_600_000);
    expect(asks()).toBe(4);
  });

  it('khoá màn qua đêm: trang hiện lại là hỏi ngay, đúng một lượt', async () => {
    const c = await open();
    vi.setSystemTime(new Date('2027-01-01T01:00:00Z'));
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await pass(10);
    reopened(c);
    expect(asks()).toBe(1);
  });

  it('đo giờ máy chủ khi vào trang', async () => {
    mounted = render(<EventWheelView slug="christmas-2026" />);
    await pass(10);
    await pass(5_000);
    expect(m.get.mock.calls.some(([url]) => url === '/config/time')).toBe(true);
  });
});
