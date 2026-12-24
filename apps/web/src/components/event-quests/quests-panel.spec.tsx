// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render as mount, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), tickets: vi.fn(), share: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => ({ user: { referralCode: 'KHACH01' } }) }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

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

let mounted: Rendered[] = [];
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockResolvedValue(state());
  m.post.mockResolvedValue(state(1));
  m.share.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'share', { configurable: true, value: m.share });
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
});

describe('Nhiệm vụ chia sẻ thẻ trúng (web)', () => {
  it('chia sẻ link vòng quay kèm mã giới thiệu rồi mới nhận lượt', async () => {
    const r = mount(<EventQuestsPanel slug="christmas-2026" onTickets={m.tickets} />);
    mounted.push(r);
    await flush();
    click(button(r.container, 'Chia sẻ'));
    await flush();
    expect(m.share).toHaveBeenCalledTimes(1);
    const link = new URL((m.share.mock.calls[0]![0] as { url: string }).url);
    expect(link.origin).toBe('https://tubutree.com');
    expect(link.pathname).toBe('/su-kien/christmas-2026');
    expect(link.search).toContain('KHACH01');
    expect(m.post).toHaveBeenCalledWith('/event-quests/christmas-2026/quests/q1/claim');
    expect(m.tickets).toHaveBeenCalled();
  });

  it('máy chủ đòi nối Zalo: báo trang quay tải lại để hiện nút nối Zalo, không in lỗi trần', async () => {
    m.post.mockRejectedValue(Object.assign(new Error('Bạn đăng nhập bằng Zalo để quay nhé.'), { code: 'NEED_ZALO' }));
    const r = mount(<EventQuestsPanel slug="christmas-2026" onTickets={m.tickets} />);
    mounted.push(r);
    await flush();
    click(button(r.container, 'Chia sẻ'));
    await flush();
    expect(m.tickets).toHaveBeenCalledTimes(1);
    expect(r.container.querySelector('[role=status]')).toBeNull();
  });
});
