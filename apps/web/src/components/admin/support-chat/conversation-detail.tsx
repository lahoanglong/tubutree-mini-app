'use client';

import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { useCallback, useEffect, useRef, useState } from 'react';
import { skipToken, useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  blockSupportConversation,
  getSupportConversation,
  replySupportConversation,
  resendSupportForward,
  unblockSupportConversation,
  type SupportAdminMessage,
  type SupportForwardStatus,
} from '@/lib/admin-client';
import { formatDateTime } from '@/lib/format-date';
import type { Tone } from '@/lib/recycling';
import { useConfirm } from '../confirm-dialog';
import { BTN_DANGER_OUTLINE, BTN_PRIMARY, BTN_SECONDARY, BTN_XS_SECONDARY, INPUT_CLASS, LoadError, ToneBadge } from '../ui';
import { CONVERSATIONS_KEY } from './conversation-list';
import { QuickReplyPicker } from './quick-reply-picker';
import { actionErrorText } from '@/lib/admin-error-text';
import { useOptionalAuth } from '@/lib/auth-context';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';

const BUSY_CLASS = 'aria-disabled:opacity-60';

const REPLY_MAX = 1000;
const FORWARD_VIEW: Record<SupportForwardStatus, { tone: Tone; text: string }> = {
  PENDING: { tone: 'info', text: 'Đang chuyển' },
  SENT: { tone: 'success', text: 'Đã chuyển vào Zalo' },
  FAILED: { tone: 'danger', text: 'Chuyển lỗi' },
  UNKNOWN: { tone: 'warning', text: 'Chưa rõ kết quả' },
};
const SOURCE_LABEL: Record<string, string> = { ZALO: 'Zalo', ADMIN: 'Admin' };

const errText = (e: unknown, fallback: string) => (e instanceof Error ? actionErrorText(e) : fallback);

function senderLabel(m: SupportAdminMessage): string {
  if (m.sender === 'CUSTOMER') return 'Khách';
  if (m.sender === 'SYSTEM') return 'Hệ thống';
  return m.staffName ?? (SOURCE_LABEL[m.source] ?? 'Nhân viên');
}

const isHttpUrl = (u: string) => /^https?:\/\//i.test(u);
const CONTEXT_LINK = 'underline decoration-dotted underline-offset-2 hover:text-forest-700';

/**
 * Chèn mẫu vào chỗ con trỏ đang đứng trong ô trả lời (bấm nút mẫu làm ô mất focus nhưng selectionStart/End vẫn giữ).
 * Ô trống thì thay luôn; chèn giữa chữ thì tách bằng xuống dòng để mẫu không dính vào câu đang gõ.
 */
export function insertTemplate(current: string, template: string, start: number, end: number): { text: string; caret: number } {
  if (!current.trim()) return { text: template, caret: template.length };
  const s = Math.max(0, Math.min(start, current.length));
  const e = Math.max(s, Math.min(end, current.length));
  const before = current.slice(0, s);
  const after = current.slice(e);
  const lead = before && !before.endsWith('\n') ? '\n' : '';
  const trail = after && !after.startsWith('\n') ? '\n' : '';
  const text = `${before}${lead}${template}${trail}${after}`;
  return { text, caret: before.length + lead.length + template.length };
}

const DRAFT_KEY = 'support-reply-draft';
const DRAFT_KEEP_MS = 30 * 60_000;

/** Phần trong ô chưa nằm trong tin `sent`: đúng tin đó thì hết, gõ tiếp ở dòng dưới thì chỉ còn dòng dưới, sửa khác đi thì giữ cả. */
function unsentPart(text: string, sent: string): string {
  const t = text.trim();
  if (t === sent) return '';
  return t.startsWith(`${sent}\n`) ? t.slice(sent.length + 1) : text;
}

/**
 * Toàn bộ tin của một hội thoại kèm người trả lời, trạng thái chuyển vào Zalo, ô trả lời (có bộ chọn mẫu), chặn/bỏ chặn.
 * `onOpenUser`: bấm tên/SĐT khách mở hồ sơ khách; `onOpenOrder`: bấm mã đơn trong ngữ cảnh tin mở dòng đơn ở tab Đơn hàng.
 */
export function ConversationDetail({ id, onOpenUser, onOpenOrder }: { id: string; onOpenUser?: (userId: string) => void; onOpenOrder?: (code: string) => void }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  // Nháp giữ trong bộ nhớ của trang: sang Cấu hình nối lại Zalo hay xem hội thoại khác rồi quay về thì chữ gõ dở còn nguyên.
  // Khoá theo cả nhân viên, chốt lúc mở: lệnh gửi có thể báo hỏng sau khi đã đăng xuất, người đăng nhập kế tiếp không được thấy chữ của người trước.
  const staffId = useOptionalAuth()?.user?.id ?? '';
  const [draftKey] = useState(() => [DRAFT_KEY, staffId, id] as const);
  const [reply, setReply] = useState(() => {
    qc.setQueryDefaults([DRAFT_KEY], { gcTime: DRAFT_KEEP_MS });
    return qc.getQueryData<string>(draftKey) ?? '';
  });
  // Bỏ mục cũ rồi mới ghi: `setQueryData` trên mục đã có không tính lại `gcTime`, hạn giữ sẽ chạy từ lúc mở hội thoại thay vì từ lần gõ cuối.
  const keepDraft = useCallback(
    (text: string) => {
      qc.removeQueries({ queryKey: draftKey, exact: true });
      qc.setQueryData(draftKey, text);
    },
    [qc, draftKey],
  );
  // Tin đang gửi từ ô này: nháp chỉ giữ phần gõ thêm, vì tin đã tới khách mà ô còn chữ cũ là dễ gửi hai lần.
  const [outgoing, setOutgoing] = useState<string | null>(null);
  useEffect(() => {
    keepDraft(outgoing === null ? reply : unsentPart(reply, outgoing));
  }, [keepDraft, reply, outgoing]);
  // Lệnh gửi và lời báo hỏng nằm ở bộ nhớ chung, không ở state: rời hội thoại rồi quay lại là component mới, vẫn phải biết tin trước đang gửi hay đã hỏng.
  const sendKey = [...draftKey, 'send'];
  const failureKey = [...draftKey, 'failure'];
  const isSending = useIsMutating({ mutationKey: sendKey }) > 0;
  const { data: sendFailure } = useQuery<string | null>({ queryKey: failureKey, queryFn: skipToken });
  useEffect(() => {
    if (sendFailure) setReply((cur) => (cur.trim() ? cur : (qc.getQueryData<string>(draftKey) ?? '')));
  }, [qc, draftKey, sendFailure]);
  const [error, setError] = useState<string | null>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const detailQ = useQuery({ queryKey: ['admin-support-conversation', id], queryFn: () => getSupportConversation(id), refetchInterval: 10_000 });
  const d = detailQ.data;

  const resending = useRef(false);
  const blocking = useRef(false);
  const reload = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-support-conversation', id] }),
      qc.invalidateQueries({ queryKey: [CONVERSATIONS_KEY] }),
    ]);
  const send = useMutation({
    mutationKey: sendKey,
    mutationFn: (body: string) => replySupportConversation(id, body),
    meta: { skipAdminInvalidate: true },
    onSuccess: (_r, body) => {
      setReply((cur) => unsentPart(cur, body));
      setOutgoing(null);
      return settleWithin(reload());
    },
    // Nội dung do nhân viên gõ: 400 (chỉ có ký tự vô hình, quá 1000 ký tự) là lỗi nhập, hiện tại ô và giữ chữ để sửa; tải lại hội thoại không giúp gì.
    onError: (e, body) => {
      const message = errText(e, 'Không gửi được trả lời.');
      // Ô đang có tin khác thì không chèn đè: tin hỏng ghi ngay trong dòng lỗi để chép lại.
      const typedMore = !!qc.getQueryData<string>(draftKey)?.trim();
      if (!typedMore) keepDraft(body);
      qc.setQueryData(failureKey, typedMore ? `${message} Tin chưa gửi: “${body}”` : message);
      setReply((cur) => (cur.trim() ? cur : body));
      setOutgoing(null);
      return reloadWhenStale(e, reload, true);
    },
  });
  const resend = useMutation({
    mutationFn: resendSupportForward,
    // reload() làm mới hội thoại và danh sách; gửi lại còn đổi số "chưa chuyển vào Zalo" (hộp việc) và số chờ trả lời của thẻ cầu nối.
    meta: { adminInvalidate: ['admin-ops-inbox', 'admin-support-bridge'] },
    onSuccess: (r) => {
      if (r.status !== 'SENT') setError(`Gửi lại chưa thành công (${FORWARD_VIEW[r.status].text}${r.lastError ? `: ${r.lastError}` : ''}).`);
      return settleWithin(reload());
    },
    // Mọi lỗi đều tải lại (không chỉ 400/404/409): trạng thái chuyển của tin có thể đã đổi dù lệnh gửi lại hỏng.
    onError: (e) => {
      setError(errText(e, 'Không gửi lại được.'));
      return settleWithin(reload());
    },
    onSettled: () => {
      resending.current = false;
    },
  });
  const block = useMutation({
    mutationFn: (blocked: boolean) => (blocked ? unblockSupportConversation(id) : blockSupportConversation(id)),
    // Chặn đổi cả số "chưa chuyển vào Zalo" (loại hội thoại đã chặn) và số chờ của thẻ cầu nối, ngoài hội thoại và danh sách do reload() lo.
    meta: { adminInvalidate: ['admin-ops-inbox', 'admin-support-bridge'] },
    onSuccess: () => settleWithin(reload()),
    onError: (e) => {
      setError(errText(e, 'Không đổi được trạng thái chặn.'));
      return reloadWhenStale(e, reload);
    },
    onSettled: () => {
      blocking.current = false;
    },
  });
  const doBlock = (blocked: boolean) => {
    if (blocking.current) return;
    blocking.current = true;
    block.mutate(blocked);
  };

  const onBlock = async () => {
    if (blocking.current) return;
    setError(null);
    const ok = await confirm({
      title: 'Chặn chat của khách này?',
      message: 'Khách vẫn đọc được lịch sử nhưng không gửi được tin mới, và tin của họ không vào nhóm Zalo. Bỏ chặn bất cứ lúc nào.',
      confirmLabel: 'Chặn chat',
      tone: 'danger',
    });
    if (ok) doBlock(false);
  };

  const pickTemplate = (template: string) => {
    const ta = replyRef.current;
    const next = insertTemplate(reply, template, ta?.selectionStart ?? reply.length, ta?.selectionEnd ?? reply.length);
    if (next.text.length > REPLY_MAX) {
      setError(`Chèn mẫu này thì trả lời dài ${next.text.length}/${REPLY_MAX} ký tự. Bớt chữ đang gõ hoặc chọn mẫu ngắn hơn.`);
      return;
    }
    setError(null);
    setReply(next.text);
    requestAnimationFrame(() => {
      const el = replyRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
  };

  if (detailQ.isLoading) return <p className="text-sm text-stone-500">Đang tải…</p>;
  if (!d) return <LoadError onRetry={() => detailQ.refetch({ cancelRefetch: false })} retrying={detailQ.isFetching}>Không tải được hội thoại.</LoadError>;

  const firstOfForward = new Set<string>();
  const resendShownFor = (m: SupportAdminMessage) => {
    if (!m.forward?.resendable || firstOfForward.has(m.forward.id)) return false;
    firstOfForward.add(m.forward.id);
    return true;
  };

  return (
    <section aria-labelledby="detail-h" className="min-w-0 space-y-3">
      <div data-detail-head className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="detail-h" className="font-display text-lg font-semibold text-stone-900">
            #{d.code} ·{' '}
            {onOpenUser ? (
              <button type="button" data-open-user className={CONTEXT_LINK} onClick={() => onOpenUser(d.user.id)}>
                {d.user.fullName ?? 'Khách'}
              </button>
            ) : (
              (d.user.fullName ?? 'Khách')
            )}
          </h2>
          {onOpenUser ? (
            <button type="button" className={`text-xs text-stone-600 ${CONTEXT_LINK}`} aria-label={`Mở hồ sơ khách ${d.user.phone ?? ''}`.trim()} onClick={() => onOpenUser(d.user.id)}>
              {d.user.phone ?? 'Chưa có SĐT'} · Hồ sơ khách
            </button>
          ) : (
            <p className="text-xs text-stone-600">{d.user.phone ?? 'Chưa có SĐT'}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {d.blocked && <ToneBadge tone="danger">Đã chặn</ToneBadge>}
          {d.blocked ? (
            <button type="button" className={`${BTN_SECONDARY} ${BUSY_CLASS}`} aria-busy={block.isPending || undefined} aria-disabled={block.isPending || undefined} onClick={() => doBlock(true)}>
              Bỏ chặn
            </button>
          ) : (
            <button type="button" className={`${BTN_DANGER_OUTLINE} ${BUSY_CLASS}`} aria-busy={block.isPending || undefined} aria-disabled={block.isPending || undefined} onClick={() => void onBlock()}>
              Chặn chat
            </button>
          )}
        </div>
      </div>
      {detailQ.isError && (
        <p data-refresh-error role="alert" className="text-xs text-danger-fg">
          Không làm mới được hội thoại.
        </p>
      )}
      {d.truncated && <p className="text-xs text-stone-500">Chỉ hiện 500 tin gần nhất.</p>}
      <ol className="max-h-[60vh] space-y-2 overflow-y-auto rounded-card border border-stone-200 bg-stone-50 p-3" tabIndex={0} aria-label="Tin trong hội thoại">
        {d.messages.map((m) => (
          <li key={m.id} data-msg={m.id} className={`flex ${m.sender === 'CUSTOMER' ? 'justify-start' : 'justify-end'}`}>
            <div className={`max-w-[85%] rounded-card px-3 py-2 text-sm ${m.sender === 'CUSTOMER' ? 'bg-stone-0 text-stone-900' : 'bg-forest-100 text-stone-900'}`}>
              <p className="text-[11px] text-stone-500">
                {senderLabel(m)}
                {m.sender === 'STAFF' && m.staffName && SOURCE_LABEL[m.source] ? ` · ${SOURCE_LABEL[m.source]}` : ''} · {formatDateTime(m.createdAt)}
              </p>
              {m.context && (
                <p data-msg-context className="text-[11px] text-stone-500">
                  {m.context.orderCode &&
                    (onOpenOrder ? (
                      <button type="button" data-open-order={m.context.orderCode} className={CONTEXT_LINK} onClick={() => onOpenOrder(m.context!.orderCode!)}>
                        Đơn {m.context.orderCode}
                      </button>
                    ) : (
                      `Đơn ${m.context.orderCode}`
                    ))}
                  {m.context.orderCode && m.context.productSlug ? ' · ' : ''}
                  {m.context.productSlug && (
                    <a href={`/san-pham/${encodeURIComponent(m.context.productSlug)}`} target="_blank" rel="noopener noreferrer" className={CONTEXT_LINK}>
                      Sản phẩm {m.context.productSlug}
                    </a>
                  )}
                </p>
              )}
              {m.body && <p className={`whitespace-pre-wrap break-words ${m.recalledAt ? 'line-through opacity-60' : ''}`}>{m.body}</p>}
              {m.imageUrl &&
                (isHttpUrl(m.imageUrl) ? (
                  // eslint-disable-next-line @next/next/no-img-element -- ảnh từ khách hoặc Zalo, miền không cố định
                  <img src={m.imageUrl} alt={m.sender === 'CUSTOMER' ? 'Ảnh khách gửi' : 'Ảnh nhân viên gửi'} onError={hideBrokenImage} className="mt-1 max-h-48 rounded-control" />
                ) : (
                  <p className="text-[11px] text-stone-500">Ảnh không hiển thị được</p>
                ))}
              {m.recalledAt && <p className="text-[11px] text-stone-500">Đã thu hồi</p>}
              {m.forward && (
                <p data-forward={m.forward.status} className="mt-1 flex flex-wrap items-center gap-2">
                  <ToneBadge tone={FORWARD_VIEW[m.forward.status].tone}>{FORWARD_VIEW[m.forward.status].text}</ToneBadge>
                  {resendShownFor(m) && (
                    <button
                      type="button"
                      className={`${BTN_XS_SECONDARY} ${BUSY_CLASS}`}
                      aria-busy={resend.isPending || undefined}
                      aria-disabled={resend.isPending || undefined}
                      onClick={() => {
                        if (resending.current) return;
                        resending.current = true;
                        setError(null);
                        resend.mutate(m.forward!.id);
                      }}
                    >
                      {resend.isPending && resend.variables === m.forward.id ? 'Đang gửi…' : 'Gửi lại'}
                    </button>
                  )}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
      {error && (
        <p data-detail-error role="alert" className="text-xs text-danger-fg">
          {error}
        </p>
      )}
      {sendFailure && (
        <p data-detail-error role="alert" className="whitespace-pre-wrap break-words text-xs text-danger-fg">
          {sendFailure}
        </p>
      )}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const body = reply.trim();
          if (!body || qc.isMutating({ mutationKey: sendKey }) > 0) return;
          setOutgoing(body);
          qc.setQueryData(failureKey, null);
          setError(null);
          send.mutate(body);
        }}
      >
        <label className="block text-xs">
          <span className="font-medium text-stone-700">Trả lời khách (không gửi vào nhóm Zalo)</span>
          <textarea ref={replyRef} name="reply" rows={3} maxLength={REPLY_MAX} value={reply} onChange={(e) => setReply(e.target.value)} className={`mt-1 ${INPUT_CLASS}`} />
        </label>
        <QuickReplyPicker onPick={pickTemplate} />
        <button type="submit" className={`${BTN_PRIMARY} ${BUSY_CLASS}`} disabled={!reply.trim()} aria-busy={isSending || undefined} aria-disabled={isSending || undefined}>
          {isSending ? 'Đang gửi…' : 'Gửi trả lời'}
        </button>
      </form>
      {dialog}
    </section>
  );
}
