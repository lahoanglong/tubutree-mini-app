// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WheelMission, WheelState } from '@tubutree/app-core/api/event-wheel';
import { click, flush, render as mount, type Rendered } from '@/test-utils/dom';

/** Trang quay gọn: lưới quà có ảnh, mỗi nhiệm vụ một dòng, lời mời đánh giá tách khỏi phần thưởng. */
const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), push: vi.fn(), phase: 'authenticated' as string }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ isLoaded: true }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => m.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({}), useOptionalAuth: () => null }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message, loadErrorText: (e: Error) => e.message }));
vi.mock('@/lib/analytics', async (orig) => ({ ...(await orig<object>()), trackPurchase: vi.fn() }));
vi.mock('@/components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/components/login-required', () => ({ AuthLoading: () => null, SessionUnavailable: () => null }));
vi.mock('@/components/event-quests/quests-panel', () => ({ EventQuestsPanel: () => null }));

import { EventWheelView } from './wheel-view';

const mission = (code: string, title: string, over: Partial<WheelMission> = {}): WheelMission => ({ code, title, url: 'https://shopee.vn/x', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null, ...over });
const MAPS = 'https://search.google.com/local/writereview?placeid=x';
const maps = (over: Partial<WheelMission> = {}) => mission('FOLLOW_GOOGLEMAPS_TUBUTREE', 'Ghé Tubu Tree trên Google Maps', { url: MAPS, label: 'Ghé xem', ...over });
const DONE = { kind: 'done', label: 'Đã nhận' } as const;
const slice = { d: 'M0 0Z', angle: 90, text: 'x', fill: '#8c1c13' };
const state = (items: WheelMission[], gifts: object[] = []) =>
  ({
    event: { slug: 'tet', title: 'Tết Xanh', themeKey: 'tet', color: null, hero: '#9b1c1c', accent: '#7a5608', bannerImage: null, endsAt: '2099-01-01T00:00:00Z', rules: ['Thể lệ một'], open: true, welcomeTickets: 3 },
    prizes: [
      { id: 'p1', label: 'Nước giặt Pineboo', type: 'PHYSICAL_GIFT', imageUrl: 'https://cdn.example.vn/nuoc-giat.jpg', slug: 'nuoc-giat', ...slice },
      { id: 'p2', label: 'Món đã ẩn', type: 'PHYSICAL_GIFT', imageUrl: null, slug: null, ...slice },
      { id: 'p3', label: '500 Điểm Xanh', type: 'POINTS', ...slice },
      { id: 'p4', label: 'Chúc may mắn lần sau', type: 'NONE', ...slice },
    ],
    milestones: [],
    me: { tickets: 3, spins: 0, groups: [{ title: 'Shopee · Ưu tiên', collapsed: false, items }], gifts },
    welcomeText: '',
  }) as unknown as WheelState & { welcomeText: string };

let mounted: Rendered[] = [];
async function open(s: WheelState) {
  m.get.mockImplementation(async (url: string) => (url === '/event-wheel/active' ? { slug: 'tet' } : s));
  m.post.mockResolvedValue(s);
  const r = mount(<EventWheelView />);
  mounted.push(r);
  await flush();
  await flush();
  return r.container;
}
const region = (root: ParentNode, name: string) => root.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!;
const rows = (root: ParentNode) => [...region(root, 'Nhiệm vụ').querySelectorAll('li')];

beforeEach(() => {
  vi.clearAllMocks();
  m.phase = 'authenticated';
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
});

describe('Giải thưởng (web)', () => {
  it.each(['guest', 'authenticated'])('%s: mỗi quà một thẻ có hình, chạm mở trang món; không có ô chúc may mắn', async (phase) => {
    m.phase = phase;
    const s = state([]);
    const root = await open(phase === 'guest' ? { ...s, me: null } : s);
    const box = region(root, 'Giải thưởng');
    const tiles = [...box.querySelectorAll('li')];
    expect(tiles.map((t) => t.textContent)).toEqual(['Nước giặt Pineboo', 'Món đã ẩn', '500 Điểm Xanh']);
    expect(tiles.every((t) => t.querySelector('img, svg'))).toBe(true);
    expect(tiles[0]!.querySelector('img')!.getAttribute('src')).toContain('nuoc-giat.jpg');
    expect(tiles[0]!.querySelector('img')!.getAttribute('loading')).toBe('lazy');
    expect([...box.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/san-pham/nuoc-giat']);
  });
});

describe('Nhiệm vụ (web)', () => {
  it('một thẻ, mỗi việc một dòng: logo, tên ngắn, +1, nút ngắn; việc xong không còn hiện, có tiến độ', async () => {
    const root = await open(state([mission('FOLLOW_SHOPEE_TUBUTREE', 'Follow Shopee Tubu Tree', DONE), mission('FOLLOW_SHOPEE_FUWA3E_TQ', 'Follow Shopee Fuwa3e Official (Toàn Quốc)'), mission('FOLLOW_TIKTOK_TUBUTREE', 'Follow TikTok Tubu Tree')]));
    expect(region(root, 'Nhiệm vụ').textContent).toContain('Đã làm 1/3');
    expect(rows(root).map((r) => r.textContent)).toEqual(['Fuwa3e+1Theo dõi ShopeeTheo dõi', 'Tubu Tree+1Theo dõi TikTokTheo dõi']);
    expect(rows(root).every((r) => r.querySelector('svg'))).toBe(true);
    expect(rows(root)[1]!.querySelector('button')!.getAttribute('aria-label')).toBe('Theo dõi Tubu Tree trên TikTok');
    // Số lượt đứng cạnh tên, không chiếm cột riêng: cột chữ đủ rộng để dòng phụ không gãy ở máy hẹp.
    const shapes = rows(root).map((r) => r.firstElementChild!);
    expect(shapes.map((x) => x.children.length)).toEqual([3, 3]);
    expect(new Set(shapes.map((x) => x.className)).size).toBe(1);
    expect(shapes[0]!.className).toContain('grid-cols-[1.75rem_minmax(0,1fr)_6rem]');
  });

  const MANY = ['SHOPEE_TUBUTREE', 'SHOPEE_FUWA3E_TQ', 'TIKTOK_TUBUTREE', 'TIKTOK_FUWA3E', 'X_TUBUTREE', 'YOUTUBE_TUBUTREE', 'INSTAGRAM_TUBUTREE'].map((c) => `FOLLOW_${c}`);

  it('chỉ hiện 5 việc chưa làm, nút Xem thêm mở phần còn lại', async () => {
    const root = await open(state(MANY.map((c) => mission(c, c))));
    expect(rows(root)).toHaveLength(5);
    click([...region(root, 'Nhiệm vụ').querySelectorAll('button')].find((b) => b.textContent === 'Xem thêm 2 nhiệm vụ')!);
    expect(rows(root)).toHaveLength(7);
    expect(region(root, 'Nhiệm vụ').textContent).not.toContain('Xem thêm');
  });

  it('nhận lượt xong: dòng báo đã nhận rồi biến mất, việc kế trồi lên, lời báo còn lại ở đầu thẻ', async () => {
    const list = (first: Partial<WheelMission>) => state(MANY.slice(0, 6).map((c, i) => mission(c, c, i === 0 ? first : {})));
    const root = await open(list({ kind: 'claim', label: 'Nhận +1 lượt', waitMs: 0 }));
    expect(rows(root)).toHaveLength(5);
    m.post.mockResolvedValue(list(DONE));
    vi.useFakeTimers();
    try {
      await act(async () => click(rows(root)[0]!.querySelector('button')!));
      expect(rows(root)[0]!.hasAttribute('data-done')).toBe(true);
      expect(rows(root)).toHaveLength(5);
      await act(async () => void vi.advanceTimersByTime(1000));
    } finally {
      vi.useRealTimers();
    }
    expect(rows(root)).toHaveLength(5);
    expect(rows(root).some((r) => r.hasAttribute('data-done'))).toBe(false);
    expect(region(root, 'Nhiệm vụ').querySelector('[role=status]')).not.toBeNull();
    expect(region(root, 'Nhiệm vụ').textContent).toContain('Đã làm 1/6');
  });

  it('làm hết: không còn dòng nào, một câu báo xong; việc làm lại được (hôm sau) thì hiện lại', async () => {
    const root = await open(state([mission('DAILY_CHECKIN', 'Điểm danh', DONE)]));
    expect(rows(root)).toHaveLength(0);
    expect(region(root, 'Nhiệm vụ').textContent).toContain('Bạn đã làm hết nhiệm vụ.');
    const next = await open(state([mission('DAILY_CHECKIN', 'Điểm danh', { kind: 'claim', label: 'Nhận +1 lượt', waitMs: 0 })]));
    expect(rows(next)).toHaveLength(1);
  });

  it('Google Maps: bấm mở đúng link của nhiệm vụ và ghi nhận việc mở; lời báo sau đó không nhắc theo dõi hay đánh giá', async () => {
    const w = vi.spyOn(window, 'open').mockReturnValue(null);
    const root = await open(state([maps()]));
    expect(rows(root)[0]!.textContent).toBe('Tubu TreeGhé Google Maps+1Ghé xem');
    m.post.mockResolvedValue(state([maps({ kind: 'claim', label: 'Nhận +1 lượt', waitMs: 0 })]));
    await act(async () => click(rows(root)[0]!.querySelector('button')!));
    expect(w).toHaveBeenCalledWith(MAPS, '_blank', 'noopener,noreferrer');
    expect(m.post).toHaveBeenLastCalledWith('/event-wheel/missions/FOLLOW_GOOGLEMAPS_TUBUTREE/start', { slug: 'tet' });
    expect(rows(root)[0]!.textContent).toContain('Xem xong, bạn quay lại đây để nhận lượt nhé.');
    expect(region(root, 'Nhiệm vụ').textContent).not.toMatch(/đánh giá/i);
    w.mockRestore();
  });

  it.each([['chưa làm', {}], ['đã nhận lượt', DONE]])('thẻ Google Maps nói rõ lượt tính cho việc mở trang và có đường lùi về trang cửa hàng; hiện như nhau khi %s', async (_n, over) => {
    const root = await open(state([maps(over)]));
    const box = region(root, 'Tubu Tree trên Google Maps');
    expect(box.textContent).toContain('không phụ thuộc bạn có viết đánh giá hay chấm mấy sao');
    expect(box.textContent).not.toMatch(/không kèm quà|\+1/);
    const a = box.querySelector('a')!;
    expect([a.textContent, a.getAttribute('href'), a.getAttribute('target')]).toEqual(['Xem trang cửa hàng', 'https://maps.app.goo.gl/YvyHoDZ2NQi9TxuHA', '_blank']);
    const before = m.post.mock.calls.length;
    click(a);
    expect(m.post.mock.calls).toHaveLength(before);
  });

  it('máy chủ không trả việc Google Maps (khách chưa mua hàng): không có dòng, không có thẻ', async () => {
    const root = await open(state([mission('FOLLOW_X_TUBUTREE', 'Follow X')]));
    expect(root.textContent).not.toMatch(/đánh giá|Ghé xem|Google Maps/i);
  });
});

describe('Túi quà (web)', () => {
  it('dòng quà có ảnh món', async () => {
    const root = await open(state([], [{ id: 'c1', label: 'Nước giặt Pineboo', status: 'IN_CART', expiresAt: '2099-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận', imageUrl: 'https://cdn.example.vn/tui.jpg' }]));
    expect([...root.querySelectorAll('img')].some((i) => i.getAttribute('src')?.includes('tui.jpg'))).toBe(true);
  });
});
