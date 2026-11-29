// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ pathname: '/san-pham', seasonalTheme: 'christmas' as string | undefined }));
vi.mock('@/lib/shell-pathname', () => ({ useShellPathname: () => mocks.pathname }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ seasonalTheme: mocks.seasonalTheme, isLoaded: true }) }));

import { SiteSnowGate } from './site-snow-gate';

function setMatchMedia(reduced: boolean) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: reduced && q.includes('reduce'),
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

const snow = () => document.body.querySelector('[data-testid="christmas-snow"]');
const toggle = () => document.body.querySelector<HTMLButtonElement>('[data-testid="site-snow-toggle"]');

// Lần import() đầu phải dịch mô-đun (lâu hơn vài vòng flush); nạp sẵn để mỗi ca chỉ còn chờ promise đã xong.
beforeAll(async () => {
  await import('./snowfall');
});

beforeEach(() => {
  mocks.pathname = '/san-pham';
  mocks.seasonalTheme = 'christmas';
  localStorage.clear();
  setMatchMedia(false);
});
afterEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('SiteSnowGate web: tuyết Noel ngoài Trang chủ (tubu-w62-01)', () => {
  it('tuyết gắn vào body, không còn nút ❄️ nổi; khách đã tắt ❄️ ở thẻ Noel thì không vẽ tuyết', async () => {
    for (const pathname of ['/san-pham', '/bo-qua-tang', '/vuon-xanh/choi']) {
      mocks.pathname = pathname;
      const r = render(<SiteSnowGate />);
      await flush();
      expect(snow()!.parentElement, pathname).toBe(document.body);
      expect(toggle(), pathname).toBeNull();
      r.unmount();
    }
    localStorage.setItem('tubu_snow_off', '1');
    const off = render(<SiteSnowGate />);
    await flush();
    expect(snow()).toBeNull();
    off.unmount();
  });

  it('Trang chủ (thẻ Noel lo tuyết), trang ngoài danh sách, mùa khác Noel: không vẽ gì', async () => {
    for (const [pathname, theme] of [['/', 'christmas'], ['/thanh-toan', 'christmas'], ['/san-pham', 'none'], ['/san-pham', undefined]] as const) {
      mocks.pathname = pathname;
      mocks.seasonalTheme = theme;
      const r = render(<SiteSnowGate />);
      await flush();
      expect(r.container.innerHTML, `${pathname} ${theme}`).toBe('');
      expect(snow()).toBeNull();
      r.unmount();
    }
  });

  it('máy bật giảm chuyển động: không tuyết, không nút ❄️', async () => {
    setMatchMedia(true);
    const r = render(<SiteSnowGate />);
    await flush();
    expect(toggle()).toBeNull();
    expect(snow()).toBeNull();
    r.unmount();
  });

  it('mã tuyết chỉ vào bằng import() (0 byte trong JS tải đầu); vỏ trang gắn cổng', () => {
    const gate = readFileSync(join(__dirname, 'site-snow-gate.tsx'), 'utf8');
    expect(gate).toContain("import('./snowfall')");
    expect(gate).not.toMatch(/from '\.\/snowfall'/);
    expect(readFileSync(join(__dirname, '../../app/layout-shell.tsx'), 'utf8')).toContain('<SiteSnowGate />');
  });
});
