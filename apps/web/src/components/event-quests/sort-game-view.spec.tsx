// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, render as mount, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ post: vi.fn() }));
const RULES = { enabled: true, open: true, dailyBonusCap: 3, quiz: { enabled: false }, game: { enabled: true, seconds: 30, passScore: 10, tickets: 1 }, quests: [], me: null };
vi.mock('@/lib/core-http', () => ({ coreHttp: { post: m.post, get: async () => RULES } }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message }));
vi.mock('@/components/event-wheel/need-zalo-card', () => ({ NeedZaloCard: () => null }));
vi.mock('@/components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/components/login-required', () => ({ AuthLoading: () => null, SessionUnavailable: () => null, LoginRequired: () => null }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

import { SortGameView } from './sort-game-view';

const items = [
  { id: 'banana', name: 'Vỏ chuối', emoji: '🍌' },
  { id: 'can', name: 'Lon nhôm', emoji: '🥫' },
  { id: 'battery', name: 'Pin cũ', emoji: '🔋' },
];

let r: Rendered;
const text = () => r.container.textContent;
const button = (label: string) => [...r.container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const tap = (label: string) => act(async () => click(button(label)));

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  r = mount(<SortGameView slug="noel-2026" />);
});
afterEach(() => {
  r.unmount();
  vi.useRealTimers();
});

describe('Phân loại rác (web)', () => {
  it('trước khi chơi: nói rõ thời gian, số điểm cần đạt và số lượt nhận', async () => {
    await tick(0);
    expect(text()).toContain('30 giây, đạt 10 điểm được +1 lượt quay mỗi ngày');
  });

  // API cũ còn trả `bin` khi web lên trước: màn cũng không được dùng tới.
  it.each([
    ['API mới, không có thùng đúng', items],
    ['API cũ còn kèm thùng đúng', items.map((i) => ({ ...i, bin: 'other' }))],
  ])('%s: trong ván chỉ đếm món, không nói đúng sai; hết giờ máy chủ chấm và nêu món nhầm', async (_name, served) => {
    m.post.mockResolvedValueOnce({ runId: 'r1', seconds: 30, passScore: 1, items: served });
    await tap('Bắt đầu');
    await tick(0);
    expect(text()).toContain('Vỏ chuối');
    await tick(500);
    await tap('Thực phẩm thừa');
    expect(text()).toContain('Lon nhôm');
    await tick(500);
    await tap('Nguy hại');
    expect(text()).toContain('Pin cũ');
    expect(text()).toContain('2 món');
    expect(text()).not.toMatch(/đúng|điểm/i);

    m.post.mockResolvedValueOnce({
      passed: false,
      score: 0,
      correct: 1,
      wrong: 1,
      passScore: 1,
      ticketsGranted: 0,
      message: '',
      review: [{ id: 'can', name: 'Lon nhôm', emoji: '🥫', bin: 'recycle', picked: 'hazard' }],
    });
    await tick(30_000);
    expect(m.post).toHaveBeenLastCalledWith('/event-quests/noel-2026/game/r1', { answers: ['food', 'hazard'] });
    expect(text()).toContain('Lon nhôm: Tái chế');
  });
});
