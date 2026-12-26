// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import GuideAdminPage from './page';

const auth = vi.hoisted(() => ({ value: { user: { role: 'ADMIN' } as { role: string } | null, status: 'authenticated', initialized: true } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => auth.value }));
vi.mock('@/components/admin/articles-card', () => ({
  ArticlesCard: ({ role, board, openId, initialReviewOnly, onDirtyChange }: { role: string; board?: string; openId?: string | null; initialReviewOnly?: boolean; onDirtyChange?: (dirty: boolean) => void }) => (
    <div data-testid="articles-card" data-role={role} data-board={board} data-open={openId ?? ''} data-review={String(initialReviewOnly ?? false)}>
      <button type="button" onClick={() => onDirtyChange?.(true)}>
        gõ dở
      </button>
      <div data-inert-links="">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- cần thẻ a trần để thử trình bắt link của trang, không cần router */}
        <a href="/cam-nang/chu-de/me-va-be">link trong bản xem trước</a>
      </div>
    </div>
  ),
}));
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', async (orig) => ({ ...(await orig<typeof import('next/navigation')>()), useRouter: () => ({ push }) }));
vi.mock('@/components/admin/article-health-card', () => ({ ArticleHealthCard: ({ onEdit }: { onEdit: (id: string) => void }) => <button onClick={() => onEdit('bai-7')}>Mở bai-7</button> }));
vi.mock('@/components/admin/article-ideas-card', () => ({
  ArticleIdeasCard: ({ role, onOpenArticle }: { role: string; onOpenArticle: (id: string) => void }) => (
    <button data-testid="ideas-card" data-role={role} onClick={() => onOpenArticle('bai-moi')} />
  ),
}));

const placesOn = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/use-public-config', async (orig) => ({ ...(await orig<typeof import('@/lib/use-public-config')>()), useArticlePlacesEnabled: () => placesOn.value }));
vi.mock('@/components/admin/search-stats-card', () => ({ SearchStatsCard: () => <div data-testid="search-card" /> }));
vi.mock('@/components/admin/article-comments-card', () => ({ ArticleCommentsCard: () => <div data-testid="comments-card" /> }));

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  auth.value = { user: { role: 'ADMIN' }, status: 'authenticated', initialized: true };
});

async function mount(access: string[] | 'fail' = []) {
  const m = mockFetch({ '/admin/ops/access': access === 'fail' ? { status: 500, body: { message: 'boom' } } : { body: { role: 'STAFF', staffPermissions: access } } });
  vi.stubGlobal('fetch', m.fn);
  mounted = render(<GuideAdminPage />);
  await flush(8);
  return { c: mounted.container, calls: m.calls };
}

describe('/admin/cam-nang: bài đang soạn dở', () => {
  it('bấm tab khác thì hỏi trước; Tiếp tục sửa giữ form, Bỏ thay đổi mới chuyển tab', async () => {
    const { c } = await mount();
    click(byText(c, 'button', 'gõ dở'));
    click(byText(c, 'button', 'Bình luận'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(c.querySelector('[data-testid="articles-card"]')).not.toBeNull();
    click(byText(c, 'button', 'Bình luận'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(c.querySelector('[data-testid="comments-card"]')).not.toBeNull();
  });

  it('bấm "Trang quản trị" cũng hỏi trước, đồng ý bỏ mới rời trang', async () => {
    const { c } = await mount();
    click(byText(c, 'button', 'gõ dở'));
    click(c.querySelector('a[href="/admin"]'));
    await flush();
    expect(push).not.toHaveBeenCalled();
    answerConfirm(true);
    await flush();
    expect(push).toHaveBeenCalledWith('/admin');
  });

  it('link trong bản xem trước không rời trang nên không hỏi bỏ thay đổi', async () => {
    push.mockClear();
    const { c } = await mount();
    click(byText(c, 'button', 'gõ dở'));
    click(c.querySelector('[data-inert-links] a'));
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it('link ngoài trang này như "Về cửa hàng" ở thanh đầu cũng hỏi; link mở tab mới và khi chưa gõ gì thì không', async () => {
    push.mockClear();
    const { c } = await mount();
    const link = (href: string, target = '') => {
      const a = document.createElement('a');
      a.setAttribute('href', href);
      if (target) a.target = target;
      a.addEventListener('click', (e) => e.preventDefault());
      document.body.appendChild(a);
      return a;
    };
    const shop = link('/');
    const newTab = link('/cam-nang/bai-a', '_blank');
    click(shop);
    await flush();
    expect(confirmDialog()).toBeNull();
    click(byText(c, 'button', 'gõ dở'));
    click(newTab);
    await flush();
    expect(confirmDialog()).toBeNull();
    click(shop);
    await flush();
    expect(confirmDialog()).not.toBeNull();
    answerConfirm(true);
    await flush();
    expect(push).toHaveBeenCalledWith('/');
  });
});

const openHelp = async (c: HTMLElement) => {
  click(c.querySelector('button[aria-label="Hướng dẫn"]'));
  await flush();
  return document.querySelector('[role="dialog"]')!.textContent ?? '';
};
const tabs = (c: HTMLElement) => Array.from(c.querySelectorAll('[role="group"][aria-label="Chọn mục"] button')).map((b) => b.textContent);
const board = (c: HTMLElement) => c.querySelector('[data-testid="articles-card"]')?.getAttribute('data-board');

describe('/admin/cam-nang: một hàng tab', () => {
  afterEach(() => {
    placesOn.value = false;
  });

  it('chủ thấy đủ mục trong một hàng, gồm Lịch đăng và Chủ đề; bấm thì đổi bảng', async () => {
    const { c } = await mount();
    expect(tabs(c)).toEqual(['Bài viết', 'Lịch đăng', 'Chủ đề', 'Ý tưởng', 'Bình luận', 'Video', 'Hiệu quả', 'Sức khoẻ', 'Google']);
    expect(board(c)).toBe('articles');
    click(byText(c, 'button', 'Lịch đăng'));
    expect(board(c)).toBe('schedule');
    click(byText(c, 'button', 'Chủ đề'));
    expect(board(c)).toBe('topics');
  });

  it('nhân viên MARKETING giữ đúng các bảng trước đây; Địa điểm chỉ hiện khi cờ địa điểm bật', async () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    placesOn.value = true;
    const { c } = await mount(['MARKETING']);
    expect(tabs(c)).toEqual(['Bài viết', 'Lịch đăng', 'Chủ đề', 'Ý tưởng', 'Bình luận', 'Địa điểm']);
    click(byText(c, 'button', 'Địa điểm'));
    expect(board(c)).toBe('places');
  });

  it('mở thẳng từ link bình luận: tab Bình luận được cuộn vào khung sau khi biết quyền', async () => {
    const seen: (string | null)[] = [];
    const proto = Element.prototype as { scrollIntoView?: () => void };
    const old = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) {
      seen.push(this.textContent);
    };
    window.history.replaceState(null, '', '/admin/cam-nang?xem=binh-luan-cho-duyet');
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    try {
      await mount(['MARKETING']);
      expect(seen.at(-1)).toBe('Bình luận');
    } finally {
      proto.scrollIntoView = old;
      window.history.replaceState(null, '', '/');
    }
  });

  it('đang gõ dở mà bấm Lịch đăng cũng hỏi trước', async () => {
    const { c } = await mount();
    click(byText(c, 'button', 'gõ dở'));
    click(byText(c, 'button', 'Lịch đăng'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(board(c)).toBe('articles');
  });
});

describe('/admin/cam-nang: mở từ thẻ ở Hôm nay', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('?xem=bai-cho-duyet mở danh sách bài đã lọc chờ duyệt; đổi tab rồi quay lại thì hiện đủ bài', async () => {
    window.history.replaceState(null, '', '/admin/cam-nang?xem=bai-cho-duyet');
    const { c } = await mount();
    expect(c.querySelector('[data-testid="articles-card"]')?.getAttribute('data-review')).toBe('true');
    click(byText(c, 'button', 'Bình luận'));
    click(byText(c, 'button', 'Bài viết'));
    await flush();
    expect(c.querySelector('[data-testid="articles-card"]')?.getAttribute('data-review')).toBe('false');
    expect(window.location.search).toBe('');
  });

  it('?xem=binh-luan-cho-duyet mở tab Bình luận', async () => {
    window.history.replaceState(null, '', '/admin/cam-nang?xem=binh-luan-cho-duyet');
    const { c } = await mount();
    expect(c.querySelector('[data-testid="comments-card"]')).not.toBeNull();
  });

  it('giá trị lạ thì mở như thường', async () => {
    window.history.replaceState(null, '', '/admin/cam-nang?xem=la');
    const { c } = await mount();
    expect(c.querySelector('[data-testid="articles-card"]')?.getAttribute('data-review')).toBe('false');
  });
});

describe('/admin/cam-nang: ai vào được', () => {
  it('quản trị viên vào ngay, không hỏi quyền nhân viên, form nhận vai ADMIN', async () => {
    const { c, calls } = await mount();
    expect(c.querySelector('[data-testid="articles-card"]')?.getAttribute('data-role')).toBe('ADMIN');
    expect(calls.some((x) => x.url.includes('/admin/ops/access'))).toBe(false);
    expect(c.textContent).not.toContain('tối đa 10 phút');
    expect(await openHelp(c)).toContain('hiện trên web sau tối đa 10 phút');
  });

  it('nhân viên nhóm MARKETING vào được với vai STAFF và được dặn "Gửi duyệt"', async () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    const { c } = await mount(['MARKETING']);
    expect(c.querySelector('[data-testid="articles-card"]')?.getAttribute('data-role')).toBe('STAFF');
    const help = await openHelp(c);
    expect(help).toContain('Gửi duyệt');
    expect(help).not.toContain('Search Console');
  });

  it('nhân viên nhóm khác bị từ chối bằng một câu rõ ràng', async () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    const { c } = await mount(['CSKH', 'KHO', 'KE_TOAN']);
    expect(c.querySelector('[data-testid="articles-card"]')).toBeNull();
    expect(c.textContent).toContain('Chỉ quản trị viên và nhân viên nhóm Marketing');
  });

  it('không tải được quyền của nhân viên thì báo lỗi kèm nút thử lại, không mở form', async () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    const { c } = await mount('fail');
    expect(c.querySelector('[data-testid="articles-card"]')).toBeNull();
    expect(c.textContent).toContain('Không tải được quyền của bạn.');
  });

  it('khách chưa đăng nhập thấy lối đăng nhập; khách thường không mở được', async () => {
    auth.value = { user: null, status: 'unauthenticated', initialized: true };
    let r = await mount();
    expect(r.c.textContent).toContain('Cần đăng nhập tài khoản quản trị.');
    mounted?.unmount();
    auth.value = { user: { role: 'USER' }, status: 'authenticated', initialized: true };
    r = await mount();
    expect(r.c.querySelector('[data-testid="articles-card"]')).toBeNull();
    expect(r.c.textContent).toContain('Chỉ quản trị viên');
  });
});

describe('/admin/cam-nang: tab Ý tưởng', () => {
  it('nhân viên MARKETING mở được; bấm viết thì sang form của bài, bấm lại tab Bài viết thì về danh sách', async () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    const { c } = await mount(['MARKETING']);
    click(byText(c, 'button', 'Ý tưởng'));
    const card = c.querySelector('[data-testid="ideas-card"]');
    expect(card?.getAttribute('data-role')).toBe('STAFF');
    click(card);
    expect(c.querySelector('[data-testid="articles-card"]')?.getAttribute('data-open')).toBe('bai-moi');
    click(byText(c, 'button', 'Bình luận'));
    click(byText(c, 'button', 'Bài viết'));
    expect(c.querySelector('[data-testid="articles-card"]')?.getAttribute('data-open')).toBe('');
  });
});

describe('/admin/cam-nang: tab Bình luận', () => {
  it('quản trị viên có tab "Bình luận"; bấm thì thấy thẻ duyệt bình luận, không còn thẻ bài', async () => {
    const { c } = await mount();
    expect(c.querySelector('[data-testid="comments-card"]')).toBeNull();
    click(byText(c, 'button', 'Bình luận'));
    await flush();
    expect(c.querySelector('[data-testid="comments-card"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="articles-card"]')).toBeNull();
  });

  it('nhân viên Marketing duyệt được bình luận (API cho MARKETING) nhưng không thấy tab Video và Hiệu quả', async () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    const { c } = await mount(['MARKETING']);
    expect(byText(c, 'button', 'Video')).toBeNull();
    expect(byText(c, 'button', 'Hiệu quả')).toBeNull();
    click(byText(c, 'button', 'Bình luận'));
    await flush();
    expect(c.querySelector('[data-testid="comments-card"]')).not.toBeNull();
  });

  it('hướng dẫn nhắc cả mục Bình luận (chủ biết chỗ duyệt bình luận)', async () => {
    const { c } = await mount();
    expect(await openHelp(c)).toContain('Bình luận: duyệt, ẩn, xoá, ghim bình luận của khách');
  });
});

describe('/admin/cam-nang: tab Sức khoẻ', () => {
  it('bấm sửa một bài thì sang màn soạn đúng bài đó; tự bấm lại tab Bài viết thì về danh sách', async () => {
    const { c } = await mount();
    const card = () => c.querySelector('[data-testid="articles-card"]');
    click(byText(c, 'button', 'Sức khoẻ'));
    await flush();
    expect(card()).toBeNull();
    click(byText(c, 'button', 'Mở bai-7'));
    await flush();
    expect(card()?.getAttribute('data-open')).toBe('bai-7');
    click(byText(c, 'button', 'Sức khoẻ'));
    await flush();
    click(byText(c, 'button', 'Bài viết'));
    await flush();
    expect(card()?.getAttribute('data-open')).toBe('');
  });

  it('nhân viên Marketing không thấy tab Sức khoẻ và tab Google, như tab Hiệu quả', async () => {
    auth.value = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    const { c } = await mount(['MARKETING']);
    expect(byText(c, 'button', 'Sức khoẻ')).toBeNull();
    expect(byText(c, 'button', 'Google')).toBeNull();
  });

  it('quản trị viên mở được tab Google', async () => {
    const { c } = await mount();
    click(byText(c, 'button', 'Google'));
    await flush();
    expect(c.querySelector('[data-testid="search-card"]')).not.toBeNull();
  });
});
