// @vitest-environment jsdom
import { act, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WheelState } from '@tubutree/app-core/api/event-wheel';
import { click, flush, render as mount, type Rendered } from '@/test-utils/dom';

/** Trang /quay-qua mang vòng quay ngay trong HTML đầu: khách không phải đợi JS tải xong rồi mới gọi API. */
const m = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  push: vi.fn(),
  track: vi.fn(),
  phase: 'guest' as string,
  openWheel: vi.fn(),
  cookie: undefined as string | undefined,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (m.cookie === undefined ? undefined : { value: m.cookie }) }) }));
vi.mock('@/lib/api', () => ({ getOpenWheel: m.openWheel }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ isLoaded: true }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get, post: m.post } }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => m.phase, PrebuiltGuest: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({}), useOptionalAuth: () => null }));
vi.mock('@/lib/error-text', () => ({ actionErrorText: (e: Error) => e.message, loadErrorText: (e: Error) => e.message }));
vi.mock('@/lib/analytics', async (orig) => ({ ...(await orig<object>()), trackPurchase: m.track }));
vi.mock('@/components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/components/login-required', () => ({ AuthLoading: () => <p>khung chờ</p>, SessionUnavailable: () => <p>mất kết nối</p> }));
vi.mock('@/components/event-quests/quests-panel', () => ({ EventQuestsPanel: () => null }));

import { PrebuiltGuest } from '@/lib/auth-phase';
import QuayQuaPage, { generateMetadata } from '@/app/quay-qua/page';
import { EventWheelView } from './wheel-view';

const OPEN: WheelState = {
  event: { slug: 'christmas-2026', title: 'Vòng quay Giáng Sinh 2026', themeKey: 'christmas', color: null, hero: '#8c1c13', accent: '#1f4d35', bannerImage: null, startsAt: '2026-12-20T17:00:00Z', endsAt: '2099-01-01T00:00:00Z', rules: ['Thể lệ một'], open: true, welcomeTickets: 3 },
  prizes: [
    { id: 'p1', label: '50 Điểm Xanh', type: 'POINTS', d: 'M0 0Z', angle: 90, text: '50 Điểm Xanh', fill: '#8c1c13' },
    { id: 'p2', label: 'Ly tre', type: 'PHYSICAL_GIFT', d: 'M0 0Z', angle: 270, text: 'Ly tre', fill: '#1f4d35' },
  ],
  milestones: [],
  me: null,
};
const MEMBER = { ...OPEN, me: { tickets: 3, spins: 0, groups: [], gifts: [] }, welcomeText: '' };

let mounted: Rendered[] = [];
const render = (ui: ReactElement) => {
  const r = mount(ui);
  mounted.push(r);
  return r;
};
const link = (root: ParentNode, text: string) => [...root.querySelectorAll('a')].find((a) => a.textContent === text);
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.startsWith(text));

beforeEach(() => {
  vi.clearAllMocks();
  m.phase = 'guest';
  m.cookie = undefined;
  m.get.mockImplementation(async (url: string) => (url === '/event-wheel/active' ? { slug: 'christmas-2026' } : OPEN));
  m.post.mockResolvedValue(MEMBER);
  m.openWheel.mockResolvedValue(OPEN);
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
  document.body.innerHTML = '';
});

describe('EventWheelView có sẵn vòng quay từ máy chủ', () => {
  it('khách: HTML đầu có tên sự kiện, vòng quay và nút Đăng nhập; mở trang không gọi API lần nữa', async () => {
    const html = renderToString(<EventWheelView initial={OPEN} />);
    expect(html).toContain('Vòng quay Giáng Sinh 2026');
    expect(html).toContain('data-testid="wheel"');
    expect(html).toContain('href="/dang-nhap?returnTo=%2Fquay-qua"');
    render(<EventWheelView initial={OPEN} />);
    await flush();
    expect(m.get).not.toHaveBeenCalled();
    expect(m.post).not.toHaveBeenCalled();
  });

  it('link mời: nút Đăng nhập trong HTML đầu mang theo nguồn, vì khách có thể chạm trước khi JS kịp nhớ nguồn', () => {
    const html = renderToString(<EventWheelView initial={OPEN} entry={{ source: 'zalo', campaign: 'xmas', medium: 'oa', ref: 'ABC12' }} />);
    const back = decodeURIComponent(/returnTo=([^"]+)"/.exec(html)![1]!);
    expect(back).toBe('/quay-qua?src=zalo&utm_campaign=xmas&utm_medium=oa&ref=ABC12');
  });

  it('đang khôi phục phiên: thấy vòng quay ngay, nút chính chờ, không mời đăng nhập, chạm vòng không làm gì', () => {
    m.phase = 'loading';
    const { container } = render(<EventWheelView initial={OPEN} />);
    expect(container.textContent).toContain('Vòng quay Giáng Sinh 2026');
    expect(container.textContent).not.toContain('khung chờ');
    expect(link(container, 'Đăng nhập')).toBeUndefined();
    expect(button(container, 'Đang mở vòng quay…')!.disabled).toBe(true);
    click(container.querySelector('button[aria-label="Chạm vòng để quay"]'));
    expect(m.push).not.toHaveBeenCalled();
    expect(m.post).not.toHaveBeenCalled();
  });

  it('khách đã đăng nhập: vào thẳng sự kiện đã biết, bớt lượt hỏi sự kiện đang mở; xong thì có nút quay', async () => {
    m.phase = 'authenticated';
    const { container } = render(<EventWheelView initial={OPEN} />);
    expect(container.textContent).toContain('Vòng quay Giáng Sinh 2026');
    await flush();
    expect(m.get).not.toHaveBeenCalled();
    expect(m.post).toHaveBeenCalledWith('/event-wheel/events/christmas-2026/enter');
    expect(button(container, 'QUAY NGAY')).toBeDefined();
  });

  it('khách đã đăng nhập, vào sự kiện lỗi: báo lỗi và Thử lại; thử lại thì hỏi lại sự kiện đang mở', async () => {
    m.phase = 'authenticated';
    m.post.mockRejectedValueOnce(new Error('Máy chủ bận'));
    const { container } = render(<EventWheelView initial={OPEN} />);
    await flush();
    expect(container.textContent).toContain('Máy chủ bận');
    expect(container.querySelector('[data-testid=wheel]')).toBeNull();
    click(button(container, 'Thử lại')!);
    await flush();
    expect(m.get).toHaveBeenCalledWith('/event-wheel/active');
    expect(button(container, 'QUAY NGAY')).toBeDefined();
  });

  it('sự kiện vừa đóng giữa lúc mở trang: khách còn quà vẫn thấy Túi quà, không kẹt ở nút chờ', async () => {
    m.phase = 'authenticated';
    m.post.mockRejectedValueOnce(Object.assign(new Error('Sự kiện đã đóng'), { status: 404, statusCode: 404 }));
    m.get.mockResolvedValue({ gifts: [{ id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2099-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày để nhận' }] });
    const { container } = render(<EventWheelView initial={OPEN} />);
    await flush();
    expect(container.textContent).toContain('Còn 7 ngày để nhận');
    expect(button(container, 'Đang mở vòng quay…')).toBeUndefined();
  });

  it('mất kết nối lúc khôi phục phiên: vẫn nói mất kết nối, không để nút chờ mãi', () => {
    m.phase = 'unavailable';
    const { container } = render(<EventWheelView initial={OPEN} />);
    expect(container.textContent).toContain('mất kết nối');
    expect(container.querySelector('[data-testid=wheel]')).toBeNull();
  });

  it('máy bật giảm chuyển động: hydrate không lệch HTML máy chủ, đèn vành vẫn đứng yên', async () => {
    const box = document.createElement('div');
    document.body.appendChild(box);
    const matchMedia = window.matchMedia;
    const setMedia = (value: unknown) => Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value });
    setMedia(undefined);
    box.innerHTML = renderToString(<EventWheelView initial={OPEN} />);
    setMedia(() => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const errors: unknown[] = [];
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(box, <EventWheelView initial={OPEN} />, { onRecoverableError: (e) => errors.push(e) });
    });
    expect(errors).toEqual([]);
    expect(box.querySelector('[data-testid=wheel]')).not.toBeNull();
    expect(box.querySelectorAll('animate')).toHaveLength(0);
    act(() => root.unmount());
    setMedia(matchMedia);
  });

  it('ảnh quà hỏng trước khi hydrate: vẫn lùi về hộp quà vẽ sẵn, không để ô trắng', async () => {
    const withImage = { ...OPEN, prizes: OPEN.prizes.map((p) => (p.type === 'PHYSICAL_GIFT' ? { ...p, imageUrl: 'https://cdn.example.com/ly-tre.jpg' } : p)) };
    const box = document.createElement('div');
    document.body.appendChild(box);
    box.innerHTML = renderToString(<EventWheelView initial={withImage} />);
    expect(box.querySelector('[data-testid=wheel] img')).not.toBeNull();
    const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(0);
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(box, <EventWheelView initial={withImage} />);
    });
    expect(box.querySelector('[data-testid=wheel] img')).toBeNull();
    act(() => root.unmount());
    complete.mockRestore();
    width.mockRestore();
  });

  it('đếm lời mời đăng nhập: khách thật một lần; máy còn cờ phiên mà mất cookie thì chưa đếm', () => {
    render(<EventWheelView initial={OPEN} />);
    expect(m.track.mock.calls.filter(([name]) => name === 'login_wall_shown')).toHaveLength(1);
    m.track.mockClear();
    window.localStorage.setItem('tubu_web_session', '1');
    try {
      render(<EventWheelView initial={OPEN} />);
      expect(m.track).not.toHaveBeenCalled();
    } finally {
      window.localStorage.removeItem('tubu_web_session');
    }
  });

  it('bấm lùi về bản cũ sau giờ kết thúc: hỏi lại API thay vì mời quay sự kiện đã hết', async () => {
    m.get.mockResolvedValue({ slug: null });
    const { container } = render(<EventWheelView initial={{ ...OPEN, event: { ...OPEN.event, endsAt: '2020-01-01T00:00:00Z' } }} />);
    await flush();
    expect(m.get).toHaveBeenCalledWith('/event-wheel/active');
    expect(container.textContent).toContain('Hiện chưa có sự kiện quay quà nào.');
    expect(link(container, 'Đăng nhập')).toBeUndefined();
  });
});

describe('/quay-qua', () => {
  type Tree = ReactElement<{ children?: ReactNode; initial?: unknown; entry?: unknown }>;
  const search = (q: Record<string, string> = {}) => ({ searchParams: Promise.resolve(q) });
  /** Đi từ gốc trang tới EventWheelView, dựng cả thành phần bất đồng bộ trên đường; ghi lại các loại phần tử đã qua. */
  const open = async (node: ReactNode, seen: unknown[] = []): Promise<{ view: Tree; seen: unknown[] }> => {
    if (!isValidElement(node)) throw new Error('không tới được EventWheelView');
    const el = node as Tree;
    seen.push(el.type);
    if (el.type === EventWheelView) return { view: el, seen };
    if (typeof el.type === 'function' && el.type !== PrebuiltGuest) return open(await (el.type as (p: object) => ReactNode | Promise<ReactNode>)(el.props), seen);
    return open(el.props.children, seen);
  };

  it('khách chưa có phiên: vẽ bản khách ở máy chủ, kèm vòng quay và nguồn của link', async () => {
    const { view, seen } = await open(await QuayQuaPage(search({ src: 'zalo', x: '1' })));
    expect(seen).toContain(PrebuiltGuest);
    expect(view.props.initial).toEqual(OPEN);
    expect(view.props.entry).toEqual({ source: 'zalo' });
  });

  it('có cookie phiên: không vẽ bản khách, kẻo thành viên thấy nút Đăng nhập rồi mới đổi', async () => {
    m.cookie = '1';
    const { view, seen } = await open(await QuayQuaPage(search()));
    expect(seen).not.toContain(PrebuiltGuest);
    expect(view.props.initial).toEqual(OPEN);
  });

  it('API chậm: trong lúc chờ, trang nói đang mở vòng quay thay vì để trống', async () => {
    m.cookie = '1';
    const page = (await QuayQuaPage(search())) as ReactElement<{ fallback: ReactNode }>;
    expect(renderToString(page.props.fallback)).toContain('Đang mở vòng quay…');
    expect(renderToString(page.props.fallback)).toMatch(/<main[^>]* data-skeleton/);
  });

  it('chưa có vòng quay nào về: màn chờ mang dấu khung chờ, câu báo lỗi thì không', async () => {
    m.phase = 'authenticated';
    m.get.mockReturnValue(new Promise(() => {}));
    const { container } = render(<EventWheelView initial={null} />);
    await flush();
    expect(container.textContent).toContain('Đang mở vòng quay…');
    expect(container.querySelector('main')!.hasAttribute('data-skeleton')).toBe(true);

    m.phase = 'unavailable';
    const { container: lost } = render(<EventWheelView initial={null} />);
    expect(lost.querySelector('main')!.hasAttribute('data-skeleton')).toBe(false);
  });

  it('API lỗi: trang vẫn mở, trình duyệt tự tải như trước', async () => {
    m.openWheel.mockRejectedValue(new Error('api down'));
    expect((await open(await QuayQuaPage(search()))).view.props.initial).toBeNull();
    expect((await generateMetadata()).title).toBe('Quay quà');
  });
});
