// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';

const mocks = vi.hoisted(() => ({ phase: 'guest' as string, get: vi.fn() }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn() } }));
vi.mock('@/components/game/home-quiz-card', () => ({ HomeQuizCard: ({ variant }: { variant?: string }) => <div data-testid="home-quiz-card" data-variant={variant} /> }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { PLAY_HUB_GAMES } from '@tubutree/app-core/game-hub/play-hub';
import { GreenPlayHub } from './green-play-hub';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  mocks.phase = 'guest';
  mocks.get.mockReset();
});

const mount = async () => {
  mounted = render(
    <QueryClientProvider client={newTestClient()}>
      <GreenPlayHub />
    </QueryClientProvider>,
  );
  await flush(10);
  return mounted.container;
};

describe('GreenPlayHub (web)', () => {
  it('khách chưa đăng nhập: không gọi điểm danh, 7 chấm chưa xong, chấm 7 là quà, không có dòng quà Ngày 7 (chưa biết số thật)', async () => {
    const c = await mount();
    expect(mocks.get).not.toHaveBeenCalled();
    const dots = c.querySelectorAll('.tubu-gph-dot');
    expect(dots).toHaveLength(7);
    expect(c.querySelectorAll('.tubu-gph-dot[data-state="done"]')).toHaveLength(0);
    expect(dots[6]!.hasAttribute('data-gift')).toBe(true);
    expect(c.querySelector('[data-testid="green-play-day7"]')).toBeNull();
  });

  it('đã đăng nhập, ngày 3 của chu kỳ: 2 chấm xong, chấm hôm nay; dòng quà lấy số ô Ngày 7 và chỉ hứa lượt quay khi máy chủ báo', async () => {
    mocks.phase = 'authenticated';
    let spins = 1;
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/me/daily-check-in') {
        return {
          checkedInToday: false, streakDays: 2, currentCycleDay: 3, todayPoints: 3, day7WheelSpins: spins,
          rewards: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, points: day === 7 ? 2200 : day, claimed: day < 3, isToday: day === 3 })),
        };
      }
      throw new Error(`đường dẫn lạ ${path}`);
    });
    const c = await mount();
    expect(c.querySelectorAll('.tubu-gph-dot[data-state="done"]')).toHaveLength(2);
    expect(c.querySelectorAll('.tubu-gph-dot[data-state="today"]')).toHaveLength(1);
    expect(c.querySelector('[data-testid="green-play-day7"]')!.textContent).toContain('Ngày 7: +2.200 Điểm Xanh + 1 lượt quay');
    mounted?.unmount();
    spins = 0;
    const c2 = await mount();
    const day7 = c2.querySelector('[data-testid="green-play-day7"]')!.textContent!;
    expect(day7).toContain('Ngày 7: +2.200 Điểm Xanh');
    expect(day7).not.toContain('lượt quay');
  });

  it('một lối vào Vườn Xanh (dải chuỗi), Chẩn đoán tổ ấm dạng dòng, 5 game là liên kết thật tới màn chơi, tên đọc là tên đủ của game', async () => {
    const c = await mount();
    const streak = c.querySelector<HTMLAnchorElement>('[data-testid="green-play-streak"]')!;
    expect(streak.getAttribute('href')).toBe('/vuon-xanh');
    expect(c.querySelectorAll('a[href="/vuon-xanh"]')).toHaveLength(1);
    expect(c.querySelector('[data-testid="home-quiz-card"]')!.getAttribute('data-variant')).toBe('row');
    const games = Array.from(c.querySelectorAll<HTMLAnchorElement>('[data-game-link]'));
    expect(games.map((a) => a.dataset.gameLink)).toEqual(PLAY_HUB_GAMES.map((g) => g.game));
    for (const a of games) {
      expect(a.getAttribute('href')).toBe(`/vuon-xanh/choi/${a.dataset.gameLink}`);
      const shown = a.querySelector('.tubu-gph-game-name')!.textContent!;
      expect(a.getAttribute('aria-label')!.startsWith(shown)).toBe(true);
    }
  });
});
