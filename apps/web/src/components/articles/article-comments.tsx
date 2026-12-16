'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthPhase } from '@/lib/auth-phase';
import {
  COMMENT_MAX_LENGTH,
  COMMENT_REACTIONS,
  COMMENT_REPORT_REASONS,
  commentLengthState,
  deleteComment,
  fetchComments,
  fetchMyLikes,
  knownBadges,
  postComment,
  reportComment,
  setCommentLike,
  type CommentPage,
  type CommentReaction,
  type CommentReportReason,
  type CommentSort,
  type PublicComment,
} from '@/lib/article-comments';
import { COMMENTS_COPY as C, REPORT_REASON_LABEL } from '@/lib/article-comments-copy';
import { articlePath } from '@/lib/articles';
import { coreHttp } from '@/lib/core-http';
import { useArticleCommentsEnabled } from '@/lib/use-public-config';
import { actionErrorText } from '@/lib/error-text';
import { formatDate } from '@/lib/format-date';
import { ui } from '@/lib/guest-ui';
import { loginHref } from '@/lib/return-to';

const STALE_MS = 30_000;
const meta = { fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-text-tertiary)' } as const;
const link = 'inline-flex min-h-11 items-center px-2 text-sm font-semibold text-stone-700 underline-offset-2 hover:underline';

type Notice = { kind: 'ok' | 'error'; text: string } | null;

/** Một ô viết (bình luận gốc hoặc trả lời): chữ giữ nguyên khi lỗi, xoá khi gửi được. `parentId` chỉ có ở trả lời. */
function Composer({ slug, parentId, initial = '', onDone, onCancel }: { slug: string; parentId?: string; initial?: string; onDone: (status: 'PUBLISHED' | 'PENDING') => void; onCancel?: () => void }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = commentLengthState(text);
  const showCount = state.length > 0 && (state.remaining <= 100 || state.remaining < 0);
  const send = async () => {
    if (!state.ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await postComment(coreHttp, slug, { body: text.trim(), ...(parentId ? { parentId } : {}) });
      setText('');
      onDone(r.status);
    } catch (e) {
      setError(actionErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <textarea
        data-comment-composer={parentId ?? 'root'}
        autoFocus={!!parentId}
        aria-label={parentId ? C.replyPlaceholder : C.placeholder}
        placeholder={parentId ? C.replyPlaceholder : C.placeholder}
        value={text}
        rows={parentId ? 2 : 3}
        maxLength={2000}
        onChange={(e) => setText(e.target.value)}
        className={`${ui.field} min-h-20 py-2`}
      />
      {!parentId && <p className="m-0" style={meta}>{C.rule}</p>}
      {showCount && (
        <p className="m-0" style={{ ...meta, color: state.remaining < 0 ? 'var(--color-danger-fg, #b42318)' : meta.color }}>
          {state.remaining < 0 ? C.over(-state.remaining) : C.remaining(state.remaining)}
        </p>
      )}
      {state.length > 0 && state.length < 2 && <p className="m-0" style={meta}>{C.tooShort}</p>}
      {error && <p role="alert" className={`m-0 ${ui.error}`}>{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={ui.btnPrimary} disabled={!state.ok || busy} aria-busy={busy} onClick={send}>
          {parentId ? C.replySubmit : C.submit}
        </button>
        {onCancel && (
          <button type="button" className={ui.btnSecondary} onClick={onCancel}>
            {C.cancel}
          </button>
        )}
      </div>
    </div>
  );
}

function ReportForm({ id, onClose }: { id: string; onClose: () => void }) {
  const [reason, setReason] = useState<CommentReportReason | ''>('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (done) return <p className="m-0 text-sm text-stone-700">{C.reportDone}</p>;
  const send = async () => {
    if (!reason || busy) return;
    setBusy(true);
    setError(null);
    try {
      await reportComment(coreHttp, id, reason);
      setDone(true);
    } catch (e) {
      setError(actionErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium text-stone-800" htmlFor={`report-${id}`}>{C.reportTitle}</label>
      <select id={`report-${id}`} data-report={id} className={ui.field} value={reason} onChange={(e) => setReason(e.target.value as CommentReportReason | '')}>
        <option value="">{C.reportPick}</option>
        {COMMENT_REPORT_REASONS.map((x) => (
          <option key={x} value={x}>{REPORT_REASON_LABEL[x]}</option>
        ))}
      </select>
      {error && <p role="alert" className={`m-0 ${ui.error}`}>{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={ui.btnPrimary} disabled={!reason || busy} onClick={send}>{C.reportSend}</button>
        <button type="button" className={ui.btnSecondary} onClick={onClose}>{C.cancel}</button>
      </div>
    </div>
  );
}

/** Số cảm xúc đang hiện của một loại: số máy chủ trả, trừ lượt cũ của chính khách, cộng lượt hiện tại (khách vừa đổi chưa tải lại). */
const shownCount = (c: PublicComment, kind: CommentReaction, serverMine: CommentReaction | null, mine: CommentReaction | null): number =>
  // Máy chủ chưa trả `reactions` (lệch nhịp deploy, danh sách cũ trong cache): lấy tổng `likeCount` làm số 👍, không hiện 0.
  Math.max(0, (c.reactions ? (c.reactions[kind] ?? 0) : kind === 'like' ? c.likeCount : 0) - (serverMine === kind ? 1 : 0) + (mine === kind ? 1 : 0));

interface RowProps {
  c: PublicComment;
  slug: string;
  authed: boolean;
  /** Id bình luận gốc của nhánh: trả lời một trả lời vẫn nối vào gốc (cây hai tầng như báo lớn), kèm "@tên". */
  rootId: string;
  isReply?: boolean;
  mineOf: (id: string) => { now: CommentReaction | null; server: CommentReaction | null };
  own: ReadonlySet<string>;
  onReact: (id: string, kind: CommentReaction) => void;
  onPosted: (status: 'PUBLISHED' | 'PENDING', inline?: boolean) => void;
  onDeleted: (id: string) => void;
  /** Lỗi của lần chạm cảm xúc vừa rồi, chỉ truyền cho đúng bình luận bị lỗi: đầu khối có thể đã ngoài tầm nhìn. */
  likeError: { id: string; text: string } | null;
}

const REPLIES_SHOWN = 2;

function CommentRow({ c, slug, authed, rootId, isReply, mineOf, own, onReact, onPosted, onDeleted, likeError }: RowProps) {
  const [mode, setMode] = useState<'reply' | 'report' | 'delete' | null>(null);
  const [allReplies, setAllReplies] = useState(false);
  // Lời xác nhận của câu trả lời nằm ở đây, không ở đầu khối: ô trả lời đóng ngay nên khách phải thấy kết quả tại chỗ.
  const [sent, setSent] = useState<string | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);
  const mine = mineOf(c.id);
  const hidden = allReplies ? 0 : Math.max(0, c.replies.length - REPLIES_SHOWN);
  const shown = hidden > 0 ? c.replies.slice(0, REPLIES_SHOWN) : c.replies;
  const confirmDelete = async () => {
    if (delBusy) return;
    setDelBusy(true);
    setDelError(null);
    try {
      await deleteComment(coreHttp, c.id);
      setMode(null);
      onDeleted(c.id);
    } catch (e) {
      setDelError(actionErrorText(e));
    } finally {
      setDelBusy(false);
    }
  };
  return (
    <div data-testid={isReply ? 'comment-reply' : 'comment'} className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm font-semibold text-stone-900">{c.author}</span>
        <time dateTime={c.createdAt} style={meta}>{formatDate(c.createdAt)}</time>
        {knownBadges(c.badges).map((b) => (
          <span key={b} data-badge={b} className="rounded-control bg-forest-50 px-1.5 text-xs font-semibold text-forest-700">{b === 'team' ? C.badgeTeam : C.badgePurchased}</span>
        ))}
        {c.isPinned && <span className="rounded-control bg-stone-100 px-1.5 text-xs font-semibold text-stone-700">{C.pinned}</span>}
      </div>
      <p className="m-0 whitespace-pre-wrap break-words text-sm text-stone-800" style={{ overflowWrap: 'anywhere' }}>{c.body}</p>
      <div className="flex flex-wrap items-center">
        <div role="group" aria-label={C.reactionsAria} className="flex items-center">
          {COMMENT_REACTIONS.map((k) => {
            const on = mine.now === k;
            const n = shownCount(c, k, mine.server, mine.now);
            return (
              <button
                key={k}
                type="button"
                {...(k === 'like' ? { 'data-like': c.id } : { 'data-react': `${c.id}:${k}` })}
                aria-pressed={on}
                aria-label={`${C.reactionLabel[k]}${n > 0 ? `, ${n}` : ''}`}
                disabled={!authed}
                className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1 px-1.5 text-sm font-semibold ${on ? 'text-forest-700' : 'text-stone-700'}`}
                onClick={() => onReact(c.id, k)}
              >
                <span aria-hidden style={{ opacity: on || authed ? 1 : 0.6 }}>{C.reactionEmoji[k]}</span>
                {n > 0 && <span>{n.toLocaleString('vi-VN')}</span>}
              </button>
            );
          })}
        </div>
        {authed && (
          <button type="button" className={link} onClick={() => { setSent(null); setMode(mode === 'reply' ? null : 'reply'); }}>{C.reply}</button>
        )}
        {authed && (
          <button type="button" className={link} onClick={() => setMode(mode === 'report' ? null : 'report')}>{C.report}</button>
        )}
        {authed && own.has(c.id) && (
          <button type="button" className={link} onClick={() => setMode(mode === 'delete' ? null : 'delete')}>{C.delete}</button>
        )}
      </div>
      {likeError?.id === c.id && <p role="alert" className={`m-0 ${ui.error}`}>{likeError.text}</p>}
      {sent && <p role="status" className="m-0 text-sm text-stone-700">{sent}</p>}
      {mode === 'reply' && (
        <Composer slug={slug} parentId={rootId} initial={isReply ? `@${c.author} ` : ''} onCancel={() => setMode(null)} onDone={(st) => { setMode(null); setSent(st === 'PENDING' ? C.pending : C.posted); onPosted(st, true); }} />
      )}
      {mode === 'report' && <ReportForm id={c.id} onClose={() => setMode(null)} />}
      {mode === 'delete' && (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-sm text-stone-800">{C.deleteConfirm}</p>
          {delError && <p role="alert" className={`m-0 ${ui.error}`}>{delError}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={ui.btnPrimary} disabled={delBusy} aria-busy={delBusy} onClick={confirmDelete}>{C.deleteYes}</button>
            <button type="button" className={ui.btnSecondary} onClick={() => setMode(null)}>{C.cancel}</button>
          </div>
        </div>
      )}
      {c.replies.length > 0 && (
        <div className="mt-2 flex flex-col gap-3 border-l-2 border-stone-200 pl-3">
          {shown.map((r) => (
            <CommentRow key={r.id} c={r} slug={slug} authed={authed} rootId={rootId} isReply mineOf={mineOf} own={own} onReact={onReact} onPosted={onPosted} onDeleted={onDeleted} likeError={likeError} />
          ))}
          {hidden > 0 && (
            <button type="button" className={`${link} self-start`} onClick={() => setAllReplies(true)}>{C.moreReplies(hidden)}</button>
          )}
          {allReplies && c.replies.length > REPLIES_SHOWN && (
            <button type="button" className={`${link} self-start`} onClick={() => setAllReplies(false)}>{C.hideReplies}</button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Khối bình luận cuối bài Cẩm nang. Chạy hoàn toàn ở trình duyệt (trang bài là ISR, bình luận đổi liên tục): HTML máy chủ không chứa bình luận nên
 * bình luận rác không vào chỉ mục tìm kiếm. Chữ bình luận vẽ bằng chữ thuần (React thoát ký tự), không bao giờ là HTML. API trả 404 (cờ
 * articles.comments_enabled tắt) thì không vẽ gì. Khách chưa đăng nhập chỉ đọc; ghi cần tài khoản thật (API chặn phiên khách vãng lai).
 */
export function ArticleComments({ slug }: { slug: string }) {
  const phase = useAuthPhase();
  const authed = phase === 'authenticated';
  const qc = useQueryClient();
  const commentsOn = useArticleCommentsEnabled();
  const [sort, setSort] = useState<CommentSort>('new');
  const [notice, setNotice] = useState<Notice>(null);
  const [reacted, setReacted] = useState<Record<string, CommentReaction | null>>({});
  const [likeError, setLikeError] = useState<{ id: string; text: string } | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());

  const listQ = useInfiniteQuery({
    queryKey: ['article-comments', slug, sort],
    queryFn: ({ pageParam }) => fetchComments(coreHttp, slug, { sort, page: pageParam }),
    enabled: commentsOn,
    initialPageParam: 1,
    getNextPageParam: (last: CommentPage | null, all) => {
      if (!last) return undefined;
      const loaded = all.reduce((n, p) => n + (p?.items.length ?? 0), 0);
      return loaded < last.topTotal && last.items.length > 0 ? all.length + 1 : undefined;
    },
    staleTime: STALE_MS,
    retry: false,
  });
  const mineQ = useQuery({ queryKey: ['article-comments-mine', slug], queryFn: () => fetchMyLikes(coreHttp, slug), enabled: authed && !!listQ.data?.pages[0], staleTime: STALE_MS, retry: false });

  // Chưa có dữ liệu (đang tải, hoặc lỗi ở lần đầu): không vẽ gì. Cờ tắt mà API lỗi 5xx/mất mạng không được làm lộ khối; chỉ khi đã tải được một lần mới biết tính năng đang bật.
  if (!listQ.data) return null;
  const first = listQ.data.pages[0];
  if (!first) return null;

  const seen = new Set<string>();
  const items = listQ.data.pages
    .flatMap((p) => p?.items ?? [])
    .filter((c) => (seen.has(c.id) || removed.has(c.id) ? false : (seen.add(c.id), true)))
    .map((c) => ({ ...c, replies: c.replies.filter((x) => !removed.has(x.id)) }));
  const ownSet = new Set(mineQ.data?.own ?? []);
  const serverMine = (id: string): CommentReaction | null => mineQ.data?.reactions?.[id] ?? (mineQ.data?.liked.includes(id) ? 'like' : null);
  const mineOf = (id: string) => ({ server: serverMine(id), now: id in reacted ? (reacted[id] ?? null) : serverMine(id) });

  const refresh = () => {
    setReacted({});
    void qc.invalidateQueries({ queryKey: ['article-comments-mine', slug] });
    void qc.invalidateQueries({ queryKey: ['article-comments', slug] });
    void qc.invalidateQueries({ queryKey: ['article-comments-counts'] });
  };
  const onPosted = (status: 'PUBLISHED' | 'PENDING', inline = false) => {
    setNotice(inline ? null : { kind: 'ok', text: status === 'PENDING' ? C.pending : C.posted });
    // Bình luận vừa gửi phải vào danh sách "của tôi" ngay, nếu không nút Xoá chỉ hiện sau khi trang lấy lại dữ liệu.
    void qc.invalidateQueries({ queryKey: ['article-comments-mine', slug] });
    refresh();
  };
  const onDeleted = (id: string) => {
    setRemoved((s) => new Set(s).add(id));
    qc.setQueriesData<Record<string, number>>({ queryKey: ['article-comments-counts'] }, (old) => (old && typeof old[slug] === 'number' ? { ...old, [slug]: Math.max(0, old[slug] - 1) } : old));
    setNotice({ kind: 'ok', text: C.deleted });
    void qc.invalidateQueries({ queryKey: ['article-comments-mine', slug] });
    refresh();
  };
  const onReact = async (id: string, kind: CommentReaction) => {
    setLikeError(null);
    const cur = mineOf(id).now;
    try {
      // Chạm lại đúng cảm xúc đang chọn = bỏ; chạm loại khác = đổi loại.
      const r = await setCommentLike(coreHttp, id, cur !== kind, kind === 'like' ? undefined : kind);
      setReacted((m) => ({ ...m, [id]: r.liked ? (r.kind ?? kind) : null }));
    } catch (e) {
      setLikeError({ id, text: actionErrorText(e) });
    }
  };

  return (
    <section id="binh-luan" aria-label={C.title} className="mt-10" data-testid="article-comments">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={`m-0 ${ui.blockTitle}`}>
          {C.title}
          {first.total > 0 ? ` · ${first.total.toLocaleString('vi-VN')}` : ''}
        </h2>
        {first.total > 1 && (
          <div role="group" aria-label={C.sortLabel} className="flex gap-1.5">
            {(['new', 'top'] as const).map((s) => (
              <button key={s} type="button" aria-pressed={sort === s} className={`${ui.btnSecondary} ${sort === s ? 'bg-stone-100' : ''}`} onClick={() => setSort(s)}>
                {s === 'new' ? C.sortNew : C.sortTop}
              </button>
            ))}
          </div>
        )}
      </div>

      <div id="article-comment-form" className="mt-3">
        {authed ? (
          <Composer slug={slug} onDone={onPosted} />
        ) : phase === 'guest' ? (
          <p className="m-0 text-sm text-stone-700">
            {C.loginPrompt}{' '}
            <Link href={loginHref(articlePath(slug))} className="font-semibold underline">{C.loginLink}</Link>
          </p>
        ) : null}
      </div>
      {notice && <p role="status" className="mt-2 text-sm text-stone-700">{notice.text}</p>}

      {items.length === 0 ? (
        <p className="mt-4 text-sm text-stone-600">{C.empty}</p>
      ) : (
        <div className="mt-4 flex flex-col gap-5">
          {items.map((c) => (
            <CommentRow key={c.id} c={c} slug={slug} authed={authed} rootId={c.id} mineOf={mineOf} own={ownSet} onReact={onReact} onPosted={onPosted} onDeleted={onDeleted} likeError={likeError} />
          ))}
        </div>
      )}
      {listQ.isError && (
        <div className="mt-3">
          <p className={`m-0 ${ui.error}`}>{C.loadError}</p>
          <button type="button" className={ui.btnText} onClick={() => (listQ.hasNextPage ? listQ.fetchNextPage() : listQ.refetch())}>{C.retry}</button>
        </div>
      )}
      {listQ.hasNextPage && !listQ.isError && (
        <button type="button" className={`mt-4 ${ui.btnSecondary}`} disabled={listQ.isFetchingNextPage} onClick={() => listQ.fetchNextPage()}>
          {C.loadMore}
        </button>
      )}
    </section>
  );
}

export const COMMENT_BODY_LIMIT = COMMENT_MAX_LENGTH;
