import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WheelMission } from '@tubutree/app-core/api/event-wheel';

/** Trang quay gọn trên Mini App, cùng luật với web: mỗi nhiệm vụ một dòng có logo kênh, quà nào cũng có hình, hộp quà mở nắp. */
const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), navigate: vi.fn(), notify: vi.fn(), open: vi.fn(), copy: vi.fn() }));
vi.mock('../utils/entry-source', () => ({ getSessionAttribution: () => null }));
vi.mock('../store/auth', () => ({ useAuthStore: (pick: (s: object) => unknown) => pick({ user: {}, linkZalo: vi.fn() }) }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('zmp-ui', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useNavigate: () => m.navigate,
}));
vi.mock('../services/zmp-bridge', () => ({
  isAllowedExternalUrl: (url: string) => new URL(url).hostname === 'zalo.me',
  openExternal: m.open,
  shareWebLink: vi.fn(),
}));
vi.mock('../utils/clipboard', () => ({ copyText: m.copy }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('../services/api', () => ({ getErrorMessage: (e: Error) => e.message }));
vi.mock('../hooks/use-notify', () => ({ useNotify: () => ({ notify: m.notify }) }));
vi.mock('../hooks/use-auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('../components/ui/auth-gate', () => ({ AuthPhaseView: () => null }));
vi.mock('../components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('../components/ui/bottom-sheet', () => ({
  BottomSheet: ({ open, title, footer, children }: { open: boolean; title: string; footer: ReactNode; children?: ReactNode }) =>
    open ? <div role="dialog" aria-label={title}>{children}{footer}</div> : null,
}));
vi.mock('../components/event-quests/quests-panel', () => ({ EventQuestsPanel: () => null }));

import EventWheelPage from './event-wheel';

const mission = (code: string, title: string, over: Partial<WheelMission> = {}) => ({ code, title, url: 'https://shopee.vn/x', sub: '+1 lượt', kind: 'open', label: 'Mở & Follow', waitMs: null, ...over });
const DONE = { kind: 'done', label: 'Đã nhận' } as const;
const slice = { d: 'M0 0Z', angle: 90, text: 'x', fill: '#8c1c13' };
const SHOPEE = mission('FOLLOW_SHOPEE_TUBUTREE', 'Follow Shopee Tubu Tree');
const FUWA = mission('FOLLOW_SHOPEE_FUWA3E_TQ', 'Follow Shopee Fuwa3e Official (Toàn Quốc)');
const TIKTOK = mission('FOLLOW_TIKTOK_TUBUTREE', 'Follow TikTok Tubu Tree');
const PHOTO = 'https://cdn.example.vn/nuoc-giat.jpg';
const state = (items: object[], me: object = {}, more: object[] = []) => ({
  event: { slug: 'tet', title: 'Tết Xanh', themeKey: 'tet', color: null, hero: '#9b1c1c', accent: '#7a5608', bannerImage: null, endsAt: '2099-01-01T00:00:00Z', rules: [], open: true, welcomeTickets: 3 },
  prizes: [
    { id: 'p1', label: 'Nước giặt Pineboo', type: 'PHYSICAL_GIFT', imageUrl: PHOTO, slug: 'nuoc-giat', ...slice },
    { id: 'p2', label: 'Món đã ẩn', type: 'PHYSICAL_GIFT', imageUrl: null, slug: null, ...slice },
    { id: 'p3', label: '500 Điểm Xanh', type: 'POINTS', ...slice },
    { id: 'p4', label: 'Chúc may mắn lần sau', type: 'NONE', ...slice },
  ],
  milestones: [],
  me: { tickets: 3, spins: 0, groups: [{ title: 'Shopee · Ưu tiên', collapsed: false, items }, { title: 'Xem thêm kênh khác', collapsed: true, items: more }], gifts: [], ...me },
  welcomeText: '',
});
async function open(s: object) {
  m.post.mockResolvedValue(s);
  const view = render(<EventWheelPage path="/quay-qua" />);
  await screen.findByRole('button', { name: /QUAY NGAY/ });
  return view;
}
const tasks = () => within(screen.getByRole('region', { name: 'Nhiệm vụ' })).getAllByRole('listitem');
const rowText = () => tasks().map((r) => r.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockResolvedValue({ slug: 'tet' });
  m.copy.mockResolvedValue(true);
});
afterEach(() => vi.useRealTimers());

describe('Nhiệm vụ (Mini App)', () => {
  it('một thẻ, mỗi việc một dòng: logo, tên ngắn, +1, nút ngắn; việc xong không hiện, có tiến độ', async () => {
    await open(state([{ ...SHOPEE, ...DONE }, FUWA], {}, [TIKTOK]));
    expect(screen.getByRole('region', { name: 'Nhiệm vụ' })).toHaveTextContent('Đã làm 1/3');
    expect(rowText()).toEqual(['Fuwa3e+1Theo dõi ShopeeChép link', 'Tubu Tree+1Theo dõi TikTokChép link']);
    expect(tasks().every((r) => r.querySelector('svg'))).toBe(true);
    // Trên màn kênh chỉ là logo nên tên nút phải nói tên kênh.
    expect(within(tasks()[1]!).getByRole('button', { name: 'Chép link Tubu Tree trên TikTok' })).toBeEnabled();
  });

  it('kênh ngoài Zalo giữ nút "Chép link" và không mở trang ngoài; kênh Zalo thì "Theo dõi" và mở được', async () => {
    const zalo = mission('FOLLOW_ZALO_TUBUTREE', 'Quan tâm Zalo OA Tubu Tree', { url: 'https://zalo.me/tubutree' });
    await open(state([SHOPEE, zalo]));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Chép link Tubu Tree trên Shopee' })));
    expect(m.copy).toHaveBeenCalledWith('https://shopee.vn/x');
    expect(m.open).not.toHaveBeenCalled();
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Theo dõi Tubu Tree trên Zalo' })));
    expect(m.open).toHaveBeenCalledWith('https://zalo.me/tubutree');
  });

  it('chỉ còn việc Google Maps: câu hướng dẫn nói ghé Google Maps, không bảo theo dõi', async () => {
    const maps = mission('FOLLOW_GOOGLEMAPS_TUBUTREE', 'Ghé Tubu Tree trên Google Maps', { url: 'https://maps.app.goo.gl/x' });
    await open(state([{ ...SHOPEE, ...DONE }, maps]));
    const region = screen.getByRole('region', { name: 'Nhiệm vụ' });
    expect(region).toHaveTextContent('Chép link, dán vào trình duyệt để ghé Google Maps, rồi quay lại nhận lượt.');
    expect(region).not.toHaveTextContent('để theo dõi');
  });

  it('còn cả kênh theo dõi lẫn Google Maps: giữ câu hướng dẫn chung', async () => {
    const maps = mission('FOLLOW_GOOGLEMAPS_TUBUTREE', 'Ghé Tubu Tree trên Google Maps', { url: 'https://maps.app.goo.gl/x' });
    await open(state([SHOPEE, maps]));
    expect(screen.getByRole('region', { name: 'Nhiệm vụ' })).toHaveTextContent('để theo dõi');
  });

  it('vừa nhận lượt: dòng còn đứng tại chỗ trong lúc rời đi', async () => {
    await open(state([{ ...SHOPEE, kind: 'claim', label: 'Nhận +1 lượt', waitMs: 0 }, FUWA]));
    expect(rowText()).toEqual(['Tubu Tree+1Theo dõi ShopeeNhận lượt', 'Fuwa3e+1Theo dõi ShopeeChép link']);
    m.post.mockResolvedValue(state([{ ...SHOPEE, ...DONE }, FUWA], { tickets: 4 }));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Nhận lượt Tubu Tree trên Shopee' })));
    expect(rowText()).toEqual(['Tubu Tree+1Theo dõi ShopeeĐã nhận', 'Fuwa3e+1Theo dõi ShopeeChép link']);
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đã cộng 1 lượt quay cho bạn.' }));
  });
});

describe('Giải thưởng và Túi quà (Mini App)', () => {
  it('mỗi quà một thẻ có hình, chạm mở trang món; món ẩn không bấm được; không có ô chúc may mắn', async () => {
    await open(state([]));
    const box = screen.getByRole('region', { name: 'Giải thưởng' });
    const tiles = within(box).getAllByRole('listitem');
    expect(tiles.map((t) => t.textContent)).toEqual(['Nước giặt Pineboo', 'Món đã ẩn', '500 Điểm Xanh']);
    expect(tiles.every((t) => t.querySelector('img, svg'))).toBe(true);
    expect(tiles[0]!.querySelector('img')).toHaveAttribute('src', expect.stringContaining('nuoc-giat.jpg'));
    expect(tiles[0]!.querySelector('img')).toHaveAttribute('loading', 'lazy');
    expect(within(box).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(within(box).getByRole('button', { name: 'Nước giặt Pineboo' }));
    expect(m.navigate).toHaveBeenCalledWith('/product/nuoc-giat');
  });

  it('túi quà: quà có ảnh món và chạm vào mở trang món; chưa có ảnh thì vẽ hộp quà', async () => {
    const gift = (id: string, label: string, imageUrl: string | null) => ({ id, label, status: 'IN_CART', expiresAt: '2099-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận', imageUrl });
    await open(state([], { gifts: [gift('a', 'Nước giặt Pineboo', 'https://cdn.example.vn/tui.jpg'), gift('b', 'Món đã ẩn', null)] }));
    const bag = within(screen.getByRole('region', { name: 'Túi quà của tôi' })).getAllByRole('listitem');
    expect(bag[0]!.querySelector('img')).toHaveAttribute('src', expect.stringContaining('tui.jpg'));
    expect(bag[1]!.querySelector('svg')).not.toBeNull();
    fireEvent.click(within(bag[0]!).getByRole('button', { name: /^Nước giặt Pineboo/ }));
    expect(m.navigate).toHaveBeenCalledWith('/product/nuoc-giat');
    expect(within(bag[1]!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Xem giỏ']);
  });
});

describe('Hộp quà khi trúng (Mini App)', () => {
  const proto = Element.prototype as { animate?: unknown };
  const played: Element[] = [];
  beforeEach(() => {
    played.length = 0;
    proto.animate = function (this: Element) {
      played.push(this);
      return { cancel: () => undefined };
    };
  });
  afterEach(() => {
    delete proto.animate;
    vi.unstubAllGlobals();
  });
  async function win() {
    await open(state([]));
    vi.useFakeTimers();
    m.post.mockResolvedValue({ result: { id: 's1', prizeId: 'p1', label: 'Nước giặt Pineboo', type: 'PHYSICAL_GIFT', line: '', imageUrl: PHOTO }, state: state([], { tickets: 2, spins: 1 }) });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /QUAY NGAY/ })));
    await act(async () => void vi.advanceTimersByTime(4300));
    return screen.getByRole('dialog', { name: 'Nước giặt Pineboo' });
  }

  it('nắp bật ra rồi ảnh món nảy lên khỏi hộp', async () => {
    const box = await win();
    const [lid, photo] = ['win-lid', 'win-photo'].map((id) => within(box).getByTestId(id));
    expect(photo!.querySelector('img')).toHaveAttribute('src', expect.stringContaining('nuoc-giat.jpg'));
    expect(photo!.querySelector('img')).toHaveAttribute('loading', 'eager');
    expect(played).toEqual(expect.arrayContaining([lid, photo]));
  });

  it('máy đặt giảm chuyển động: thấy ngay hộp đã mở và món quà, không hiệu ứng nào chạy', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
    const box = await win();
    expect(within(box).getByTestId('win-photo').querySelector('img')).not.toBeNull();
    expect(within(box).getByTestId('win-lid').style.transform).toContain('rotate');
    expect(played.filter((el) => box.contains(el))).toEqual([]);
  });
});
