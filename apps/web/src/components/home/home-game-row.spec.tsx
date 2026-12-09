// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';

const mocks = vi.hoisted(() => ({ phase: 'guest' as string, get: vi.fn() }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn() } }));

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { HOME_GAME_LINKS, HomeGameRow } from './home-game-row';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  mocks.phase = 'guest';
  mocks.get.mockReset();
});

describe('HomeGameRow (nối vào game thật có sẵn)', () => {
  it('chỉ liên kết tới màn chơi THẬT của hệ thống game (cùng đường dẫn miniPlayPath), không tạo trò mới; có lối Điểm danh và Xem tất cả về Vườn Xanh', () => {
    mounted = render(<QueryClientProvider client={newTestClient()}><HomeGameRow /></QueryClientProvider>);
    const c = mounted.container;
    const hrefs = Array.from(c.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(HOME_GAME_LINKS.length).toBeGreaterThanOrEqual(3);
    expect(HOME_GAME_LINKS.length).toBeLessThanOrEqual(4);
    for (const l of HOME_GAME_LINKS) expect(hrefs).toContain(l.href);
    for (const l of HOME_GAME_LINKS) expect(l.href).toMatch(/^\/vuon-xanh\/choi\/(daily_quiz|eco_merge|green_conveyor|basket)$/);
    expect(hrefs).toContain('/vuon-xanh');
    expect(c.textContent).toContain('Điểm danh');
    expect(c.querySelector('section')!.getAttribute('aria-label')).toBe('Chơi game nhận Điểm Xanh');
  });
  it('mỗi lối là liên kết thật cao tối thiểu 44px (min-h-11) và tên truy cập bắt đầu bằng chữ nhìn thấy', () => {
    mounted = render(<QueryClientProvider client={newTestClient()}><HomeGameRow /></QueryClientProvider>);
    for (const a of Array.from(mounted.container.querySelectorAll('[data-game-link]'))) {
      expect(a.className).toContain('min-h-11');
      const visible = (a.textContent ?? '').trim().toLowerCase();
      expect((a.getAttribute('aria-label') ?? visible).toLowerCase().startsWith(visible)).toBe(true);
    }
  });
});

describe('GameTeaser (chuỗi điểm danh + Điểm Xanh, chỉ khách đã đăng nhập)', () => {
  const serve = (over: { checkedInToday?: boolean; streakDays?: number } = {}) =>
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/me/daily-check-in') return { checkedInToday: false, streakDays: 4, currentCycleDay: 5, rewards: [], ...over };
      if (path === '/me/loyalty') return { pointsBalance: 1200, pointsConvertedBalance: 300 };
      throw new Error(`đường dẫn lạ ${path}`);
    });
  const mount = async () => {
    mounted = render(
      <QueryClientProvider client={newTestClient()}>
        <HomeGameRow />
      </QueryClientProvider>,
    );
    await flush(10);
    return mounted.container;
  };

  it('khách vãng lai: KHÔNG vẽ gì và KHÔNG gọi API (dải bên dưới giữ nguyên)', async () => {
    const c = await mount();
    expect(c.querySelector('[data-testid="home-game-teaser"]')).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it('đã đăng nhập: hiện chuỗi ngày và TỔNG Điểm Xanh (gộp lô thường và lô quy đổi), nhảy thẳng vào /vuon-xanh, cao >= 44px, nhắc điểm danh khi chưa điểm danh hôm nay', async () => {
    mocks.phase = 'authenticated';
    serve();
    const c = await mount();
    const t = c.querySelector<HTMLAnchorElement>('[data-testid="home-game-teaser"]')!;
    expect(t.getAttribute('href')).toBe('/vuon-xanh');
    expect(t.className).toContain('min-h-11');
    expect(t.querySelector('[data-teaser-streak]')!.textContent).toBe('4');
    expect(t.querySelector('[data-teaser-points]')!.textContent).toBe((1500).toLocaleString('vi-VN'));
    expect(t.textContent).toContain('Điểm danh hôm nay');
    expect(t.getAttribute('aria-label')!.toLowerCase().startsWith('chuỗi')).toBe(true);
  });
  it('đã điểm danh hôm nay: không còn lời nhắc "Điểm danh hôm nay"; chuỗi 0 vẫn hiện số 0', async () => {
    mocks.phase = 'authenticated';
    serve({ checkedInToday: true, streakDays: 0 });
    const c = await mount();
    const t = c.querySelector('[data-testid="home-game-teaser"]')!;
    expect(t.textContent).not.toContain('Điểm danh hôm nay');
    expect(t.querySelector('[data-teaser-streak]')!.textContent).toBe('0');
  });
  it('tải lỗi (một trong hai): không vẽ dòng (không số giả); các lối vào game bên dưới vẫn còn', async () => {
    mocks.phase = 'authenticated';
    mocks.get.mockRejectedValue(new Error('mạng'));
    const c = await mount();
    expect(c.querySelector('[data-testid="home-game-teaser"]')).toBeNull();
    expect(c.querySelectorAll('[data-game-link]').length).toBeGreaterThanOrEqual(4);
  });
  it('chỉ đọc: chỉ GET hai đường (điểm danh, hạng), không POST cộng điểm', async () => {
    mocks.phase = 'authenticated';
    serve();
    await mount();
    expect(mocks.get.mock.calls.map((c) => c[0]).sort()).toEqual(['/me/daily-check-in', '/me/loyalty']);
  });
});
