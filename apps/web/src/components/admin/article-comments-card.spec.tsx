// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, byText, click, confirmDialog, flush, render, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ list: vi.fn(), act: vi.fn() }));
vi.mock('./article-comments-admin-api', async (orig) => ({ ...(await orig<typeof import('./article-comments-admin-api')>()), listAdminComments: m.list, actOnComment: m.act }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { ArticleCommentsCard } from './article-comments-card';

const item = (over: Record<string, unknown> = {}) => ({
  id: 'c1', articleId: 'a1', articleSlug: 'meo-giat-do', articleTitle: 'Mẹo giặt đồ', parentId: null, userId: 'u1', author: 'Lan T.', body: 'Bình luận <b>thử</b>',
  status: 'PENDING', isPinned: false, likeCount: 0, reportCount: 0, heldReason: 'banned', createdAt: '2026-12-05T03:00:00.000Z', ...over,
});
let r: Rendered;
beforeEach(() => {
  m.list.mockReset().mockResolvedValue({ page: 1, items: [item()] });
  m.act.mockReset().mockResolvedValue({ id: 'c1', status: 'PUBLISHED', isPinned: false });
});
afterEach(() => r?.unmount());
async function mount() {
  r = render(<ArticleCommentsCard />);
  await flush();
}

describe('ArticleCommentsCard (tab Bình luận ở /admin/cam-nang)', () => {
  it('mặc định là hàng "Chờ duyệt"; chữ bình luận hiện thuần (thẻ HTML không thành phần tử), kèm bài, tên rút gọn, lý do giữ', async () => {
    await mount();
    expect(m.list).toHaveBeenCalledWith({ status: 'PENDING', page: 1 });
    expect(r.container.querySelector('b')).toBeNull();
    expect(r.container.textContent).toContain('<b>thử</b>');
    expect(r.container.textContent).toContain('Mẹo giặt đồ');
    expect(r.container.textContent).toContain('Lan T.');
    expect(r.container.textContent).toMatch(/từ cấm/i);
    expect(r.container.querySelector('a[href="/cam-nang/meo-giat-do"]')).not.toBeNull();
  });

  it('đổi bộ lọc: Bị báo gọi status=REPORTED, về trang 1', async () => {
    await mount();
    click(byText(r.container, 'button', 'Bị báo'));
    await flush();
    expect(m.list).toHaveBeenLastCalledWith({ status: 'REPORTED', page: 1 });
    expect(byText(r.container, 'button', 'Bị báo')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('chờ duyệt: nút Hiện gọi show, rồi tải lại danh sách', async () => {
    await mount();
    const before = m.list.mock.calls.length;
    click(byText(r.container, 'button', 'Hiện'));
    await flush();
    expect(m.act).toHaveBeenCalledWith('c1', 'show');
    expect(m.list.mock.calls.length).toBeGreaterThan(before);
  });

  it('bị báo (đang hiện): "Bỏ qua báo cáo" gọi show; "Ẩn" gọi hide', async () => {
    m.list.mockResolvedValue({ page: 1, items: [item({ status: 'PUBLISHED', heldReason: 'reports', reportCount: 3 })] });
    await mount();
    click(byText(r.container, 'button', 'Chọn mục: Bị báo') ?? byText(r.container, 'button', 'Bị báo'));
    await flush();
    expect(r.container.textContent).toMatch(/3 người báo|báo 3/i);
    click(byText(r.container, 'button', 'Bỏ qua báo cáo'));
    await flush();
    expect(m.act).toHaveBeenCalledWith('c1', 'show');
    click(byText(r.container, 'button', 'Ẩn'));
    await flush();
    expect(m.act).toHaveBeenLastCalledWith('c1', 'hide');
  });

  it('xoá phải xác nhận; huỷ thì không gọi, đồng ý thì gọi remove', async () => {
    await mount();
    click(byText(r.container, 'button', 'Xoá'));
    await flush();
    expect(confirmDialog()).not.toBeNull();
    answerConfirm(false);
    await flush();
    expect(m.act).not.toHaveBeenCalled();
    click(byText(r.container, 'button', 'Xoá'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(m.act).toHaveBeenCalledWith('c1', 'remove');
  });

  it('ghim chỉ có ở bình luận gốc đang hiện; trả lời không có nút Ghim; đã ghim thì "Bỏ ghim"', async () => {
    m.list.mockResolvedValue({ page: 1, items: [item({ id: 'a', status: 'PUBLISHED' }), item({ id: 'b', status: 'PUBLISHED', parentId: 'a' }), item({ id: 'c', status: 'PUBLISHED', isPinned: true })] });
    await mount();
    click(byText(r.container, 'button', 'Đang hiện'));
    await flush();
    expect([...r.container.querySelectorAll('button')].filter((b) => b.textContent === 'Ghim')).toHaveLength(1);
    expect(byText(r.container, 'button', 'Bỏ ghim')).not.toBeNull();
    click(byText(r.container, 'button', 'Bỏ ghim'));
    await flush();
    expect(m.act).toHaveBeenCalledWith('c', 'unpin');
  });

  it('lỗi từ máy chủ khi thao tác (vd ghim quá 3) hiện lời báo và giữ danh sách', async () => {
    const { ApiError } = await import('@/lib/client-api');
    m.list.mockResolvedValue({ page: 1, items: [item({ status: 'PUBLISHED', heldReason: null })] });
    m.act.mockRejectedValue(new ApiError('Mỗi bài ghim tối đa 3 bình luận.', 409));
    await mount();
    click(byText(r.container, 'button', 'Đang hiện'));
    await flush();
    click(byText(r.container, 'button', 'Ghim'));
    await flush();
    expect(r.container.textContent).toContain('Mỗi bài ghim tối đa 3 bình luận.');
    expect(r.container.textContent).toContain('Lan T.');
  });

  it('hàng rỗng: lời "không có bình luận nào"; đủ 50 dòng thì có "Trang sau"', async () => {
    m.list.mockResolvedValue({ page: 1, items: [] });
    await mount();
    expect(r.container.textContent).toMatch(/không có bình luận/i);
    r.unmount();
    m.list.mockResolvedValue({ page: 1, items: Array.from({ length: 50 }, (_, i) => item({ id: `c${i}` })) });
    await mount();
    click(byText(r.container, 'button', 'Trang sau'));
    await flush();
    expect(m.list).toHaveBeenLastCalledWith({ status: 'PENDING', page: 2 });
  });

  it('lỗi tải danh sách: báo lỗi và có nút thử lại', async () => {
    m.list.mockRejectedValue(new Error('boom'));
    await mount();
    expect(byText(r.container, 'button', 'Thử lại')).not.toBeNull();
  });
});
