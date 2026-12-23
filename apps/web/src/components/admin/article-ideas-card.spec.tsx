// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, confirmDialog, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import type { ArticleIdea, ArticleIdeaPage } from './article-ideas-api';
import { ArticleIdeasCard } from './article-ideas-card';

vi.mock('@/components/admin/product-picker', () => ({ ProductPicker: () => <div data-testid="picker" /> }));

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const article = { id: 'a1', slug: 'rua-tay', title: 'Rửa tay đúng cách', status: 'PUBLISHED' as const };
const idea = (over: Partial<ArticleIdea> = {}): ArticleIdea => ({
  id: 'i1',
  keyword: 'nước lau sàn',
  aliases: [],
  cluster: 'NHA_SACH',
  sources: ['ZERO_RESULT'],
  status: 'IDEA',
  pinned: false,
  searchCount: 7,
  searchedAt: null,
  products: [{ id: 'p1', name: 'Nước lau sàn 1L', inStock: true }],
  article: null,
  covering: null,
  legacyOverlap: [],
  score: 73,
  ...over,
});
const page = (data: ArticleIdea[], total = data.length): ArticleIdeaPage => ({
  data,
  meta: { page: 1, limit: 20, total },
  counts: { IDEA: 3, APPROVED: 1, WRITING: 0, PUBLISHED: 0, DROPPED: 0 },
  clusters: [
    { key: 'NHA_SACH', label: 'Nhà sạch lành tính' },
    { key: 'HOA_QUA', label: 'Hoa và quà' },
  ],
});

async function mount(data: ArticleIdea[], role: 'ADMIN' | 'STAFF' = 'ADMIN', extra: Parameters<typeof mockFetch>[0] = {}, total?: number) {
  const m = mockFetch({ ...extra, '/admin/article-ideas': { body: page(data, total) } });
  vi.stubGlobal('fetch', m.fn);
  const opened: string[] = [];
  mounted = render(<ArticleIdeasCard role={role} onOpenArticle={(id) => opened.push(id)} />);
  await flush(8);
  const sent = (method: string) => m.calls.filter((c) => (c.init?.method ?? 'GET') === method).map((c) => ({ url: c.url, body: c.init?.body ? JSON.parse(String(c.init.body)) : undefined }));
  return { c: mounted.container, opened, sent };
}
const button = (c: ParentNode, text: string | RegExp) => byText(c, 'button', text);

describe('Tab Ý tưởng', () => {
  it('mỗi dòng có điểm, cụm, lượt tìm, tồn kho, nguồn; chip có số đếm', async () => {
    const { c } = await mount([idea()]);
    expect(c.textContent).toContain('73 điểm · Nhà sạch lành tính · 7 lượt tìm · còn hàng · khách tìm chưa ra');
    expect(button(c, 'Ý tưởng (3)')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('Duyệt gửi đúng trạng thái', async () => {
    const { c, sent } = await mount([idea()]);
    click(button(c, 'Duyệt'));
    await flush(8);
    expect(sent('POST')).toEqual([{ url: expect.stringContaining('/admin/article-ideas/i1/status'), body: { status: 'APPROVED' } }]);
    expect(c.textContent).toContain('Đã duyệt "nước lau sàn".');
  });

  it('ý tưởng đã duyệt: Viết bài tạo nháp rồi mở bài đó', async () => {
    const { c, opened, sent } = await mount([idea({ status: 'APPROVED' })], 'STAFF', { '/i1/draft': { body: { articleId: 'moi', created: true } } });
    click(button(c, 'Viết bài'));
    await flush(8);
    expect(sent('POST')[0]?.url).toContain('/admin/article-ideas/i1/draft');
    expect(opened).toEqual(['moi']);
  });

  it('đã gắn bài thì mở bài, không tạo thêm', async () => {
    const { c, opened, sent } = await mount([idea({ status: 'WRITING', article })]);
    click(button(c, 'Mở bài'));
    expect(opened).toEqual(['a1']);
    expect(sent('POST')).toEqual([]);
  });

  it('nhân viên không thấy Duyệt, Nạp gợi ý, Sửa', async () => {
    const { c } = await mount([idea()], 'STAFF');
    expect([button(c, /^Duyệt$/), button(c, 'Nạp gợi ý'), button(c, 'Sửa')]).toEqual([null, null, null]);
    expect(button(c, 'Thêm')).not.toBeNull();
  });

  it('Nạp gợi ý báo số ý tưởng mới; lỗi máy chủ hiện ra', async () => {
    let r = await mount([idea()], 'ADMIN', { '/sync': { body: { created: 12, updated: 0, skipped: 2 } } });
    click(button(r.c, 'Nạp gợi ý'));
    await flush(8);
    expect(r.c.textContent).toContain('Đã thêm 12 ý tưởng mới.');
    mounted?.unmount();
    r = await mount([idea()], 'ADMIN', { '/sync': { status: 409, body: { message: 'Đang bận' } } });
    click(button(r.c, 'Nạp gợi ý'));
    await flush(8);
    expect(r.c.querySelector('[role="alert"]')?.textContent).toContain('Đang bận');
  });

  it('thêm tay gửi từ khoá đã cắt khoảng trắng', async () => {
    const { c, sent } = await mount([]);
    typeInto(c.querySelector('input'), '  hoa khai trương ');
    click(button(c, 'Thêm'));
    await flush(8);
    expect(sent('POST')[0]?.body).toEqual({ keyword: 'hoa khai trương' });
  });

  it('dòng đã có bài: có nhãn, mở Sửa thì gắn được bài đó', async () => {
    const { c, sent } = await mount([idea({ covering: article, legacyOverlap: ['x'] })]);
    expect(c.textContent).toContain('Đã có bài');
    expect(c.textContent).not.toContain('Trùng blog cũ');
    click(button(c, 'Sửa'));
    click(button(c, 'Gắn bài này'));
    await flush(8);
    expect(sent('POST')[0]).toEqual({ url: expect.stringContaining('/i1/link'), body: { articleId: 'a1' } });
  });

  it('khung Sửa: ưu tiên, bỏ sản phẩm, đổi cụm', async () => {
    const { c, sent } = await mount([idea()]);
    click(button(c, 'Sửa'));
    click(button(c, 'Ưu tiên'));
    await flush(8);
    click(c.querySelector('[aria-label="Bỏ Nước lau sàn 1L"]'));
    await flush(8);
    const selects = c.querySelectorAll('select');
    selectValue(selects[selects.length - 1] ?? null, 'HOA_QUA');
    await flush(8);
    expect(sent('PATCH').map((x) => x.body)).toEqual([{ pinned: true }, { productIds: [] }, { cluster: 'HOA_QUA' }]);
  });

  it('trang cuối vừa hết dòng thì lùi về trang còn dữ liệu', async () => {
    let total = 21;
    const m = mockFetch({
      '/i1/status': () => {
        total = 20;
        return { body: { id: 'i1' } };
      },
      'page=2': () => ({ body: { ...page(total > 20 ? [idea()] : [], total), meta: { page: 2, limit: 20, total } } }),
      '/admin/article-ideas': () => ({ body: page([idea({ id: 'i2', keyword: 'giặt gấu bông' })], total) }),
    });
    vi.stubGlobal('fetch', m.fn);
    mounted = render(<ArticleIdeasCard role="ADMIN" onOpenArticle={() => undefined} />);
    await flush(8);
    click(button(mounted.container, /^Sau$/));
    await flush(8);
    click(button(mounted.container, 'Duyệt'));
    await flush(20);
    expect(mounted.container.textContent).toContain('giặt gấu bông');
    expect(mounted.container.textContent).not.toContain('Chưa có ý tưởng nào');
  });

  it('Gỡ bài gửi đúng bài đang gỡ, không dùng chung lệnh với Duyệt', async () => {
    const { c, sent } = await mount([idea({ status: 'WRITING', article })]);
    click(button(c, 'Sửa'));
    click(button(c, 'Gỡ bài'));
    await flush(8);
    expect(sent('POST')).toEqual([{ url: expect.stringContaining('/i1/unlink'), body: { articleId: 'a1' } }]);
  });

  it('xoá hẳn chỉ có ở ý tưởng đã bỏ và phải xác nhận', async () => {
    let r = await mount([idea()]);
    click(button(r.c, 'Sửa'));
    expect(button(r.c, 'Xoá hẳn')).toBeNull();
    mounted?.unmount();
    r = await mount([idea({ status: 'DROPPED' })]);
    click(button(r.c, 'Sửa'));
    click(button(r.c, 'Xoá hẳn'));
    await flush(4);
    expect(r.sent('DELETE')).toEqual([]);
    click(confirmDialog()?.querySelector('[data-confirm="accept"]') ?? null);
    await flush(8);
    expect(r.sent('DELETE')).toEqual([{ url: expect.stringContaining('/admin/article-ideas/i1'), body: undefined }]);
  });

  it('đổi trang và lọc cụm gọi đúng tham số', async () => {
    const { c, sent } = await mount([idea()], 'ADMIN', {}, 45);
    click(button(c, /^Sau$/));
    await flush(8);
    expect(sent('GET').at(-1)?.url).toContain('page=2');
    selectValue(c.querySelector('select'), 'HOA_QUA');
    await flush(8);
    expect(sent('GET').at(-1)?.url).toMatch(/page=1.*cluster=HOA_QUA/);
  });
});
