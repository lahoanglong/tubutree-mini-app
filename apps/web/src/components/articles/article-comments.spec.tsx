// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { COMMENTS_COPY as C } from '@/lib/article-comments-copy';
import { ArticleComments } from './article-comments';

const m = vi.hoisted(() => ({
  fetchComments: vi.fn(),
  fetchMyLikes: vi.fn(),
  postComment: vi.fn(),
  setCommentLike: vi.fn(),
  reportComment: vi.fn(),
  deleteComment: vi.fn(),
  phase: { value: 'authenticated' as string },
  on: { value: true },
}));

vi.mock('@/lib/article-comments', async (orig) => ({
  ...(await orig<typeof import('@/lib/article-comments')>()),
  fetchComments: m.fetchComments,
  fetchMyLikes: m.fetchMyLikes,
  postComment: m.postComment,
  setCommentLike: m.setCommentLike,
  reportComment: m.reportComment,
  deleteComment: m.deleteComment,
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => m.phase.value }));
vi.mock('@/lib/core-http', () => ({ coreHttp: {} }));
vi.mock('@/lib/use-public-config', async (orig) => ({ ...(await orig<typeof import('@/lib/use-public-config')>()), useArticleCommentsEnabled: () => m.on.value }));

const comment = (over: Record<string, unknown> = {}) => ({ id: 'c1', author: 'Nguyễn T.', body: 'Bài hay quá', createdAt: '2026-12-05T03:00:00.000Z', likeCount: 2, isPinned: false, badges: [], replies: [], ...over });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ total: items.length, topTotal: items.length, page: 1, limit: 20, items, ...extra });

let r: Rendered;
beforeEach(() => {
  m.phase.value = 'authenticated';
  m.on.value = true;
  m.fetchComments.mockReset().mockResolvedValue(page([comment()]));
  m.fetchMyLikes.mockReset().mockResolvedValue({ liked: [], own: [] });
  m.postComment.mockReset().mockResolvedValue({ id: 'n1', status: 'PUBLISHED' });
  m.setCommentLike.mockReset().mockResolvedValue({ liked: true, count: 3, kind: 'like' });
  m.reportComment.mockReset().mockResolvedValue({ ok: true });
  m.deleteComment.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => r?.unmount());

async function mount() {
  r = render(<ArticleComments slug="meo-giat-do" />);
  await flush();
}
const textarea = () => r.container.querySelector('textarea[data-comment-composer="root"]') as HTMLTextAreaElement | null;

describe('ArticleComments', () => {
  it('L12-20: cấu hình công khai chưa bật cờ bình luận: KHÔNG gọi API (không sinh request 404) và không vẽ gì', async () => {
    m.on.value = false;
    await mount();
    expect(m.fetchComments).not.toHaveBeenCalled();
    expect(m.fetchMyLikes).not.toHaveBeenCalled();
    expect(r.container.innerHTML).toBe('');
  });

  it('cờ tắt (API 404 → null): không vẽ gì cả', async () => {
    m.fetchComments.mockResolvedValue(null);
    await mount();
    expect(r.container.innerHTML).toBe('');
  });

  it('hiện bình luận bằng chữ thuần: thẻ HTML trong thân KHÔNG thành phần tử', async () => {
    m.fetchComments.mockResolvedValue(page([comment({ body: 'Xem <b>đậm</b> <img src=x onerror=alert(1)>' })]));
    await mount();
    expect(r.container.querySelector('b, img')).toBeNull();
    expect(r.container.textContent).toContain('<b>đậm</b>');
  });

  it('tiêu đề kèm số bình luận, tên rút gọn, nhãn ghim, trả lời lồng một cấp', async () => {
    m.fetchComments.mockResolvedValue(
      page([comment({ isPinned: true, replies: [comment({ id: 'r1', author: 'Trần B.', body: 'Cảm ơn bạn' })] })], { total: 2 }),
    );
    await mount();
    expect(r.container.querySelector('h2')!.textContent).toContain('Bình luận');
    expect(r.container.querySelector('h2')!.textContent).toContain('2');
    expect(r.container.textContent).toContain('Nguyễn T.');
    expect(r.container.textContent).toContain(C.pinned);
    const reply = r.container.querySelector('[data-testid="comment-reply"]');
    expect(reply!.textContent).toContain('Cảm ơn bạn');
    expect(reply!.textContent).toContain(C.reply);
  });

  it('khách chưa đăng nhập: có link đăng nhập quay lại đúng trang, không có ô viết, không có nút thích ghi', async () => {
    m.phase.value = 'guest';
    await mount();
    const a = byText(r.container, 'a', C.loginLink) as HTMLAnchorElement;
    expect(decodeURIComponent(a.getAttribute('href')!)).toMatch(/^\/dang-nhap\?returnTo=\//);
    expect(textarea()).toBeNull();
    expect(m.fetchMyLikes).not.toHaveBeenCalled();
    expect(byText(r.container, 'button', C.reply)).toBeNull();
    expect(byText(r.container, 'button', C.report)).toBeNull();
  });

  it('đang kiểm tra phiên: không hiện ô viết lẫn lời mời đăng nhập', async () => {
    m.phase.value = 'loading';
    await mount();
    expect(textarea()).toBeNull();
    expect(byText(r.container, 'a', C.loginLink)).toBeNull();
  });

  it('gửi: nút khoá khi dưới 2 ký tự, gửi chữ đã cắt khoảng trắng, hiện lời "đã đăng" và làm mới danh sách', async () => {
    await mount();
    const send = () => byText(r.container, 'button', C.submit) as HTMLButtonElement;
    typeInto(textarea(), ' a ');
    await flush();
    expect(send().disabled).toBe(true);
    typeInto(textarea(), '  Cảm ơn bài viết  ');
    await flush();
    expect(send().disabled).toBe(false);
    const before = m.fetchComments.mock.calls.length;
    click(send());
    await flush();
    expect(m.postComment).toHaveBeenCalledTimes(1);
    expect(m.postComment.mock.calls[0]![2]).toEqual({ body: 'Cảm ơn bài viết' });
    expect(r.container.textContent).toContain(C.posted);
    expect(m.fetchComments.mock.calls.length).toBeGreaterThan(before);
    expect(textarea()!.value).toBe('');
  });

  it('chờ duyệt (PENDING): hiện lời chờ duyệt, không hiện lời "đã đăng"', async () => {
    m.postComment.mockResolvedValue({ id: 'n1', status: 'PENDING' });
    await mount();
    typeInto(textarea(), 'Bình luận có link');
    await flush();
    click(byText(r.container, 'button', C.submit));
    await flush();
    expect(r.container.textContent).toContain(C.pending);
    expect(r.container.textContent).not.toContain(C.posted);
  });

  it('lỗi từ máy chủ: giữ chữ đã gõ và hiện lời báo', async () => {
    const { ApiError } = await import('@/lib/client-api');
    m.postComment.mockRejectedValue(new ApiError('Bạn bình luận nhanh quá, đợi một chút nhé.', 429, 'X'));
    await mount();
    typeInto(textarea(), 'Nội dung giữ lại');
    await flush();
    click(byText(r.container, 'button', C.submit));
    await flush();
    expect(r.container.querySelector('[role="alert"]')!.textContent).toContain('nhanh quá');
    expect(textarea()!.value).toBe('Nội dung giữ lại');
  });

  it('trả lời: mở ô dưới đúng bình luận và gửi kèm parentId', async () => {
    await mount();
    click(byText(r.container, 'button', C.reply));
    await flush();
    const box = r.container.querySelector('textarea[data-comment-composer="c1"]') as HTMLTextAreaElement;
    typeInto(box, 'Mình cũng thấy vậy');
    await flush();
    click(byText(r.container, 'button', C.replySubmit));
    await flush();
    expect(m.postComment.mock.calls[0]![2]).toEqual({ body: 'Mình cũng thấy vậy', parentId: 'c1' });
  });

  it('thích: gọi PUT, bấm lại thì bỏ; số hiện theo loại cảm xúc', async () => {
    m.fetchComments.mockResolvedValue(page([comment({ reactions: { like: 2 } })]));
    await mount();
    const btn = () => r.container.querySelector('button[data-like="c1"]') as HTMLElement;
    click(btn());
    await flush();
    expect(m.setCommentLike).toHaveBeenCalledWith(expect.anything(), 'c1', true, undefined);
    expect(btn().getAttribute('aria-pressed')).toBe('true');
    expect(btn().textContent).toContain('3');
    m.setCommentLike.mockResolvedValue({ liked: false, count: 2, kind: null });
    click(btn());
    await flush();
    expect(m.setCommentLike).toHaveBeenLastCalledWith(expect.anything(), 'c1', false, undefined);
    expect(btn().textContent).toContain('2');
  });

  it('chọn cảm xúc khác: gửi kind, đổi loại không cộng thêm vào loại cũ', async () => {
    m.fetchComments.mockResolvedValue(page([comment({ reactions: { like: 2 } })]));
    m.fetchMyLikes.mockResolvedValue({ liked: ['c1'], reactions: { c1: 'like' } });
    await mount();
    m.setCommentLike.mockResolvedValue({ liked: true, count: 2, kind: 'love' });
    click(r.container.querySelector('button[data-react="c1:love"]'));
    await flush();
    expect(m.setCommentLike).toHaveBeenCalledWith(expect.anything(), 'c1', true, 'love');
    expect(r.container.querySelector('button[data-react="c1:love"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(r.container.querySelector('button[data-react="c1:love"]')!.textContent).toContain('1');
    const like = r.container.querySelector('button[data-like="c1"]')!;
    expect(like.getAttribute('aria-pressed')).toBe('false');
    expect(like.textContent).toContain('1');
  });

  it('khách chưa đăng nhập: nút cảm xúc khoá', async () => {
    m.phase.value = 'guest';
    await mount();
    expect((r.container.querySelector('button[data-like="c1"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('thích lỗi: lời báo nằm ngay trong bình luận bị lỗi, không ở đầu khối (danh sách dài thì đầu khối ngoài tầm nhìn)', async () => {
    const { ApiError } = await import('@/lib/client-api');
    m.fetchComments.mockResolvedValue(page([comment(), comment({ id: 'c2', body: 'Bình luận hai' })]));
    m.setCommentLike.mockRejectedValue(new ApiError('Bạn thao tác nhanh quá, đợi một chút nhé.', 429, 'X'));
    await mount();
    click(r.container.querySelector('button[data-like="c2"]'));
    await flush();
    const rows = r.container.querySelectorAll('[data-testid="comment"]');
    expect(rows[1]!.querySelector('[role="alert"]')!.textContent).toContain('nhanh quá');
    expect(rows[0]!.querySelector('[role="alert"]')).toBeNull();
    expect(r.container.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  it('thích lỗi rồi thích bình luận khác thành công: lời báo cũ biến mất', async () => {
    const { ApiError } = await import('@/lib/client-api');
    m.fetchComments.mockResolvedValue(page([comment(), comment({ id: 'c2' })]));
    m.setCommentLike.mockRejectedValueOnce(new ApiError('Bạn thao tác nhanh quá.', 429, 'X'));
    await mount();
    click(r.container.querySelector('button[data-like="c2"]'));
    await flush();
    expect(r.container.querySelectorAll('[role="alert"]')).toHaveLength(1);
    click(r.container.querySelector('button[data-like="c1"]'));
    await flush();
    expect(r.container.querySelectorAll('[role="alert"]')).toHaveLength(0);
  });

  it('trả lời gửi được: ô đóng và lời xác nhận hiện ngay trong bình luận được trả lời (chờ duyệt thì nói chờ duyệt)', async () => {
    m.fetchComments.mockResolvedValue(page([comment(), comment({ id: 'c2', body: 'Bình luận hai' })]));
    m.postComment.mockResolvedValue({ id: 'n1', status: 'PENDING' });
    await mount();
    click(byText(r.container.querySelectorAll('[data-testid="comment"]')[1] as HTMLElement, 'button', C.reply));
    await flush();
    typeInto(r.container.querySelector('textarea[data-comment-composer="c2"]'), 'Mình đồng ý');
    await flush();
    click(byText(r.container, 'button', C.replySubmit));
    await flush();
    expect(r.container.querySelector('textarea[data-comment-composer="c2"]')).toBeNull();
    const rows = r.container.querySelectorAll('[data-testid="comment"]');
    expect(rows[1]!.querySelector('[role="status"]')!.textContent).toContain(C.pending);
    expect(rows[0]!.querySelector('[role="status"]')).toBeNull();
    expect(r.container.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  it('máy chủ chưa trả reactions (lệch nhịp deploy): số 👍 lấy từ likeCount, không hiện 0', async () => {
    m.fetchComments.mockResolvedValue(page([comment({ likeCount: 5, reactions: undefined })]));
    await mount();
    expect(r.container.querySelector('button[data-like="c1"]')!.textContent).toContain('5');
  });

  it('bình luận đã thích từ trước hiện đã bấm', async () => {
    m.fetchMyLikes.mockResolvedValue({ liked: ['c1'] });
    await mount();
    expect((r.container.querySelector('button[data-like="c1"]') as HTMLElement).getAttribute('aria-pressed')).toBe('true');
  });

  it('trả lời một trả lời: nối vào bình luận gốc, kèm @tên', async () => {
    m.fetchComments.mockResolvedValue(page([comment({ replies: [comment({ id: 'r1', author: 'Lan P.', body: 'Mình cũng vậy' })] })]));
    await mount();
    const replyBtns = Array.from(r.container.querySelectorAll('button')).filter((b) => b.textContent === C.reply);
    expect(replyBtns).toHaveLength(2);
    click(replyBtns[1]!);
    await flush();
    const box = r.container.querySelector('textarea[data-comment-composer="c1"]') as HTMLTextAreaElement;
    expect(box.value).toBe('@Lan P. ');
    typeInto(box, '@Lan P. Cảm ơn bạn');
    await flush();
    click(byText(r.container, 'button', C.replySubmit));
    await flush();
    expect(m.postComment.mock.calls[0]![2]).toEqual({ body: '@Lan P. Cảm ơn bạn', parentId: 'c1' });
  });

  it('nhiều trả lời: hiện 2 đầu, "Xem thêm" mở hết, "Ẩn bớt" gập lại', async () => {
    const replies = [1, 2, 3, 4].map((i) => comment({ id: `r${i}`, body: `Trả lời ${i}` }));
    m.fetchComments.mockResolvedValue(page([comment({ replies })]));
    await mount();
    expect(r.container.querySelectorAll('[data-testid="comment-reply"]')).toHaveLength(2);
    click(byText(r.container, 'button', C.moreReplies(2)));
    await flush();
    expect(r.container.querySelectorAll('[data-testid="comment-reply"]')).toHaveLength(4);
    click(byText(r.container, 'button', C.hideReplies));
    await flush();
    expect(r.container.querySelectorAll('[data-testid="comment-reply"]')).toHaveLength(2);
  });

  it('đổi sắp xếp sang Hay nhất: tải lại với sort=top', async () => {
    m.fetchComments.mockResolvedValue(page([comment(), comment({ id: 'c2' })]));
    await mount();
    click(byText(r.container, 'button', C.sortTop));
    await flush();
    expect(m.fetchComments.mock.calls.some((c) => c[2]?.sort === 'top')).toBe(true);
    expect(byText(r.container, 'button', C.sortTop)!.getAttribute('aria-pressed')).toBe('true');
  });

  it('báo vi phạm: chọn lý do rồi gửi, hiện lời cảm ơn', async () => {
    await mount();
    click(byText(r.container, 'button', C.report));
    await flush();
    const sel = r.container.querySelector('select[data-report="c1"]') as HTMLSelectElement;
    selectValue(sel, 'lua_dao');
    await flush();
    click(byText(r.container, 'button', C.reportSend));
    await flush();
    expect(m.reportComment).toHaveBeenCalledWith(expect.anything(), 'c1', 'lua_dao');
    expect(r.container.textContent).toContain(C.reportDone);
  });

  it('chưa chọn lý do thì chưa gửi được báo cáo', async () => {
    await mount();
    click(byText(r.container, 'button', C.report));
    await flush();
    expect((byText(r.container, 'button', C.reportSend) as HTMLButtonElement).disabled).toBe(true);
  });

  it('còn bình luận gốc chưa tải: có "Xem thêm", bấm thì tải trang 2 và nối vào', async () => {
    m.fetchComments.mockImplementation(async (_h: unknown, _s: string, q: { page?: number }) =>
      q.page === 2 ? page([comment({ id: 'c2', body: 'Trang hai' })], { page: 2, topTotal: 2, total: 2 }) : page([comment()], { topTotal: 2, total: 2 }),
    );
    await mount();
    click(byText(r.container, 'button', C.loadMore));
    await flush();
    expect(r.container.textContent).toContain('Trang hai');
    expect(r.container.textContent).toContain('Bài hay quá');
    expect(byText(r.container, 'button', C.loadMore)).toBeNull();
  });

  it('chưa có bình luận: lời mời bình luận đầu tiên', async () => {
    m.fetchComments.mockResolvedValue(page([]));
    await mount();
    expect(r.container.textContent).toContain(C.empty);
  });

  it('lỗi ở lần tải ĐẦU (cờ tắt + 5xx/mất mạng): không vẽ gì, không lộ khối bình luận, không gọi /mine', async () => {
    m.fetchComments.mockRejectedValue(new Error('boom'));
    await mount();
    expect(r.container.innerHTML).toBe('');
    expect(m.fetchMyLikes).not.toHaveBeenCalled();
  });

  it('đã tải được một lần rồi mà tải trang sau lỗi: giữ danh sách, báo lỗi và có nút Thử lại', async () => {
    m.fetchComments.mockImplementation(async (_h: unknown, _s: string, q: { page?: number }) => {
      if (q.page === 2) throw new Error('boom');
      return page([comment()], { topTotal: 2, total: 2 });
    });
    await mount();
    click(byText(r.container, 'button', C.loadMore));
    await flush();
    expect(r.container.textContent).toContain('Bài hay quá');
    expect(r.container.textContent).toContain(C.loadError);
    expect(byText(r.container, 'button', C.retry)).not.toBeNull();
  });

  it('/mine chỉ gọi sau khi danh sách đã về (cờ bật), và chỉ khi đã đăng nhập', async () => {
    await mount();
    expect(m.fetchMyLikes).toHaveBeenCalledTimes(1);
    expect(m.fetchComments.mock.invocationCallOrder[0]).toBeLessThan(m.fetchMyLikes.mock.invocationCallOrder[0]!);
  });

  it('huy hiệu: "Tubu Tree" cho đội ngũ, "Đã mua hàng" khi máy chủ gửi; không có huy hiệu thì không chip', async () => {
    m.fetchComments.mockResolvedValue(
      page([comment({ id: 'a', author: 'Lan N.', badges: ['team', 'purchased'] }), comment({ id: 'b', author: 'Hoa L.', badges: [] })]),
    );
    await mount();
    const rows = Array.from(r.container.querySelectorAll('[data-testid="comment"]'));
    expect(rows[0]!.textContent).toContain(C.badgeTeam);
    expect(rows[0]!.textContent).toContain(C.badgePurchased);
    expect(rows[1]!.textContent).not.toContain(C.badgeTeam);
    expect(rows[1]!.textContent).not.toContain(C.badgePurchased);
  });

  it('phần tử huy hiệu lạ từ máy chủ bị bỏ qua (chỉ team và purchased)', async () => {
    m.fetchComments.mockResolvedValue(page([comment({ badges: ['admin', 'vip'] })]));
    await mount();
    expect(r.container.textContent).not.toContain('admin');
    expect(r.container.textContent).not.toContain('vip');
  });

  it('nút Xoá chỉ ở bình luận của chính mình (own từ /mine); hỏi lại rồi gọi DELETE, làm mới danh sách và báo đã xoá', async () => {
    m.fetchComments.mockResolvedValue(page([comment({ id: 'mine1' }), comment({ id: 'other' })]));
    m.fetchMyLikes.mockResolvedValue({ liked: [], own: ['mine1'] });
    await mount();
    const deletes = Array.from(r.container.querySelectorAll('button')).filter((b) => b.textContent === C.delete);
    expect(deletes).toHaveLength(1);
    expect(deletes[0]!.closest('[data-testid="comment"]')!.textContent).toContain('Bài hay quá');
    await click(deletes[0]!);
    expect(m.deleteComment).not.toHaveBeenCalled();
    expect(r.container.textContent).toContain(C.deleteConfirm);
    const calls = m.fetchComments.mock.calls.length;
    await click(byText(r.container, 'button', C.deleteYes)!);
    await flush();
    expect(m.deleteComment).toHaveBeenCalledWith(expect.anything(), 'mine1');
    expect(m.fetchComments.mock.calls.length).toBeGreaterThan(calls);
    expect(r.container.textContent).toContain(C.deleted);
  });

  it('xoá xong: danh sách lấy lại từ cache vẫn chứa id đã xoá thì dòng vẫn ẩn và nút Xoá mất', async () => {
    m.fetchComments.mockResolvedValue(page([comment({ id: 'mine1', body: 'Sẽ xoá' }), comment({ id: 'other', body: 'Giữ lại' })]));
    m.fetchMyLikes.mockResolvedValue({ liked: [], own: ['mine1'] });
    await mount();
    await click(Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent === C.delete)!);
    await click(byText(r.container, 'button', C.deleteYes)!);
    await flush();
    expect(r.container.textContent).not.toContain('Sẽ xoá');
    expect(r.container.textContent).toContain('Giữ lại');
    expect(Array.from(r.container.querySelectorAll('button')).some((b) => b.textContent === C.delete)).toBe(false);
  });

  it('xoá: Huỷ ở bước hỏi lại thì không gọi DELETE; khách chưa đăng nhập không có nút Xoá', async () => {
    m.fetchMyLikes.mockResolvedValue({ liked: [], own: ['c1'] });
    await mount();
    await click(Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent === C.delete)!);
    await click(byText(r.container, 'button', C.cancel)!);
    expect(m.deleteComment).not.toHaveBeenCalled();
    r.unmount();
    m.phase.value = 'guest';
    await mount();
    expect(Array.from(r.container.querySelectorAll('button')).some((b) => b.textContent === C.delete)).toBe(false);
  });

  it('xoá lỗi: hiện lời báo, giữ bình luận', async () => {
    m.fetchMyLikes.mockResolvedValue({ liked: [], own: ['c1'] });
    m.deleteComment.mockRejectedValue(new Error('x'));
    await mount();
    await click(Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent === C.delete)!);
    await click(byText(r.container, 'button', C.deleteYes)!);
    await flush();
    expect(r.container.querySelector('[role="alert"]')).not.toBeNull();
    expect(r.container.textContent).toContain('Bài hay quá');
  });

  it('có neo #binh-luan để dòng "N bình luận" ở đầu bài nhảy tới', async () => {
    await mount();
    expect(r.container.querySelector('section#binh-luan')).not.toBeNull();
  });

  it('ô chọn lý do báo có dòng đầu "Chọn lý do"', async () => {
    await mount();
    click(byText(r.container, 'button', C.report));
    await flush();
    expect((r.container.querySelector('select[data-report="c1"] option') as HTMLOptionElement).textContent).toBe(C.reportPick);
  });

  it('dòng nhắc dưới ô viết chỉ hứa che số điện thoại và email, không hứa che địa chỉ', async () => {
    await mount();
    expect(C.rule).toBe('Không đăng số điện thoại, địa chỉ hay email. Hệ thống tự che số điện thoại và email.');
    expect(r.container.textContent).toContain(C.rule);
  });

  describe('khối bình luận không lặp nút "Viết bình luận"', () => {
    it('ô viết (đã đăng nhập) hoặc lời mời đăng nhập (khách) nằm ngay dưới tiêu đề, không có nút cuộn thừa', async () => {
      await mount();
      expect(byText(r.container, 'button', 'Viết bình luận')).toBeNull();
      expect(r.container.querySelector('#article-comment-form textarea')).not.toBeNull();
    });

    it('chỉ 1 bình luận thì không có nút sắp xếp (không có gì để sắp)', async () => {
      await mount();
      expect(byText(r.container, 'button', C.sortTop)).toBeNull();
      expect(byText(r.container, 'button', C.sortNew)).toBeNull();
    });

    it('từ 2 bình luận có nút sắp xếp', async () => {
      m.fetchComments.mockResolvedValue(page([comment(), comment({ id: 'c2' })]));
      await mount();
      expect(byText(r.container, 'button', C.sortTop)).not.toBeNull();
    });

    it('số bình luận nằm ở tiêu đề khối', async () => {
      m.fetchComments.mockResolvedValue(page([comment(), comment({ id: 'c2' })], { total: 2 }));
      await mount();
      expect(r.container.querySelector('h2')!.textContent).toContain('2');
    });

    it('cờ bình luận tắt (API 404): không có khối', async () => {
      m.fetchComments.mockResolvedValue(null);
      await mount();
      expect(r.container.innerHTML).toBe('');
    });
  });
});
