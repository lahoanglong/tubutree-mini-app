'use client';

import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ARTICLE_PRODUCTS_MAX } from '@tubutree/shared-types';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { useToastedMessage, type AdminMsg } from '@/components/admin/admin-toast';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { ProductPicker } from '@/components/admin/product-picker';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_XS_DANGER, BTN_XS_PRIMARY, BTN_XS_SECONDARY, chipClass, Field, INPUT_CLASS, ListSkeleton, LoadError, Notice, ToneBadge, TOUCH_H } from '@/components/admin/ui';
import {
  createIdea,
  deleteIdea,
  IDEAS_KEY,
  linkIdea,
  listIdeas,
  setIdeaStatus,
  startIdeaDraft,
  syncIdeas,
  unlinkIdea,
  updateIdea,
  type ArticleIdea,
  type IdeaSource,
  type IdeaStatus,
} from './article-ideas-api';
import { ARTICLES_KEY } from './articles-api';

const STATUSES: readonly { key: IdeaStatus; label: string }[] = [
  { key: 'IDEA', label: 'Ý tưởng' },
  { key: 'APPROVED', label: 'Đã duyệt' },
  { key: 'WRITING', label: 'Đang viết' },
  { key: 'PUBLISHED', label: 'Đã đăng' },
  { key: 'DROPPED', label: 'Đã bỏ' },
];

const SOURCE_LABEL: Record<IdeaSource, string> = {
  ZERO_RESULT: 'khách tìm chưa ra',
  POPULAR_SEARCH: 'khách hay tìm',
  LEGACY_BLOG: 'blog cũ',
  DRAFT_DOC: 'bài nháp có sẵn',
  EDITORIAL: 'biên tập',
  MANUAL: 'thêm tay',
};

const INPUT = `${INPUT_CLASS} ${TOUCH_H}`;

type Act = { run: () => Promise<unknown>; done: string };

/**
 * Tab "Ý tưởng" của /admin/cam-nang: chọn viết bài gì tiếp theo. Mỗi dòng một việc chính theo trạng thái (Duyệt, Viết bài, Mở bài); phần còn lại nằm trong
 * khung "Sửa". Nhân viên MARKETING xem, thêm ý tưởng và viết ý tưởng đã duyệt; các việc khác chỉ ADMIN (API chặn, ở đây chỉ ẩn nút).
 */
export function ArticleIdeasCard({ role, onOpenArticle }: { role: 'ADMIN' | 'STAFF'; onOpenArticle: (articleId: string) => void }) {
  const isAdmin = role === 'ADMIN';
  const qc = useQueryClient();
  const [status, setStatus] = useState<IdeaStatus>('IDEA');
  const [cluster, setCluster] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');
  const [msg, setMsg] = useState<AdminMsg | null>(null);
  const shown = useToastedMessage(msg);
  const list = useQuery({ queryKey: [...IDEAS_KEY, status, cluster, page], queryFn: () => listIdeas({ status, cluster, page }), placeholderData: keepPreviousData });

  const act = useMutation({
    mutationFn: (a: Act) => a.run(),
    onSuccess: (_r, a) => setMsg({ ok: true, text: a.done }),
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
    onSettled: () => qc.invalidateQueries({ queryKey: IDEAS_KEY }),
  });
  const sync = useMutation({
    mutationFn: syncIdeas,
    onSuccess: (r) => setMsg({ ok: true, text: r.created > 0 ? `Đã thêm ${r.created} ý tưởng mới.` : 'Không có ý tưởng mới.' }),
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
    onSettled: () => qc.invalidateQueries({ queryKey: IDEAS_KEY }),
  });
  const add = useMutation({
    mutationFn: () => createIdea(keyword.trim()),
    onSuccess: () => {
      setMsg({ ok: true, text: `Đã thêm "${keyword.trim()}".` });
      setKeyword('');
      setCluster('');
      show('IDEA');
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
    onSettled: () => qc.invalidateQueries({ queryKey: IDEAS_KEY }),
  });
  const draft = useMutation({
    mutationFn: startIdeaDraft,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ARTICLES_KEY });
      onOpenArticle(r.articleId);
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
    onSettled: () => qc.invalidateQueries({ queryKey: IDEAS_KEY }),
  });

  const show = (s: IdeaStatus) => {
    setStatus(s);
    setPage(1);
    setEditing(null);
  };
  const busy = act.isPending || sync.isPending || add.isPending || draft.isPending;
  const rows = list.data?.data ?? [];
  const clusters = list.data?.clusters ?? [];
  const pages = list.data ? Math.max(1, Math.ceil(list.data.meta.total / list.data.meta.limit)) : 1;
  // Xử lý xong dòng cuối của trang cuối thì trang đó không còn: lùi về trang còn dữ liệu.
  if (list.data && !list.isPlaceholderData && page > pages) setPage(pages);

  const mainAction = (i: ArticleIdea) => {
    if (i.article) {
      const articleId = i.article.id;
      return (
        <button type="button" className={BTN_XS_SECONDARY} onClick={() => onOpenArticle(articleId)}>
          Mở bài
        </button>
      );
    }
    if (i.status === 'APPROVED' || i.status === 'WRITING')
      return (
        <button type="button" disabled={busy} className={BTN_XS_PRIMARY} onClick={() => draft.mutate(i.id)}>
          Viết bài
        </button>
      );
    if (i.status === 'IDEA' && isAdmin)
      return (
        <button type="button" disabled={busy} className={BTN_XS_PRIMARY} onClick={() => act.mutate({ run: () => setIdeaStatus(i.id, 'APPROVED'), done: `Đã duyệt "${i.keyword}".` })}>
          Duyệt
        </button>
      );
    return null;
  };

  return (
    <section aria-label="Ý tưởng bài viết" className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">Ý tưởng bài viết</h2>
        {isAdmin && (
          <button type="button" disabled={busy} className={BTN_SECONDARY} onClick={() => sync.mutate()}>
            {sync.isPending ? 'Đang nạp…' : 'Nạp gợi ý'}
          </button>
        )}
      </div>
      {shown && (
        <div className="mt-3">
          <Notice tone={shown.ok ? 'success' : 'danger'} role={shown.ok ? 'status' : 'alert'}>
            {shown.text}
          </Notice>
        </div>
      )}

      <form
        className="mt-3 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && keyword.trim().length >= 2) add.mutate();
        }}
      >
        <Field label="Thêm ý tưởng" className="min-w-0 flex-1">
          <input value={keyword} onChange={(e) => setKeyword(e.target.value)} minLength={2} maxLength={100} placeholder="Từ khoá của bài" className={INPUT} />
        </Field>
        <button type="submit" disabled={busy || keyword.trim().length < 2} className={BTN_PRIMARY}>
          Thêm
        </button>
      </form>

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Lọc theo trạng thái">
        {STATUSES.map((s) => (
          <button key={s.key} type="button" aria-pressed={status === s.key} className={chipClass(status === s.key)} onClick={() => show(s.key)}>
            {s.label}
            {list.data ? ` (${list.data.counts[s.key]})` : ''}
          </button>
        ))}
      </div>
      <select
        aria-label="Lọc theo cụm chủ đề"
        value={cluster}
        onChange={(e) => {
          setCluster(e.target.value);
          setPage(1);
          setEditing(null);
        }}
        className={`${INPUT} mt-2 sm:max-w-xs`}
      >
        <option value="">Mọi cụm chủ đề</option>
        {clusters.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>

      <div className="mt-3">
        {list.isPending ? (
          <ListSkeleton label="Đang tải ý tưởng" />
        ) : list.isError ? (
          <LoadError message={loadErrorText(list.error)} onRetry={() => list.refetch()} retrying={list.isFetching} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-stone-600">{status === 'IDEA' && isAdmin ? 'Chưa có ý tưởng nào. Bấm "Nạp gợi ý" để bắt đầu.' : 'Chưa có ý tưởng nào ở mục này.'}</p>
        ) : (
          <ul aria-label="Danh sách ý tưởng" className="divide-y divide-stone-100">
            {rows.map((i) => (
              <li key={i.id} className="py-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="break-words text-sm font-medium text-stone-900">{i.keyword}</p>
                    <p className="break-words text-xs text-stone-600">{metaLine(i, clusters.find((c) => c.key === i.cluster)?.label)}</p>
                  </div>
                  {i.pinned && <ToneBadge tone="info">Ưu tiên</ToneBadge>}
                  {i.covering ? <ToneBadge tone="warning">Đã có bài</ToneBadge> : i.legacyOverlap.length > 0 && !i.article ? <ToneBadge tone="warning">Trùng blog cũ</ToneBadge> : null}
                  {mainAction(i)}
                  {isAdmin && (
                    <button type="button" aria-expanded={editing === i.id} aria-label={`Sửa "${i.keyword}"`} className={BTN_XS_SECONDARY} onClick={() => setEditing(editing === i.id ? null : i.id)}>
                      {editing === i.id ? 'Đóng' : 'Sửa'}
                    </button>
                  )}
                </div>
                {isAdmin && editing === i.id && <IdeaEditor idea={i} clusters={clusters} busy={busy} onAct={(a) => act.mutate(a)} />}
              </li>
            ))}
          </ul>
        )}
      </div>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between gap-2">
          <button type="button" disabled={page <= 1 || list.isFetching} className={BTN_XS_SECONDARY} onClick={() => setPage(page - 1)}>
            Trước
          </button>
          <span className="text-xs text-stone-600">
            Trang {page}/{pages}
          </span>
          <button type="button" disabled={page >= pages || list.isFetching} className={BTN_XS_SECONDARY} onClick={() => setPage(page + 1)}>
            Sau
          </button>
        </div>
      )}
    </section>
  );
}

function metaLine(i: ArticleIdea, clusterLabel: string | undefined): string {
  const stock = i.products.length === 0 ? 'chưa gắn sản phẩm' : i.products.some((p) => p.inStock) ? 'còn hàng' : 'hết hàng';
  return [`${i.score} điểm`, clusterLabel ?? i.cluster, i.searchCount > 0 ? `${i.searchCount} lượt tìm` : null, stock, i.sources.map((s) => SOURCE_LABEL[s] ?? s).join(', ')]
    .filter(Boolean)
    .join(' · ');
}

function IdeaEditor({ idea, clusters, busy, onAct }: { idea: ArticleIdea; clusters: { key: string; label: string }[]; busy: boolean; onAct: (a: Act) => void }) {
  const ids = idea.products.map((p) => p.id);
  const setProducts = (productIds: string[]) => onAct({ run: () => updateIdea(idea.id, { productIds }), done: 'Đã lưu sản phẩm.' });
  const move = (status: 'IDEA' | 'APPROVED' | 'DROPPED', done: string) => onAct({ run: () => setIdeaStatus(idea.id, status), done });
  const { covering, article } = idea;
  const open = idea.status === 'IDEA' || idea.status === 'APPROVED';
  const { confirm, dialog } = useConfirm();

  return (
    <div className="mt-2 space-y-3 rounded-control border border-stone-200 p-3">
      {dialog}
      {idea.aliases.length > 0 && <p className="break-words text-xs text-stone-600">Đã gộp: {idea.aliases.join(', ')}</p>}
      {idea.legacyOverlap.length > 0 && <p className="break-words text-xs text-stone-600">Từ khoá blog cũ: {idea.legacyOverlap.join(', ')}</p>}
      {covering && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
          <span className="min-w-0 flex-1 break-words">Bài đã có: {covering.title}</span>
          {open && (
            <button type="button" disabled={busy} className={BTN_XS_SECONDARY} onClick={() => onAct({ run: () => linkIdea(idea.id, covering.id), done: 'Đã gắn bài.' })}>
              Gắn bài này
            </button>
          )}
        </div>
      )}
      <Field label="Cụm chủ đề">
        <select
          value={idea.cluster}
          disabled={busy}
          onChange={(e) => {
            const cluster = e.target.value;
            onAct({ run: () => updateIdea(idea.id, { cluster }), done: 'Đã lưu cụm chủ đề.' });
          }}
          className={INPUT}
        >
          {clusters.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>
      <div>
        {idea.products.length > 0 && (
          <ul aria-label="Sản phẩm liên quan" className="mb-2 space-y-1">
            {idea.products.map((p) => (
              <li key={p.id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 break-words">
                  {p.name}
                  {p.inStock ? '' : ' (hết hàng)'}
                </span>
                <button type="button" disabled={busy} aria-label={`Bỏ ${p.name}`} className={`${BTN_XS_SECONDARY} min-w-[44px]`} onClick={() => setProducts(ids.filter((id) => id !== p.id))}>
                  Bỏ
                </button>
              </li>
            ))}
          </ul>
        )}
        {ids.length < ARTICLE_PRODUCTS_MAX && (
          <ProductPicker mode="product" label="Thêm sản phẩm" value={null} onChange={() => undefined} onPickHit={(hit) => hit && !busy && !ids.includes(hit.id) && setProducts([...ids, hit.id])} />
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          className={BTN_XS_SECONDARY}
          onClick={() => onAct({ run: () => updateIdea(idea.id, { pinned: !idea.pinned }), done: idea.pinned ? 'Đã bỏ ưu tiên.' : 'Đã đưa lên đầu.' })}
        >
          {idea.pinned ? 'Bỏ ưu tiên' : 'Ưu tiên'}
        </button>
        {idea.status === 'APPROVED' && (
          <button type="button" disabled={busy} className={BTN_XS_SECONDARY} onClick={() => move('IDEA', 'Đã trả về ý tưởng.')}>
            Bỏ duyệt
          </button>
        )}
        {article && (
          <button
            type="button"
            disabled={busy}
            className={BTN_XS_SECONDARY}
            onClick={() => onAct({ run: () => unlinkIdea(idea.id, article.id), done: 'Đã gỡ bài khỏi ý tưởng. Bài vẫn còn ở tab Bài viết.' })}
          >
            Gỡ bài
          </button>
        )}
        {idea.status === 'DROPPED' && (
          <button type="button" disabled={busy} className={BTN_XS_SECONDARY} onClick={() => move('IDEA', 'Đã lấy lại ý tưởng.')}>
            Lấy lại
          </button>
        )}
        {idea.status === 'DROPPED' && (
          <button
            type="button"
            disabled={busy}
            className={BTN_XS_DANGER}
            onClick={async () => {
              if (await confirm({ title: 'Xoá hẳn ý tưởng?', message: `"${idea.keyword}" sẽ mất khỏi danh sách.`, confirmLabel: 'Xoá hẳn', tone: 'danger' }))
                onAct({ run: () => deleteIdea(idea.id), done: 'Đã xoá ý tưởng.' });
            }}
          >
            Xoá hẳn
          </button>
        )}
        {open && (
          <button type="button" disabled={busy} className={BTN_XS_DANGER} onClick={() => move('DROPPED', `Đã bỏ "${idea.keyword}".`)}>
            Bỏ ý tưởng
          </button>
        )}
      </div>
    </div>
  );
}
