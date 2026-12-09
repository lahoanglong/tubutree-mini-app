// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { HOME_GAME_LINKS, HomeGameRow } from './home-game-row';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('HomeGameRow (nối vào game thật có sẵn)', () => {
  it('chỉ liên kết tới màn chơi THẬT của hệ thống game (cùng đường dẫn miniPlayPath), không tạo trò mới; có lối Điểm danh và Xem tất cả về Vườn Xanh', () => {
    mounted = render(<HomeGameRow />);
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
    mounted = render(<HomeGameRow />);
    for (const a of Array.from(mounted.container.querySelectorAll('[data-game-link]'))) {
      expect(a.className).toContain('min-h-11');
      const visible = (a.textContent ?? '').trim().toLowerCase();
      expect((a.getAttribute('aria-label') ?? visible).toLowerCase().startsWith(visible)).toBe(true);
    }
  });
});
