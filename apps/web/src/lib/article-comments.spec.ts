import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '@tubutree/app-core/http';
import {
  COMMENT_COUNTS_BATCH,
  COMMENT_MAX_LENGTH,
  COMMENT_MIN_LENGTH,
  COMMENT_REPORT_REASONS,
  commentCountLabel,
  commentLengthState,
  fetchCommentCounts,
  deleteComment,
  fetchComments,
  postComment,
  reportComment,
  setCommentLike,
} from './article-comments';
import { ApiError } from './client-api';

const http = (over: Partial<HttpClient> = {}): HttpClient => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), ...over }) as HttpClient;

describe('fetchComments', () => {
  it('gọi đúng đường, ẩn danh, kèm sort + page; slug được mã hoá', async () => {
    const get = vi.fn().mockResolvedValue({ total: 0, topTotal: 0, page: 1, limit: 20, items: [] });
    await fetchComments(http({ get }), 'bai viet/x', { sort: 'top', page: 2 });
    expect(get).toHaveBeenCalledWith('/articles/bai%20viet%2Fx/comments', { query: { sort: 'top', page: 2 }, anonymous: true });
  });
  it('API 404 (cờ tắt) → null, không ném', async () => {
    const get = vi.fn().mockRejectedValue(new ApiError('Not Found', 404));
    expect(await fetchComments(http({ get }), 'a', {})).toBeNull();
  });
  it('lỗi khác 404 vẫn ném', async () => {
    const get = vi.fn().mockRejectedValue(new ApiError('boom', 500));
    await expect(fetchComments(http({ get }), 'a', {})).rejects.toThrow();
  });
});

describe('fetchCommentCounts', () => {
  it('không có slug → {} và không gọi API', async () => {
    const get = vi.fn();
    expect(await fetchCommentCounts(http({ get }), [])).toEqual({});
    expect(get).not.toHaveBeenCalled();
  });
  it('gộp slug bằng dấu phẩy, tối đa 30 mỗi lần, ẩn danh', async () => {
    const get = vi.fn().mockResolvedValue({ counts: { a: 2 } });
    const slugs = Array.from({ length: 31 }, (_, i) => `s${i}`);
    await fetchCommentCounts(http({ get }), slugs);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[0]![1]).toEqual({ query: { slugs: slugs.slice(0, 30).join(',') }, anonymous: true });
    expect(get.mock.calls[1]![1]).toEqual({ query: { slugs: 's30' }, anonymous: true });
  });
  it('404 (cờ tắt) → {}', async () => {
    const get = vi.fn().mockRejectedValue(new ApiError('x', 404));
    expect(await fetchCommentCounts(http({ get }), ['a'])).toEqual({});
  });
});

describe('ghi', () => {
  it('postComment gửi body + parentId', async () => {
    const post = vi.fn().mockResolvedValue({ id: 'c1', status: 'PUBLISHED' });
    await postComment(http({ post }), 'a', { body: 'xin chào', parentId: 'p1' });
    expect(post).toHaveBeenCalledWith('/articles/a/comments', { body: 'xin chào', parentId: 'p1' });
  });
  it('postComment không gửi parentId khi là bình luận gốc', async () => {
    const post = vi.fn().mockResolvedValue({ id: 'c1', status: 'PENDING' });
    await postComment(http({ post }), 'a', { body: 'xin chào' });
    expect(post.mock.calls[0]![1]).toEqual({ body: 'xin chào' });
  });
  it('like = PUT, bỏ like = DELETE', async () => {
    const put = vi.fn().mockResolvedValue({ liked: true, count: 1 });
    const del = vi.fn().mockResolvedValue({ liked: false, count: 0 });
    await setCommentLike(http({ put, delete: del }), 'c1', true);
    await setCommentLike(http({ put, delete: del }), 'c1', false);
    expect(put).toHaveBeenCalledWith('/articles/comments/c1/like');
    expect(del).toHaveBeenCalledWith('/articles/comments/c1/like');
    await setCommentLike(http({ put, delete: del }), 'c1', true, 'love');
    expect(put).toHaveBeenLastCalledWith('/articles/comments/c1/like', { kind: 'love' });
  });
  it('report gửi lý do', async () => {
    const post = vi.fn().mockResolvedValue({ ok: true });
    await reportComment(http({ post }), 'c1', 'spam');
    expect(post).toHaveBeenCalledWith('/articles/comments/c1/report', { reason: 'spam' });
  });
});

describe('chữ hiển thị', () => {
  it('commentCountLabel', () => {
    expect(commentCountLabel(0)).toBe('');
    expect(commentCountLabel(1)).toBe('1 bình luận');
    expect(commentCountLabel(1234)).toBe('1.234 bình luận');
  });
  it('commentLengthState: 2..1000 hợp lệ, đếm sau khi cắt khoảng trắng', () => {
    expect(commentLengthState('a').ok).toBe(false);
    expect(commentLengthState(' a ').ok).toBe(false);
    expect(commentLengthState('ab').ok).toBe(true);
    expect(commentLengthState('x'.repeat(COMMENT_MAX_LENGTH)).ok).toBe(true);
    expect(commentLengthState('x'.repeat(COMMENT_MAX_LENGTH + 1)).ok).toBe(false);
    expect(commentLengthState('x'.repeat(COMMENT_MAX_LENGTH - 10)).remaining).toBe(10);
  });
});

describe('khớp hằng số của API', () => {
  const api = readFileSync(join(__dirname, '../../../api/src/modules/articles/article-comments.constants.ts'), 'utf8');
  it('lý do báo, trần độ dài, lô đếm giống API', () => {
    const reasons = /COMMENT_REPORT_REASONS = \[([^\]]+)\]/.exec(api)![1]!.split(',').map((x) => x.trim().replace(/'/g, ''));
    expect([...COMMENT_REPORT_REASONS]).toEqual(reasons);
    expect(Number(/COMMENT_COUNTS_MAX_SLUGS = (\d+)/.exec(api)![1])).toBe(COMMENT_COUNTS_BATCH);
    const text = readFileSync(join(__dirname, '../../../api/src/modules/articles/article-comment-text.ts'), 'utf8');
    expect(Number(/COMMENT_MIN = (\d+)/.exec(text)![1])).toBe(COMMENT_MIN_LENGTH);
    expect(Number(/COMMENT_MAX = (\d+)/.exec(text)![1])).toBe(COMMENT_MAX_LENGTH);
  });
});

describe('deleteComment (tác giả tự xoá)', () => {
  it('DELETE /articles/comments/:id, id được mã hoá', async () => {
    const del = vi.fn().mockResolvedValue({ ok: true });
    await deleteComment(http({ delete: del }), 'c/1');
    expect(del).toHaveBeenCalledWith('/articles/comments/c%2F1');
  });
});
