'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateInbox } from '@/lib/admin-client';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import { articlePath } from '@/lib/articles';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { BTN_SECONDARY, BTN_XS_DANGER, BTN_XS_PRIMARY, BTN_XS_SECONDARY, chipClass, ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';
import { ADMIN_COMMENT_PAGE, actOnComment, listAdminComments, type AdminComment, type AdminCommentAction, type AdminCommentFilter } from './article-comments-admin-api';

const FILTERS: readonly { value: AdminCommentFilter; label: string }[] = [
  { value: 'PENDING', label: 'Chờ duyệt' },
  { value: 'REPORTED', label: 'Bị báo' },
  { value: 'PUBLISHED', label: 'Đang hiện' },
  { value: 'HIDDEN', label: 'Đã ẩn' },
];

const HELD_LABEL: Record<string, string> = { banned: 'Dính từ cấm', link: 'Có link lạ', reports: 'Bị báo', spam: 'Nghi spam', premoderate: 'Duyệt trước' };

/**
 * Tab "Bình luận" của Cẩm nang: duyệt, ẩn, xoá, ghim bình luận bài viết. Hàng mặc định là "Chờ duyệt" (từ cấm, link lạ, duyệt trước, đủ báo cáo), cũ nhất trước.
 * Chữ bình luận hiện thuần (React thoát ký tự). Quản trị làm được cả khi cờ bình luận tắt (dọn bình luận cũ).
 */
export function ArticleCommentsCard() {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [filter, setFilter] = useState<AdminCommentFilter>('PENDING');
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const key = ['admin', 'article-comments', filter, page] as const;
  const q = useQuery({ queryKey: key, queryFn: () => listAdminComments({ status: filter, page }), retry: false });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: AdminCommentAction }) => actOnComment(id, action),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ['admin', 'article-comments'] });
      void invalidateInbox(qc);
    },
    onError: (e) => setError(actionErrorText(e)),
  });
  const run = (id: string, action: AdminCommentAction) => act.mutate({ id, action });
  const remove = async (id: string) => {
    if (await confirm({ title: 'Xoá bình luận?', message: 'Bình luận xoá rồi không hiện lại được.', confirmLabel: 'Xoá', tone: 'danger' })) run(id, 'remove');
  };
  const pick = (f: AdminCommentFilter) => {
    setFilter(f);
    setPage(1);
    setError(null);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc bình luận">
        {FILTERS.map((f) => (
          <button key={f.value} type="button" aria-pressed={filter === f.value} className={chipClass(filter === f.value)} onClick={() => pick(f.value)}>
            {f.label}
          </button>
        ))}
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      {q.isPending ? (
        <ListSkeleton label="Đang tải bình luận" />
      ) : q.isError ? (
        <LoadError message={loadErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />
      ) : q.data.items.length === 0 ? (
        <p className="text-sm text-stone-600">Không có bình luận nào ở mục này.</p>
      ) : (
        <ul role="list" className="m-0 flex list-none flex-col gap-2 p-0">
          {q.data.items.map((c) => (
            <Row key={c.id} c={c} busy={act.isPending} onAct={run} onRemove={remove} />
          ))}
        </ul>
      )}
      {(page > 1 || (q.data?.items.length ?? 0) >= ADMIN_COMMENT_PAGE) && (
        <div className="flex gap-2">
          <button type="button" className={BTN_SECONDARY} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Trang trước</button>
          <button type="button" className={BTN_SECONDARY} disabled={(q.data?.items.length ?? 0) < ADMIN_COMMENT_PAGE} onClick={() => setPage((p) => p + 1)}>Trang sau</button>
        </div>
      )}
      {dialog}
    </div>
  );
}

function Row({ c, busy, onAct, onRemove }: { c: AdminComment; busy: boolean; onAct: (id: string, a: AdminCommentAction) => void; onRemove: (id: string) => void }) {
  const live = c.status === 'PUBLISHED';
  const reported = live && c.heldReason === 'reports';
  return (
    <li data-testid="admin-comment" className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-600">
        <Link href={articlePath(c.articleSlug)} className="min-w-0 break-words font-medium text-stone-800 underline">{c.articleTitle}</Link>
        <span>{c.author}</span>
        <time dateTime={c.createdAt}>{formatDateTime(c.createdAt)}</time>
        {c.parentId && <ToneBadge tone="neutral">Trả lời</ToneBadge>}
        {c.isPinned && <ToneBadge tone="info">Đã ghim</ToneBadge>}
        {c.heldReason && <ToneBadge tone="warning">{HELD_LABEL[c.heldReason] ?? c.heldReason}</ToneBadge>}
        {c.reportCount > 0 && <ToneBadge tone="danger">{`${c.reportCount} người báo`}</ToneBadge>}
      </div>
      <p className="m-0 mt-1 whitespace-pre-wrap break-words text-sm text-stone-900" style={{ overflowWrap: 'anywhere' }}>{c.body}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {(!live || reported) && (
          <button type="button" className={BTN_XS_PRIMARY} disabled={busy} onClick={() => onAct(c.id, 'show')}>
            {reported ? 'Bỏ qua báo cáo' : 'Hiện'}
          </button>
        )}
        {live && (
          <button type="button" className={BTN_XS_SECONDARY} disabled={busy} onClick={() => onAct(c.id, 'hide')}>Ẩn</button>
        )}
        {live && c.parentId === null && (
          <button type="button" className={BTN_XS_SECONDARY} disabled={busy} onClick={() => onAct(c.id, c.isPinned ? 'unpin' : 'pin')}>
            {c.isPinned ? 'Bỏ ghim' : 'Ghim'}
          </button>
        )}
        <button type="button" className={BTN_XS_DANGER} disabled={busy} onClick={() => onRemove(c.id)}>Xoá</button>
      </div>
    </li>
  );
}
