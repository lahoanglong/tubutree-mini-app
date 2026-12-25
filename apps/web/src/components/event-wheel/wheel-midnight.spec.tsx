// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WheelState } from '@tubutree/app-core/api/event-wheel';
import { click, render, type Rendered } from '@/test-utils/dom';

/** Diễn tập 23:59 ngày 31/12: trang vòng quay đang mở thì sự kiện hết giờ. */
const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), push: vi.fn(), phase: 'guest' as string }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ isLoaded: true }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => m.phase, PrebuiltGuest: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({}), useOptionalAuth: () => null }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message, loadErrorText: (e: Error) => e.message }));
vi.mock('@/lib/analytics', async (orig) => ({ ...(await orig<object>()), trackPurchase: vi.fn() }));
vi.mock('@/components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/components/login-required', () => ({ AuthLoading: () => null, SessionUnavailable: () => null }));
vi.mock('@/components/event-quests/quests-panel', () => ({ EventQuestsPanel: () => <div data-testid="quests" /> }));

import * as W from '@tubutree/app-core/commerce/event-wheel';
import { EventWheelView } from './wheel-view';

const END = '2026-12-31T16:59:00.000Z';
const view = (open: boolean): WheelState => ({
  event: { slug: 'christmas-2026', title: 'Vòng quay Giáng Sinh 2026', themeKey: 'christmas', color: null, hero: '#8c1c13', accent: '#1f4d35', bannerImage: null, startsAt: '2026-12-20T17:00:00Z', endsAt: END, rules: [], open, welcomeTickets: 3 },
  prizes: [
    { id: 'p1', label: '50 Điểm Xanh', type: 'POINTS', d: 'M0 0Z', angle: 90, text: '50 Điểm Xanh', fill: '#8c1c13' },
    { id: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 270, text: 'Ly tre', fill: '#1f4d35' },
  ],
  milestones: [],
  me: null,
});
const gift = { id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-05T00:00:00Z', live: true, sub: 'Còn 5 ngày để nhận' };
const mine = (open: boolean) => ({ ...view(open), me: { tickets: 2, spins: 1, groups: [], gifts: [gift] }, welcomeText: '' });
const ENDED = W.wheelCopy.ended(view(false).event);

let mounted: Rendered | undefined;
/** Giờ máy chủ trừ giờ điện thoại. */
let serverAhead = 0;
const serverOpen = () => Date.now() + serverAhead < Date.parse(END);
/** Đi từng quãng tối đa 10 giây: React chỉ chạy effect (hẹn giờ kế) khi `act` kết thúc. */
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 10_000) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, 10_000))));
};
const open = async (props: Parameters<typeof EventWheelView>[0] = {}) => {
  mounted = render(<EventWheelView {...props} />);
  await pass(10);
  return mounted.container;
};
const link = (c: HTMLElement, text: string) => [...c.querySelectorAll('a')].find((a) => a.textContent === text);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date('2026-12-31T16:58:00Z') });
  m.phase = 'guest';
  serverAhead = 0;
  m.get.mockImplementation(async (url: string) =>
    url === '/event-wheel/active' ? { slug: serverOpen() ? 'christmas-2026' : null } : m.phase === 'guest' ? view(serverOpen()) : mine(serverOpen()),
  );
  m.post.mockImplementation(async () => mine(serverOpen()));
});
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
});

describe('Vòng quay hết giờ (web)', () => {
  it('khách chưa đăng nhập đang xem: thôi mời đăng nhập nhận lượt, nói sự kiện đã kết thúc, có đường sang sản phẩm', async () => {
    const c = await open({ initial: view(true) });
    expect(link(c, 'Đăng nhập')).toBeDefined();
    await pass(61_000);
    expect(c.textContent).toContain(ENDED);
    expect(link(c, 'Đăng nhập')).toBeUndefined();
    expect(c.textContent).not.toContain(W.wheelCopy.guest(view(true).event));
    expect(link(c, W.wheelCopy.viewProducts)!.getAttribute('href')).toBe('/san-pham');
    click(c.querySelector('button[aria-label="Chạm vòng để quay"]'));
    expect(m.push).not.toHaveBeenCalled();
  });

  it('khách đã đăng nhập còn lượt: nút quay tắt, quà đã trúng vẫn nhận được', async () => {
    m.phase = 'authenticated';
    const c = await open({ slug: 'christmas-2026' });
    expect(c.textContent).toContain('QUAY NGAY');
    await pass(61_000);
    expect(c.textContent).not.toContain('QUAY NGAY');
    expect(c.textContent).toContain(ENDED);
    expect([...c.querySelectorAll('button')].find((b) => b.textContent === 'Nhận quà ngay')!.disabled).toBe(false);
  });

  it('điện thoại chạy nhanh 90 giây: máy chủ còn mở thì trang còn mở, máy chủ đóng thì trang tự đóng', async () => {
    m.phase = 'authenticated';
    serverAhead = -90_000;
    const c = await open({ slug: 'christmas-2026' });
    await pass(61_000);
    expect(c.textContent).toContain('QUAY NGAY');
    await pass(150_000);
    expect(c.textContent).not.toContain('QUAY NGAY');
  });

  it('điện thoại chạy chậm 5 phút, mở trang sau khi máy chủ đã đóng: vẫn nói đã kết thúc, không mời đăng nhập', async () => {
    serverAhead = 300_000;
    const c = await open({ slug: 'christmas-2026' });
    expect(c.textContent).toContain(ENDED);
    expect(link(c, 'Đăng nhập')).toBeUndefined();
  });

  it('token hết hạn đúng lúc trang hỏi lại (máy chủ coi là khách, trả me: null): vẫn nói đã kết thúc, túi quà còn nguyên', async () => {
    m.phase = 'authenticated';
    const c = await open({ slug: 'christmas-2026' });
    m.get.mockImplementation(async () => view(serverOpen()));
    await pass(61_000);
    expect(c.textContent).toContain(ENDED);
    expect(c.textContent).not.toContain('Đang mở vòng quay…');
    expect([...c.querySelectorAll('button')].find((b) => b.textContent === 'Nhận quà ngay')!.disabled).toBe(false);
  });

  it('sự kiện bị tắt hẳn (404) lúc trang hỏi lại: về màn đã đóng, không mời quay, không gọi lặp', async () => {
    m.phase = 'authenticated';
    const c = await open({ slug: 'christmas-2026' });
    const gone = Object.assign(new Error('Sự kiện chưa mở'), { status: 404 });
    m.get.mockImplementation(async (url: string) => {
      if (url === '/event-wheel/gifts') return { gifts: [gift] };
      throw gone;
    });
    m.post.mockRejectedValue(gone);
    await pass(61_000);
    expect(c.textContent).not.toContain('QUAY NGAY');
    expect(c.textContent).toContain('Ly tre');
    m.get.mockClear();
    await pass(180_000);
    expect(m.get).not.toHaveBeenCalled();
  });

  it.each(['needsPhone', 'needsZalo'])('đã kết thúc mà khách còn %s: không mời thêm số hay nối Zalo để lấy lượt, không còn khối kiếm lượt', async (need) => {
    m.phase = 'authenticated';
    m.post.mockImplementation(async () => ({ ...mine(serverOpen()), me: { ...mine(true).me, [need]: true } }));
    m.get.mockImplementation(async () => ({ ...mine(serverOpen()), me: { ...mine(true).me, [need]: true } }));
    const c = await open({ slug: 'christmas-2026' });
    const ask = need === 'needsPhone' ? W.wheelCopy.needPhone(view(true).event) : W.wheelCopy.needZalo;
    expect(c.textContent).toContain(ask);
    await pass(61_000);
    expect(c.textContent).toContain(ENDED);
    expect(c.textContent).not.toContain(ask);
    expect(c.querySelector('[data-testid="quests"]')).toBeNull();
  });

  it('đủ lượt mà chưa mở rương: đã kết thúc thì thôi mời mở, vì máy chủ từ chối', async () => {
    m.phase = 'authenticated';
    const withChest = () => ({ ...mine(serverOpen()), milestones: [{ at: 1, name: 'Rương Bạc', labels: [], opened: false }] });
    m.post.mockImplementation(async () => withChest());
    m.get.mockImplementation(async () => withChest());
    const c = await open({ slug: 'christmas-2026' });
    expect(c.textContent).toContain('Bạn đã quay đủ 1 lượt!');
    await pass(61_000);
    expect(c.textContent).toContain(ENDED);
    expect(c.textContent).not.toContain('Bạn đã quay đủ 1 lượt!');
  });

  it('mất mạng đúng lúc hết giờ: có mạng lại thì tự đóng', async () => {
    m.phase = 'authenticated';
    const c = await open({ slug: 'christmas-2026' });
    m.get.mockRejectedValueOnce(new Error('mất mạng'));
    await pass(61_000);
    expect(m.get).toHaveBeenCalled();
    await pass(61_000);
    expect(c.textContent).toContain(ENDED);
  });

  it('link chia sẻ cũ mở sau giờ: nói đã kết thúc, không mời đăng nhập, không hỏi máy chủ lặp lại', async () => {
    vi.setSystemTime(new Date('2027-01-01T02:00:00Z'));
    const c = await open({ slug: 'christmas-2026' });
    expect(c.textContent).toContain(ENDED);
    expect(link(c, 'Đăng nhập')).toBeUndefined();
    expect(link(c, W.wheelCopy.viewProducts)).toBeDefined();
    m.get.mockClear();
    await pass(300_000);
    expect(m.get).not.toHaveBeenCalled();
  });

  it('không còn sự kiện nào: ngoài Thử lại còn có đường sang sản phẩm', async () => {
    vi.setSystemTime(new Date('2027-01-01T02:00:00Z'));
    const c = await open();
    expect(c.textContent).toContain('Hiện chưa có sự kiện quay quà nào.');
    expect(link(c, W.wheelCopy.viewProducts)!.getAttribute('href')).toBe('/san-pham');
  });
});
