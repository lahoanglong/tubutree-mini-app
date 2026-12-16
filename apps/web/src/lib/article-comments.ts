import type { HttpClient } from '@tubutree/app-core/http';
import { ApiError } from './client-api';

/** Bình luận bài Cẩm nang (API `apps/api/src/modules/articles/article-comments.*`). Cờ articles.comments_enabled tắt thì mọi đường đọc trả 404: ở đây thành "không có". */
export const COMMENT_MIN_LENGTH = 2;
export const COMMENT_MAX_LENGTH = 1000;
/** Khớp COMMENT_COUNTS_MAX_SLUGS của API. */
export const COMMENT_COUNTS_BATCH = 30;
export const COMMENT_REPORT_REASONS = ['spam', 'lua_dao', 'tho_tuc', 'sai_su_that', 'khac'] as const;
export type CommentReportReason = (typeof COMMENT_REPORT_REASONS)[number];
export type CommentSort = 'new' | 'top';
/** Khớp COMMENT_REACTIONS của API: một cảm xúc mỗi khách mỗi bình luận. */
export const COMMENT_REACTIONS = ['like', 'love', 'thanks'] as const;
export type CommentReaction = (typeof COMMENT_REACTIONS)[number];

export type CommentBadge = 'team' | 'purchased';
const KNOWN_BADGES: readonly string[] = ['team', 'purchased'];
/** Chỉ giữ huy hiệu web biết vẽ; giá trị lạ từ máy chủ bị bỏ. */
export const knownBadges = (b: readonly string[] | undefined): CommentBadge[] => (b ?? []).filter((x): x is CommentBadge => KNOWN_BADGES.includes(x));

export interface PublicComment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  likeCount: number;
  isPinned: boolean;
  /** Huy hiệu do máy chủ tính: team = đội Tubu Tree; purchased = từng nhận hàng (chỉ khi cờ articles.comments_purchase_badge bật). */
  badges: CommentBadge[];
  /** Số cảm xúc theo loại; thiếu = chưa ai chọn. */
  reactions?: Partial<Record<CommentReaction, number>>;
  replies: PublicComment[];
}

export interface CommentPage {
  total: number;
  topTotal: number;
  page: number;
  limit: number;
  items: PublicComment[];
}

const base = (slug: string) => `/articles/${encodeURIComponent(slug)}/comments`;
const isNotFound = (e: unknown) => e instanceof ApiError && e.status === 404;

/** null = cờ tắt (API 404) hoặc không có bài: khối bình luận không hiện. */
export async function fetchComments(http: HttpClient, slug: string, q: { sort?: CommentSort; page?: number }): Promise<CommentPage | null> {
  try {
    return await http.get<CommentPage>(base(slug), { query: { ...(q.sort ? { sort: q.sort } : {}), ...(q.page ? { page: q.page } : {}) }, anonymous: true });
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

/** Số bình luận theo slug cho thẻ bài; cờ tắt → {} (thẻ không hiện số). */
export async function fetchCommentCounts(http: HttpClient, slugs: readonly string[]): Promise<Record<string, number>> {
  const unique = [...new Set(slugs.filter(Boolean))];
  const out: Record<string, number> = {};
  try {
    for (let i = 0; i < unique.length; i += COMMENT_COUNTS_BATCH) {
      const r = await http.get<{ counts: Record<string, number> }>('/articles/comments/counts', { query: { slugs: unique.slice(i, i + COMMENT_COUNTS_BATCH).join(',') }, anonymous: true });
      Object.assign(out, r.counts);
    }
  } catch (e) {
    if (isNotFound(e)) return {};
    throw e;
  }
  return out;
}

export const fetchMyLikes = (http: HttpClient, slug: string) =>
  http.get<{ liked: string[]; reactions?: Record<string, CommentReaction>; own: string[] }>(`${base(slug)}/mine`);

export const deleteComment = (http: HttpClient, id: string) => http.delete<{ ok: true }>(`/articles/comments/${encodeURIComponent(id)}`);

export const postComment = (http: HttpClient, slug: string, input: { body: string; parentId?: string }) =>
  http.post<{ id: string; status: 'PUBLISHED' | 'PENDING' }>(base(slug), { body: input.body, ...(input.parentId ? { parentId: input.parentId } : {}) });

export interface ReactionResult {
  liked: boolean;
  count: number;
  kind?: CommentReaction | null;
}

/** `kind` bỏ trống = "thích" (API mặc định). Chọn loại khác khi đã có cảm xúc thì đổi loại, không cộng thêm. */
export const setCommentLike = (http: HttpClient, id: string, on: boolean, kind?: CommentReaction) => {
  const path = `/articles/comments/${encodeURIComponent(id)}/like`;
  if (!on) return http.delete<ReactionResult>(path);
  return kind ? http.put<ReactionResult>(path, { kind }) : http.put<ReactionResult>(path);
};

export const reportComment = (http: HttpClient, id: string, reason: CommentReportReason) =>
  http.post<{ ok: true }>(`/articles/comments/${encodeURIComponent(id)}/report`, { reason });

export const commentCountLabel = (n: number): string => (n > 0 ? `${n.toLocaleString('vi-VN')} bình luận` : '');

/** Độ dài tính sau khi cắt khoảng trắng hai đầu (API cũng cắt trước khi kiểm). */
export function commentLengthState(raw: string): { ok: boolean; length: number; remaining: number } {
  const length = raw.trim().length;
  return { ok: length >= COMMENT_MIN_LENGTH && length <= COMMENT_MAX_LENGTH, length, remaining: COMMENT_MAX_LENGTH - length };
}
