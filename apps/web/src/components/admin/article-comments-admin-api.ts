'use client';

import { apiFetch } from '@/lib/client-api';

/** `status=REPORTED` = đang hiện nhưng đủ báo cáo (ghim/nhân viên không tự ẩn). Khớp `ArticleCommentsService.adminList`. */
export type AdminCommentFilter = 'PENDING' | 'REPORTED' | 'PUBLISHED' | 'HIDDEN';
export type AdminCommentAction = 'hide' | 'show' | 'remove' | 'pin' | 'unpin';
/** Dòng trong hàng duyệt: một trang tối đa COMMENT_ADMIN_PAGE của API. */
export const ADMIN_COMMENT_PAGE = 50;

export interface AdminComment {
  id: string;
  articleId: string;
  articleSlug: string;
  articleTitle: string;
  parentId: string | null;
  userId: string;
  /** Tên rút gọn, không SĐT. */
  author: string;
  body: string;
  status: 'PUBLISHED' | 'PENDING' | 'HIDDEN' | 'REMOVED';
  isPinned: boolean;
  likeCount: number;
  reportCount: number;
  heldReason: string | null;
  createdAt: string;
}

const BASE = '/admin/article-comments';

export const listAdminComments = (q: { status: AdminCommentFilter; page: number }) =>
  apiFetch<{ page: number; items: AdminComment[] }>(`${BASE}?status=${q.status}&page=${q.page}`);

export const actOnComment = (id: string, action: AdminCommentAction) =>
  apiFetch<{ id: string; status: AdminComment['status']; isPinned: boolean }>(`${BASE}/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
