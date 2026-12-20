// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render as mount, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post, put: vi.fn(), patch: vi.fn() } }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message }));

import { EventWheelDesk } from './event-wheel-desk';
import { wheelInviteLinks } from './invite-links';

const EVENT = { id: 'e1', slug: 'xmas-2026', title: 'Vòng quay Giáng sinh Xanh 2026', themeKey: 'christmas', bannerImage: null, startsAt: '2026-12-21T17:00:00.000Z', endsAt: '2026-12-31T17:00:00.000Z', isActive: false, freeshipThresholdVnd: 199_000, giftClaimExpireDays: 7, maxPhysicalGiftsPerUser: 1, configJson: {} };
const DETAIL = { ...EVENT, config: { color: null, rules: [], milestones: [3], pointsTotalCap: 5_000_000, pointsPerUserCap: 20_000 }, prizes: [], missions: [] };
const STATS = {
  spins: 80, players: 30, gifts: {}, giftOrders: 0, giftOrdersOverThreshold: 0, attachRate: null,
  bySource: [{ source: 'zalo-ban-be', campaign: 'xmas-wheel-2026', spins: 30, players: 10, claims: 3, orders: 2 }],
};

let mounted: Rendered[] = [];
const render = (ui: React.ReactElement) => {
  const r = mount(ui);
  mounted.push(r);
  return r.container;
};
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockImplementation(async (url: string) => (url.endsWith('/events') ? [EVENT] : url.endsWith('/stats') ? STATS : DETAIL));
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
});

describe('bàn quản trị vòng quay', () => {
  it('nút tạo bộ Giáng sinh Xanh 2026 gọi preset và báo cảnh báo kho', async () => {
    m.post.mockResolvedValue({ event: { id: 'e1' }, created: true, warnings: ['Nước rửa chén 100ml: kho còn 40, cần 100 suất.'] });
    const root = render(<EventWheelDesk />);
    await flush();
    await act(async () => click(button(root, 'Tạo bộ Giáng sinh Xanh 2026 (chủ duyệt 20/12)')));
    await flush();
    expect(m.post).toHaveBeenCalledWith('/admin/event-wheel/presets/xmas-2026');
    expect(root.textContent).toContain('Nước rửa chén 100ml: kho còn 40');
  });

  it('thống kê theo nguồn mời: một dòng mỗi src + chiến dịch', async () => {
    m.post.mockResolvedValue({ event: { id: 'e1' }, created: false, warnings: [] });
    const root = render(<EventWheelDesk />);
    await flush();
    await act(async () => click(button(root, 'Tạo bộ Giáng sinh Xanh 2026 (chủ duyệt 20/12)')));
    await flush();
    const table = root.querySelector('[data-testid=wheel-by-source]')!;
    expect(table.textContent).toContain('zalo-ban-be');
    expect(table.textContent).toContain('xmas-wheel-2026');
  });
});

describe('link mời theo kênh', () => {
  it('Zalo mở thẳng trang quay trong Mini App, kênh khác mở web; đều có src và utm', () => {
    const links = wheelInviteLinks({ web: 'https://tubutree.com', mini: 'https://zalo.me/s/123' });
    const zalo = links.find((l) => l.src === 'zalo-ban-be')!;
    expect(zalo.url).toBe('https://zalo.me/s/123/quay-qua?src=zalo-ban-be&utm_source=zalo&utm_medium=tin-nhan&utm_campaign=xmas-wheel-2026');
    const fb = links.find((l) => l.src === 'fb-page')!;
    expect(fb.url).toBe('https://tubutree.com/quay-qua?src=fb-page&utm_source=facebook&utm_medium=social&utm_campaign=xmas-wheel-2026');
    expect(links.map((l) => l.src)).toEqual(['zalo-ban-be', 'zalo-nhat-ky', 'email', 'fb-ca-nhan', 'fb-page', 'fb-ads']);
  });
});
