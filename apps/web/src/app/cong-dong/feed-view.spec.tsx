// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import type { FeedItem, FeedPreviewItem } from '@tubutree/app-core/api/feed';
import { POST_CARD_SKELETON, POST_CARD_SKELETON_COUNT } from '@tubutree/app-core/community-skeleton';
import { byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Chép ý feed.spec.tsx (Mini App): kênh cộng đồng, cổng đăng nhập, danh sách + lọc (sắp xếp, danh mục, chưa trả lời, tìm, thẻ),
// trống/lỗi/phân trang, một h1 ở mọi trạng thái, xem trước công khai cho khách. Điều hướng là liên kết thật nên kiểm href.

const mocks = vi.hoisted(() => ({
  auth: { user: null as Record<string, unknown> | null, status: 'authenticated' as string, initialized: true, sessionUnavailable: false, retrySession: vi.fn() },
  get: vi.fn(),
  post: vi.fn(),
  search: '',
  replace: vi.fn(),
  ready: new Set<string>(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));
vi.mock('@/lib/route-map', () => ({ isWebRouteReady: (p: string) => mocks.ready.has(p) }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
  useRouter: () => ({ replace: mocks.replace, push: vi.fn() }),
  usePathname: () => '/cong-dong',
}));
vi.mock('./use-debounced', () => ({ useDebounced: <T,>(v: T) => v }));
vi.mock('@/components/community/use-debounced', () => ({ useDebounced: <T,>(v: T) => v }));
vi.mock('@/components/community/post-composer', () => ({
  PostComposer: ({ open, onPosted, initialProduct }: { open: boolean; onPosted: (m: string) => void; initialProduct?: unknown }) =>
    open ? (
      <div data-testid="composer" data-product={initialProduct ? JSON.stringify(initialProduct) : ''}>
        <button type="button" onClick={() => onPosted('Đã đăng bài 🌿')}>
          stub-dang-xong
        </button>
      </div>
    ) : null,
}));

import { FeedView } from './feed-view';
import { FEED_SUBTITLE } from './feed-shell';

const POST = (id: string, author: string): FeedItem => ({
  id,
  kind: 'TIP',
  status: 'APPROVED',
  title: null,
  body: `Nội dung ${id}`,
  images: [],
  meta: null,
  createdAt: new Date(Date.now() - 3600 * 1000).toISOString(),
  author,
  badge: null,
  authorLevel: 1,
  category: null,
  productTags: [],
  tags: [],
  isPinned: false,
  likeCount: 0,
  commentCount: 0,
  liked: false,
  bestCommentId: null,
  isOwner: false,
});
const CATS = [
  { id: 'c1', slug: 'bep', name: 'Nhà bếp', icon: null },
  { id: 'c2', slug: 'vuon', name: 'Vườn', icon: null },
];
const PREVIEW = (id: string, over: Partial<FeedPreviewItem> = {}): FeedPreviewItem => ({
  id,
  kind: 'TIP',
  title: 'Pha nước rửa chén từ vỏ bưởi',
  snippet: 'Vỏ bưởi ngâm giấm 2 tuần rồi lọc, dùng rất sạch dầu mỡ.',
  image: null,
  createdAt: new Date(Date.now() - 3600 * 1000).toISOString(),
  author: 'Lan',
  badge: null,
  category: { slug: 'meo-vat', name: 'Mẹo vặt', icon: null },
  isPinned: false,
  likeCount: 4,
  commentCount: 2,
  ...over,
});

let config: Record<string, unknown> = {};
let feedImpl: (q: Record<string, unknown>) => unknown;
let previewImpl: () => unknown;

let mounted: Rendered[] = [];
const mount = async (props: Partial<Parameters<typeof FeedView>[0]> = {}) => {
  const r = render(<FeedView {...props} />);
  mounted.push(r);
  await flush(6);
  return r;
};
const feedCalls = () => mocks.get.mock.calls.filter((c) => c[0] === '/feed');
const lastFeedArgs = () => feedCalls().at(-1)![1].query;
const btn = (c: HTMLElement, text: string) => byText(c, 'button', text) as HTMLButtonElement;
const exact = (c: HTMLElement, sel: string, text: string) => Array.from(c.querySelectorAll<HTMLElement>(sel)).find((e) => e.textContent?.trim() === text)!;
/** Nút "+ Đăng" ở đầu trang (w62-01): chữ ngắn "Đăng", tên đọc màn hình "Đăng bài". */
const postButton = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('button[aria-label="Đăng bài"]');
const h1 = (c: HTMLElement) => c.querySelectorAll('h1').length;
const searchInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[placeholder="Tìm câu hỏi, mẹo, bài viết…"]')!;

beforeEach(() => {
  mocks.auth.status = 'authenticated';
  mocks.auth.initialized = true;
  mocks.auth.sessionUnavailable = false;
  mocks.search = '';
  mocks.replace.mockReset();
  mocks.ready = new Set();
  config = { communityPublicPreview: false };
  feedImpl = () => ({ posts: [POST('p1', 'Lan Anh'), POST('p2', 'Minh Tâm')], nextCursor: null });
  previewImpl = () => ({ posts: [] });
  mocks.get.mockReset().mockImplementation(async (path: string, opts?: { query?: Record<string, unknown> }) => {
    if (path === '/feed') return feedImpl(opts?.query ?? {});
    if (path === '/feed/categories') return CATS;
    if (path === '/feed/public-preview') return previewImpl();
    if (path === '/config/public') return config;
    throw new Error(`no mock ${path}`);
  });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('FeedView — không còn chip kênh cộng đồng (w62-01, như Mini App; kênh nằm ở chân trang)', () => {
  const ALL = { community: { zaloGroupUrl: 'https://zalo.me/g/abc', facebookUrl: 'https://facebook.com/tubutree', tiktokUrl: 'https://tiktok.com/@tubu' } };

  it('đã đăng nhập: không có nhóm kênh Zalo/Facebook/TikTok dù đã cấu hình link', async () => {
    config = ALL;
    const { container } = await mount();
    expect(container.querySelector('[aria-label="Kênh cộng đồng của Tubu Tree"]')).toBeNull();
    expect(container.textContent).not.toMatch(/Nhóm Zalo|Facebook|TikTok/);
  });

  it('màn cổng đăng nhập cũng không có chip kênh', async () => {
    mocks.auth.status = 'idle';
    config = ALL;
    const { container } = await mount();
    expect(container.textContent).toContain('Đăng nhập để xem cộng đồng');
    expect(container.textContent).not.toMatch(/Nhóm Zalo|Facebook|TikTok/);
  });
});

describe('FeedView — đã đăng nhập', () => {
  it('chưa đăng nhập: cổng đăng nhập có link, không tải bài', async () => {
    mocks.auth.status = 'idle';
    const { container } = await mount();
    expect(container.textContent).toContain('Đăng nhập để xem cộng đồng');
    expect(container.querySelector('a[href="/dang-nhap?returnTo=%2Fcong-dong"]')).not.toBeNull();
    expect(feedCalls()).toHaveLength(0);
  });

  it('khách lạ: nút Đăng nhập đứng trước đoạn giới thiệu, để tới được nút mà không phải đọc qua chữ', async () => {
    mocks.auth.status = 'idle';
    const { container } = await mount();
    const login = container.querySelector('a[href^="/dang-nhap"]')!;
    const intro = container.querySelector('[data-testid="community-guest-intro"]')!;
    expect(login.compareDocumentPosition(intro) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('đang khôi phục phiên: không hiện cổng đăng nhập và không tải bài', async () => {
    mocks.auth.status = 'idle';
    mocks.auth.initialized = false;
    const { container } = await mount();
    expect(container.textContent).not.toContain('Đăng nhập để xem cộng đồng');
    expect(feedCalls()).toHaveLength(0);
  });

  it('cờ phiên còn mà API không trả lời: nói mất kết nối, không mời đăng nhập lại', async () => {
    mocks.auth.status = 'idle';
    mocks.auth.sessionUnavailable = true;
    const { container } = await mount();
    expect(container.textContent).toContain('Không kết nối được với Tubu Tree');
    expect(container.textContent).not.toContain('Đăng nhập để xem cộng đồng');
  });

  it('tải bài mới nhất, hiện danh sách, mỗi thẻ mở /cong-dong/:id', async () => {
    const { container } = await mount();
    expect(container.textContent).toContain('Lan Anh');
    expect(container.textContent).toContain('Minh Tâm');
    expect(lastFeedArgs()).toEqual({ category: undefined, sort: 'new', cursor: undefined, q: undefined, unanswered: undefined, tag: undefined });
    expect(container.querySelector('a[href="/cong-dong/p1"]')?.textContent).toBe('Nội dung p1');
  });

  it('hàng lọc cuộn ngang ở điện thoại làm mờ mép phía còn chip', async () => {
    const { container } = await mount();
    const row = container.querySelector('[role="group"][aria-label="Chọn danh mục"]')!.parentElement!;
    expect(row.className).toContain('tubu-scroll-fade');
  });

  it('chip sắp xếp, danh mục, chưa trả lời đổi tham số truy vấn', async () => {
    const { container } = await mount();
    click(btn(container, 'Nổi bật'));
    await flush();
    expect(lastFeedArgs()).toMatchObject({ sort: 'popular' });
    click(btn(container, 'Nhà bếp'));
    await flush();
    expect(lastFeedArgs()).toMatchObject({ category: 'bep' });
    click(btn(container, 'Chưa trả lời'));
    await flush();
    expect(lastFeedArgs()).toMatchObject({ unanswered: true });
    click(exact(container, 'button', 'Tất cả'));
    await flush();
    expect(lastFeedArgs()).toMatchObject({ category: undefined });
  });

  it('gõ vào ô tìm kiếm gửi q; có nút xoá khi đã gõ; ô nằm trong form role=search', async () => {
    const { container } = await mount();
    expect(container.querySelector('[role="search"]')).not.toBeNull();
    typeInto(searchInput(container), 'sen đá');
    await flush();
    expect(lastFeedArgs()).toMatchObject({ q: 'sen đá' });
    click(container.querySelector('button[aria-label="Xoá từ khoá"]'));
    await flush();
    expect(lastFeedArgs()).toMatchObject({ q: undefined });
  });

  it('không có nút Xếp hạng (Mini App đã bỏ); Sự kiện ẩn khi route chưa xong, hiện khi xong; nút Đăng bài mở khung soạn', async () => {
    mocks.ready.add('/cong-dong/xep-hang');
    const { container } = await mount();
    expect(container.querySelector('a[aria-label="Bảng xếp hạng"]')).toBeNull();
    expect(byText(container, 'a', 'Xếp hạng')).toBeFalsy();
    expect(container.querySelector('a[aria-label="Sự kiện"]')).toBeNull();
    expect(container.querySelector('[data-testid="composer"]')).toBeNull();
    click(postButton(container));
    expect(document.body.querySelector('[data-testid="composer"]')).not.toBeNull();
  });

  it('Sự kiện hiện khi route sự kiện đã xong', async () => {
    mocks.ready.add('/cong-dong/su-kien');
    const { container } = await mount();
    expect(container.querySelector('a[aria-label="Sự kiện"]')?.getAttribute('href')).toBe('/cong-dong/su-kien');
  });

  it('đăng xong: đóng khung soạn, tải lại bảng tin và hiện câu thông báo', async () => {
    const { container } = await mount();
    click(postButton(container));
    const before = feedCalls().length;
    click(byText(document.body, 'button', 'stub-dang-xong'));
    await flush();
    expect(document.body.querySelector('[data-testid="composer"]')).toBeNull();
    expect(feedCalls().length).toBeGreaterThan(before);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Đã đăng bài 🌿');
  });

  it('mở từ thẻ hashtag (?tag=…&tagName=…): lọc theo thẻ, hiện nhãn, bấm nhãn để bỏ lọc', async () => {
    mocks.search = '?tag=da-nhay-cam&tagName=da%20nh%E1%BA%A1y%20c%E1%BA%A3m';
    const { container } = await mount();
    const pill = container.querySelector<HTMLButtonElement>('button[aria-label="Bỏ lọc thẻ"]')!;
    expect(pill.textContent).toContain('da nhạy cảm');
    expect(lastFeedArgs()).toMatchObject({ tag: 'da-nhay-cam' });
    click(pill);
    await flush();
    expect(mocks.replace).toHaveBeenCalledWith('/cong-dong');
    expect(container.querySelector('button[aria-label="Bỏ lọc thẻ"]')).toBeNull();
    expect(lastFeedArgs()).toMatchObject({ tag: undefined });
  });

  it('không có bài: không lọc thì "Chưa có bài viết nào" kèm "Đăng bài đầu tiên"; đang lọc thì "Không tìm thấy bài phù hợp" không mời đăng', async () => {
    feedImpl = () => ({ posts: [], nextCursor: null });
    const { container } = await mount();
    expect(container.textContent).toContain('Chưa có bài viết nào');
    expect(container.textContent).toContain('Hãy là người đầu tiên chia sẻ hoặc đặt câu hỏi!');
    click(btn(container, 'Chưa trả lời'));
    await flush();
    expect(container.textContent).toContain('Không tìm thấy bài phù hợp');
    expect(byText(container, 'button', 'Đăng bài đầu tiên')).toBeNull();
    click(btn(container, 'Chưa trả lời'));
    await flush();
    click(btn(container, 'Đăng bài đầu tiên'));
    expect(document.body.querySelector('[data-testid="composer"]')).not.toBeNull();
  });

  it('lỗi tải: báo lỗi và Thử lại tải lại', async () => {
    let n = 0;
    feedImpl = () => {
      if (n++ === 0) throw new Error('mất mạng');
      return { posts: [POST('p1', 'Lan Anh')], nextCursor: null };
    };
    const { container } = await mount();
    expect(container.textContent).toContain('mất mạng');
    click(btn(container, 'Thử lại'));
    await flush();
    expect(container.textContent).toContain('Lan Anh');
  });

  it('phân trang: "Xem thêm" nạp trang kế bằng cursor', async () => {
    let n = 0;
    feedImpl = () => (n++ === 0 ? { posts: [POST('p1', 'Lan Anh')], nextCursor: 'cur-2' } : { posts: [POST('p3', 'Hà My')], nextCursor: null });
    const { container } = await mount();
    click(btn(container, 'Xem thêm'));
    await flush();
    expect(container.textContent).toContain('Hà My');
    expect(lastFeedArgs()).toMatchObject({ cursor: 'cur-2' });
    expect(byText(container, 'button', 'Xem thêm')).toBeNull();
  });

  it('về từ trang bài vừa xoá (?deleted=1): báo "Đã xoá bài"', async () => {
    mocks.search = 'deleted=1';
    const { container } = await mount();
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Đã xoá bài');
    mocks.search = '';
  });

  it('?deleted=1 được gỡ khỏi URL sau khi báo, giữ nguyên các tham số khác', async () => {
    mocks.search = 'deleted=1&tag=t1&tagName=Rau';
    const { container } = await mount();
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Đã xoá bài');
    expect(mocks.replace).toHaveBeenCalledWith('/cong-dong?tag=t1&tagName=Rau');
    mocks.search = 'deleted=1';
    mounted.pop()!.unmount();
    mocks.replace.mockReset();
    await mount();
    expect(mocks.replace).toHaveBeenCalledWith('/cong-dong');
    mocks.search = '';
  });

  it('đúng một h1 "Cộng đồng Vườn Tubu" ở mọi trạng thái', async () => {
    mocks.auth.status = 'idle';
    mocks.auth.initialized = false;
    expect(h1((await mount()).container)).toBe(1);
    mocks.auth.initialized = true;
    expect(h1((await mount()).container)).toBe(1);
    mocks.auth.status = 'authenticated';
    const loaded = await mount();
    expect(h1(loaded.container)).toBe(1);
    expect(loaded.container.querySelector('h1')!.textContent).toBe('Cộng đồng Vườn Tubu');
    feedImpl = () => {
      throw new Error('x');
    };
    expect(h1((await mount()).container)).toBe(1);
  });

  it('vùng chạm 44px và tên truy cập; nhãn lọc thẻ không dùng ký tự ✕', async () => {
    mocks.search = '?tag=a&tagName=a';
    const { container } = await mount();
    expect(smallTouchTargets(container)).toEqual([]);
    expect(unnamedControls(container)).toEqual([]);
    expect(container.textContent).not.toContain('✕');
    expect(btn(container, 'Nổi bật').getAttribute('aria-pressed')).toBe('false');
  });

  it('nội dung người dùng không thành HTML', async () => {
    feedImpl = () => ({ posts: [{ ...POST('p1', '<b>Lan</b>'), body: '<img src=x onerror=alert(1)>' }], nextCursor: null });
    const { container } = await mount();
    expect(container.querySelectorAll('img[src="x"], b')).toHaveLength(0);
    expect(container.textContent).toContain('<b>Lan</b>');
  });
});

describe('FeedView — xem trước công khai khi chưa đăng nhập (cờ community.public_preview)', () => {
  beforeEach(() => {
    mocks.auth.status = 'idle';
  });

  it('cờ tắt: cổng đăng nhập như cũ và không gọi API xem trước', async () => {
    const { container } = await mount();
    expect(container.textContent).toContain('Đăng nhập để xem cộng đồng');
    expect(mocks.get.mock.calls.filter((c) => c[0] === '/feed/public-preview')).toHaveLength(0);
    expect(feedCalls()).toHaveLength(0);
  });

  it('server đã nạp bài: hiện ngay (tên gọi, đoạn đầu, số tim/bình luận), chỉ đọc, nút đăng nhập; không tải feed đầy đủ', async () => {
    config = { communityPublicPreview: true };
    const { container } = await mount({ initialPreview: [PREVIEW('p1'), PREVIEW('p2', { title: null, snippet: 'Cây trầu bà lên lá rất nhanh', author: 'Minh' })] });
    expect(container.textContent).toContain('Pha nước rửa chén từ vỏ bưởi');
    expect(container.textContent).toContain('Vỏ bưởi ngâm giấm 2 tuần rồi lọc, dùng rất sạch dầu mỡ.');
    expect(container.textContent).toContain('Cây trầu bà lên lá rất nhanh');
    expect(h1(container)).toBe(1);
    expect(byText(container, 'button', 'Đăng bài')).toBeNull();
    expect(searchInput(container)).toBeNull();
    expect(feedCalls()).toHaveLength(0);
    expect(container.querySelector('a[href="/dang-nhap?returnTo=%2Fcong-dong"]')?.textContent).toBe('Đăng nhập');
  });

  it('đang khôi phục phiên mà server đã nạp bài: giữ bản xem trước, không đổi sang khung chờ', async () => {
    config = { communityPublicPreview: true };
    mocks.auth.status = 'idle';
    mocks.auth.initialized = false;
    const { container } = await mount({ initialPreview: [PREVIEW('p1')] });
    expect(container.textContent).toContain('Pha nước rửa chén từ vỏ bưởi');
    expect(container.querySelector('[aria-hidden="true"][data-testid="feed-preview-loading"]')).toBeNull();
    expect(h1(container)).toBe(1);
  });

  it('bài xem trước không có nút thích/bình luận/mở bài: chỉ có nút lùi đầu trang và lối đăng nhập', async () => {
    config = { communityPublicPreview: true };
    const { container } = await mount({ initialPreview: [PREVIEW('p1')] });
    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual(['/', '/dang-nhap?returnTo=%2Fcong-dong']);
  });

  it('server chưa nạp được: tự tải ở trình duyệt, có khung chờ rồi hiện bài', async () => {
    config = { communityPublicPreview: true };
    let release!: () => void;
    previewImpl = () => new Promise((res) => (release = () => res({ posts: [PREVIEW('p1')] })));
    const { container } = await mount();
    expect(container.querySelector('[data-testid="feed-preview-loading"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Đăng nhập để xem cộng đồng');
    await act(async () => release());
    await flush();
    expect(container.textContent).toContain('Pha nước rửa chén từ vỏ bưởi');
  });

  it('xem trước lỗi hoặc không có bài: về cổng đăng nhập, không báo lỗi cho khách', async () => {
    config = { communityPublicPreview: true };
    previewImpl = () => {
      throw new Error('404');
    };
    expect((await mount()).container.textContent).toContain('Đăng nhập để xem cộng đồng');
    expect((await mount({ initialPreview: [] })).container.textContent).toContain('Đăng nhập để xem cộng đồng');
  });

  it('đã đăng nhập thì không bao giờ dùng/gọi xem trước', async () => {
    mocks.auth.status = 'authenticated';
    config = { communityPublicPreview: true };
    const { container } = await mount({ initialPreview: [PREVIEW('p1')] });
    expect(container.textContent).toContain('Lan Anh');
    expect(container.textContent).not.toContain('Pha nước rửa chén từ vỏ bưởi');
    expect(mocks.get.mock.calls.filter((c) => c[0] === '/feed/public-preview')).toHaveLength(0);
  });
});

describe('/cong-dong — giao diện điện thoại như Mini App', () => {
  it('Sự kiện là chip đầu hàng danh mục như Mini App (R-55): chữ nhìn thấy, không icon, bo tròn, đứng trước Tất cả', async () => {
    mocks.ready.add('/cong-dong/su-kien');
    const { container } = await mount();
    const events = container.querySelector('a[aria-label="Sự kiện"]')!;
    expect(events.textContent?.trim()).toBe('Sự kiện');
    expect(events.querySelector('svg')).toBeNull();
    expect(events.className).toContain('rounded-full');
    const group = container.querySelector('[role="group"][aria-label="Chọn danh mục"]')!;
    expect(group.firstElementChild).toBe(events);
    expect(group.children[1]?.textContent?.trim()).toBe('Tất cả');
    expect(events.closest('[role="group"]')).toBe(group);
  });

  it('đầu trang gọn: một nút "+ Đăng" cạnh tiêu đề, không còn hàng "+ Đăng bài" riêng hay nút Sự kiện riêng', async () => {
    mocks.ready.add('/cong-dong/su-kien');
    const { container } = await mount();
    const post = postButton(container)!;
    expect(post.textContent?.trim()).toBe('Đăng');
    expect(container.querySelectorAll('button[aria-label="Đăng bài"]')).toHaveLength(1);
    expect(exact(container, 'button', 'Đăng bài')).toBeUndefined();
    expect(post.closest('main')!.querySelector('h1')!.compareDocumentPosition(post) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(post.parentElement!.querySelector('a[href="/cong-dong/su-kien"]')).toBeNull();
  });

  it('đã đăng nhập: không có câu phụ đề dưới tiêu đề để bài đầu lên sớm hơn (D6-05)', async () => {
    const { container } = await mount();
    expect(container.textContent).not.toContain(FEED_SUBTITLE);
  });

  it('vùng đầu (nút, ô tìm, chip) nằm trên dải trắng liền khối dưới md', async () => {
    const { container } = await mount();
    const band = searchInput(container).closest('form')!.parentElement!;
    expect(band.className).toContain('max-md:bg-stone-0');
    expect(band.contains(container.querySelector('[aria-label="Chọn danh mục"]'))).toBe(true);
    expect(band.contains(container.querySelector('[aria-label="Sắp xếp"]'))).toBe(true);
  });

  it('danh mục và sắp xếp chung một hàng cuộn ngang, khớp lề 12px của dải trắng và có đệm dọc 4px chứa vùng chạm', async () => {
    const { container } = await mount();
    const cats = container.querySelector('[aria-label="Chọn danh mục"]')!;
    const sorts = container.querySelector('[aria-label="Sắp xếp"]')!;
    const row = cats.parentElement!;
    expect(sorts.parentElement).toBe(row);
    for (const cls of ['max-md:-mx-3', 'max-md:px-3', 'max-md:py-1', 'max-md:flex-row', 'max-md:overflow-x-auto']) expect(row.className).toContain(cls);
    expect(row.className).not.toMatch(/(^|\s)-mx-4(\s|$)/);
  });

  it('điện thoại: ô tìm ẩn, bấm biểu tượng kính lúp thì hiện; đang có từ khoá thì luôn hiện', async () => {
    const { container } = await mount();
    const form = searchInput(container).closest('form')!;
    expect(form.className).toContain('max-md:hidden');
    const toggle = container.querySelector('button[aria-label="Mở ô tìm kiếm"]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      toggle.click();
    });
    expect(form.className).not.toContain('max-md:hidden');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('chip chưa chọn nền be không viền, ô tìm bo tròn như viên thuốc', async () => {
    const { container } = await mount();
    const chip = exact(container, 'button', 'Nhà bếp');
    expect(chip.className).toContain('max-md:bg-stone-100');
    expect(chip.className).toContain('max-md:border-transparent');
    expect(searchInput(container).className).toContain('max-md:rounded-full');
  });

  it('danh sách bài cách nhau dải nền 8px', async () => {
    const { container } = await mount();
    expect(container.querySelector('[data-testid="post-card"]')!.parentElement!.className).toContain('max-md:gap-2');
  });
});

describe('/cong-dong — máy tính: khung rộng 2 cột từ lg', () => {
  const classes = (el: Element) => el.className.split(/\s+/);

  it('khung rộng từ lg, bảng tin 8 cột và cột phụ 4 cột trong lưới 12 cột; dưới lg vẫn một cột như Mini', async () => {
    const { container } = await mount();
    const main = container.querySelector('main')!;
    expect(classes(main)).toEqual(expect.arrayContaining(['max-w-3xl', 'lg:max-w-frame']));
    const grid = main.querySelector('h1')!.closest('header')!.nextElementSibling as HTMLElement;
    expect(classes(grid)).toEqual(expect.arrayContaining(['lg:grid', 'lg:grid-cols-12', 'lg:items-start']));
    const feedCol = grid.firstElementChild as HTMLElement;
    expect(classes(feedCol)).toEqual(expect.arrayContaining(['lg:col-span-8', 'lg:min-w-0', 'flex', 'flex-col']));
    expect(feedCol.querySelector('[data-testid="post-card"]')).not.toBeNull();
    const aside = container.querySelector('[data-testid="feed-aside"]') as HTMLElement;
    expect(aside.parentElement).toBe(grid);
    expect(grid.lastElementChild).toBe(aside);
    expect(classes(aside)).toEqual(expect.arrayContaining(['hidden', 'lg:block', 'lg:col-span-4', 'lg:sticky']));
  });

  it('cột phụ là khung mẹo dùng cộng đồng bằng chữ của shop-copy, không có nút và không gọi API mới', async () => {
    const { container } = await mount();
    const aside = container.querySelector('[data-testid="feed-aside"]') as HTMLElement;
    expect(aside.tagName).toBe('ASIDE');
    expect(aside.getAttribute('aria-label')).toBe('Cách dùng cộng đồng');
    expect(aside.querySelector('h2')!.textContent).toBe('Cách dùng cộng đồng');
    expect(Array.from(aside.querySelectorAll('li')).map((li) => li.textContent)).toEqual([
      'Hỏi rõ vấn đề, kèm ảnh nếu có, để mọi người dễ giúp.',
      'Bấm vào hashtag trong bài để xem các bài cùng chủ đề.',
      'Chọn “Chưa trả lời” để tìm câu hỏi đang cần người giúp.',
    ]);
    expect(aside.querySelector('button, a, input')).toBeNull();
    expect(mocks.get.mock.calls.map((c) => c[0]).sort()).toEqual(['/config/public', '/feed', '/feed/categories']);
  });

  it('khách chưa đăng nhập và lúc chờ cũng có cùng khung hai cột (bản server và bản client khớp nhau)', async () => {
    mocks.auth.status = 'idle';
    const { container } = await mount();
    expect(container.querySelector('main [data-testid="feed-aside"]')).not.toBeNull();
    expect(container.querySelector('main')!.className).toContain('lg:max-w-frame');
  });
});

describe('/cong-dong — tiêu đề chừa chỗ nút lùi', () => {
  it('thanh tiêu đề chừa 64px bên trái cho nút lùi nổi; ô tìm viền mảnh', async () => {
    const { container } = await mount();
    expect(container.querySelector('h1')!.parentElement!.className).toContain('max-md:pl-12');
    expect(searchInput(container).className).toContain('max-md:border-stone-200');
  });
});

describe('/cong-dong — khung chờ giống thẻ bài thật (không nhảy khi bài về)', () => {
  const skeletons = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-testid="post-card-skeleton"]'));

  it('đang khôi phục phiên: 3 thẻ chờ cao đúng số đo chung, ẩn với trình đọc màn hình', async () => {
    mocks.auth.status = 'idle';
    mocks.auth.initialized = false;
    const { container } = await mount();
    const cards = skeletons(container);
    expect(cards).toHaveLength(POST_CARD_SKELETON_COUNT);
    for (const c of cards) {
      expect(c.style.height).toBe(`${POST_CARD_SKELETON.height}px`);
      expect(c.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('đã đăng nhập, bảng tin đang tải: thẻ chờ tràn ngang như thẻ thật, cách nhau cùng khe (gap-3, max-md:gap-2)', async () => {
    feedImpl = () => new Promise(() => {});
    const { container } = await mount();
    const cards = skeletons(container);
    expect(cards).toHaveLength(POST_CARD_SKELETON_COUNT);
    expect(cards[0]!.className).toContain('max-md:-mx-4');
    expect(cards[0]!.className).toContain('max-md:rounded-none');
    const list = cards[0]!.parentElement!;
    expect(list.className).toContain('gap-3');
    expect(list.className).toContain('max-md:gap-2');
  });

  it('khách chờ xem trước: vẫn là thẻ chờ, giữ data-testid feed-preview-loading ở khối cha', async () => {
    mocks.auth.status = 'idle';
    config = { communityPublicPreview: true };
    previewImpl = () => new Promise(() => {});
    const { container } = await mount();
    const wrap = container.querySelector('[data-testid="feed-preview-loading"]')!;
    expect(skeletons(wrap as HTMLElement)).toHaveLength(POST_CARD_SKELETON_COUNT);
  });

  it('bài về thì thẻ chờ biến mất', async () => {
    const { container } = await mount();
    expect(container.querySelector('[data-testid="post-card"]')).not.toBeNull();
    expect(skeletons(container)).toHaveLength(0);
  });
});

describe('FeedView — nút bận giữ focus, vùng báo luôn có trong DOM', () => {
  it('"Xem thêm": đang tải thì aria-busy + aria-disabled, không disabled (giữ focus), bấm tiếp không gọi thêm trang', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    feedImpl = () => {
      if (n++ === 0) return { posts: [POST('p1', 'Lan Anh')], nextCursor: 'cur-2' };
      return gate.then(() => ({ posts: [POST('p3', 'Hà My')], nextCursor: null }));
    };
    const { container } = await mount();
    const more = () => byText(container, 'button', /^(Xem thêm|Đang tải…)$/) as HTMLButtonElement;
    more().focus();
    click(more());
    await flush(2);
    expect(more().textContent).toBe('Đang tải…');
    expect(more().getAttribute('aria-busy')).toBe('true');
    expect(more().getAttribute('aria-disabled')).toBe('true');
    expect(more().disabled).toBe(false);
    expect(document.activeElement).toBe(more());
    click(more());
    await flush(2);
    expect(feedCalls().filter((c) => c[1].query.cursor === 'cur-2')).toHaveLength(1);
    release();
    await flush(6);
    expect(container.textContent).toContain('Hà My');
  });

  it('vùng báo đăng bài luôn có trong DOM (trống thì sr-only), đổi chữ trên cùng phần tử', async () => {
    const { container } = await mount();
    const status = container.querySelector('[role="status"]')!;
    expect(status.textContent).toBe('');
    expect(status.className).toBe('sr-only');
    click(postButton(container));
    click(byText(document.body, 'button', 'stub-dang-xong'));
    await flush();
    expect(container.querySelector('[role="status"]')).toBe(status);
    expect(status.textContent).toContain('Đã đăng bài 🌿');
    expect(status.className).not.toContain('sr-only');
  });
});

describe('FeedView — mở khung soạn có sẵn món từ trang sản phẩm (?hoi=<slug>&hoiTen=<tên>)', () => {
  const composer = () => document.body.querySelector<HTMLElement>('[data-testid="composer"]');
  const product = () => JSON.parse(composer()!.getAttribute('data-product') || 'null');

  it('đã đăng nhập: mở khung soạn một lần, gắn đúng món, gỡ hai tham số khỏi URL', async () => {
    mocks.search = `hoi=nuoc-rua-chen&hoiTen=${encodeURIComponent('Nước rửa chén')}`;
    await mount();
    expect(composer()).not.toBeNull();
    expect(product()).toEqual({ slug: 'nuoc-rua-chen', name: 'Nước rửa chén', thumbnail: null, basePrice: 0, salePrice: null });
    expect(mocks.replace).toHaveBeenCalledTimes(1);
    expect(mocks.replace).toHaveBeenCalledWith('/cong-dong');
  });

  it('chỉ một lần: đóng khung rồi (URL giả lập vẫn còn tham số) khung không tự mở lại và không gỡ URL lần nữa', async () => {
    mocks.search = 'hoi=nuoc-rua-chen&hoiTen=Nước';
    await mount();
    expect(composer()).not.toBeNull();
    click(byText(document.body, 'button', 'stub-dang-xong'));
    await flush(6);
    expect(composer()).toBeNull();
    expect(mocks.replace).toHaveBeenCalledTimes(1);
  });

  it('giữ nguyên các tham số khác khi gỡ', async () => {
    mocks.search = 'hoi=a&hoiTen=A&tag=t1&tagName=Rau';
    await mount();
    expect(mocks.replace).toHaveBeenCalledWith('/cong-dong?tag=t1&tagName=Rau');
  });

  it('thiếu hoiTen: lấy slug làm tên để khung vẫn gắn được món', async () => {
    mocks.search = 'hoi=nuoc-rua-chen';
    await mount();
    expect(product()).toMatchObject({ slug: 'nuoc-rua-chen', name: 'nuoc-rua-chen' });
  });

  it('chưa đăng nhập: không mở khung, không gỡ URL, vẫn là cổng đăng nhập', async () => {
    mocks.auth.status = 'idle';
    mocks.search = 'hoi=nuoc-rua-chen&hoiTen=Nước';
    const { container } = await mount();
    expect(composer()).toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Đăng nhập để xem cộng đồng');
  });

  it('chưa đăng nhập: cổng đăng nhập mang theo ?hoi và ?hoiTen (mã hoá đúng) để đăng nhập xong khung soạn mở với món đã gắn', async () => {
    mocks.auth.status = 'idle';
    mocks.search = `hoi=nuoc-rua-chen&hoiTen=${encodeURIComponent('Nước rửa chén')}`;
    const { container } = await mount();
    const login = container.querySelector<HTMLAnchorElement>('a[href^="/dang-nhap"]')!;
    const back = new URL(login.getAttribute('href')!, 'https://x.test').searchParams.get('returnTo')!;
    expect(back).toBe(`/cong-dong?hoi=nuoc-rua-chen&hoiTen=${encodeURIComponent('Nước rửa chén')}`);
    const url = new URL(back, 'https://x.test');
    expect(url.pathname).toBe('/cong-dong');
    expect(url.searchParams.get('hoi')).toBe('nuoc-rua-chen');
    expect(url.searchParams.get('hoiTen')).toBe('Nước rửa chén');
  });

  it('chưa đăng nhập, chỉ có ?hoi: returnTo giữ món (khung soạn lấy slug làm tên)', async () => {
    mocks.auth.status = 'idle';
    mocks.search = 'hoi=nuoc-rua-chen';
    const { container } = await mount();
    expect(container.querySelector('a[href="/dang-nhap?returnTo=%2Fcong-dong%3Fhoi%3Dnuoc-rua-chen"]')).not.toBeNull();
  });

  it('chưa đăng nhập, tên món quá dài: bớt tên, vẫn giữ món (đăng nhập không mất luôn nơi quay lại)', async () => {
    mocks.auth.status = 'idle';
    mocks.search = `hoi=nuoc-rua-chen&hoiTen=${encodeURIComponent('Nước rửa chén Bồ kết hữu cơ '.repeat(8))}`;
    const { container } = await mount();
    expect(container.querySelector('a[href="/dang-nhap?returnTo=%2Fcong-dong%3Fhoi%3Dnuoc-rua-chen"]')).not.toBeNull();
  });

  it('chưa đăng nhập, không có ?hoi: returnTo vẫn là /cong-dong như cũ', async () => {
    mocks.auth.status = 'idle';
    mocks.search = 'tag=t1&tagName=Rau';
    const { container } = await mount();
    expect(container.querySelector('a[href="/dang-nhap?returnTo=%2Fcong-dong"]')).not.toBeNull();
  });

  it('xem trước công khai cho khách: nút đăng nhập cũng mang theo món vừa hỏi', async () => {
    mocks.auth.status = 'idle';
    config = { communityPublicPreview: true };
    mocks.search = `hoi=nuoc-rua-chen&hoiTen=${encodeURIComponent('Nước rửa chén')}`;
    const { container } = await mount({ initialPreview: [PREVIEW('p1')] });
    const href = container.querySelector<HTMLAnchorElement>('a[href^="/dang-nhap"]')!.getAttribute('href')!;
    expect(new URL(href, 'https://x.test').searchParams.get('returnTo')).toBe(`/cong-dong?hoi=nuoc-rua-chen&hoiTen=${encodeURIComponent('Nước rửa chén')}`);
  });

  it('đang khôi phục phiên: chưa mở khung, chưa gỡ URL (chưa biết là khách hay thành viên)', async () => {
    mocks.auth.status = 'idle';
    mocks.auth.initialized = false;
    mocks.search = 'hoi=nuoc-rua-chen&hoiTen=Nước';
    await mount();
    expect(composer()).toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('không có ?hoi: khung chỉ mở bằng nút Đăng và không gắn món', async () => {
    const { container } = await mount();
    expect(composer()).toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
    click(postButton(container));
    expect(composer()!.getAttribute('data-product')).toBe('');
  });
});
