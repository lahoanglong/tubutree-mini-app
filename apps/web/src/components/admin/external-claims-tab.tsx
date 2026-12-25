'use client';

import { useEffect, useRef, useState } from 'react';
import { VOID_NOTICE_REASON_OPTIONS } from '@tubutree/shared-types';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  approveExternalClaim,
  attachExternalClaimAttempt,
  getConfig,
  getExternalClaim,
  keepExternalClaimPoints,
  listExternalClaimAttempts,
  listExternalClaims,
  nextPageParam,
  rejectExternalClaimAttempt,
  reverseExternalClaim,
  voidExternalClaim,
  type AdminExternalAttemptRow,
  type AdminExternalClaimRow,
  type AdminExternalClaimAttentionFilter,
  type ExternalClaimState,
} from '@/lib/admin-client';
import { useOpsInbox } from './use-ops-inbox';
import {
  ATTENTION_FILTER_LABEL,
  ATTENTION_PART_LABEL,
  ATTENTION_PART_ORDER,
  attentionPartView,
  EVENT_ACTION_LABEL,
  attachDialogMessage,
  ORDER_STATUS_LABEL,
  PHONE_STALE_LABEL,
  adminClaimErrorText,
  approveNeedsNote,
  approveNoteError,
  isNoteRequiredError,
  creditedOnClosedOrder,
  isIntroducer,
  ATTEMPT_RESULT_LABEL,
  CLAIM_SOURCE_LABEL,
  CLAIM_STATE_LABEL,
  PHONE_MATCH_LABEL,
  PHONE_MATCH_TONE,
  RECIPIENT_NAME_LABEL,
  RECIPIENT_NAME_TONE,
  CLAIM_STATE_ORDER,
  CLAIM_STATE_TONE,
  claimActions,
  type ClaimActor,
  type ExternalAttentionPart,
  groupThousands,
  WEAK_CONFIRM_HINT,
  WEAK_CONFIRM_LABEL,
} from '@/lib/external-claims';
import { configValue } from '@/lib/admin-config-forms';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { formatVnd } from '@/lib/shop-client';
import { useConfirm } from './confirm-dialog';
import { CONTEST_EVENT_LABEL, ExternalClaimContests } from './external-claim-contests';
import { ExternalClaimsNoPhoneBatch } from './external-claims-no-phone-batch';
import { ExternalClaimsStaleBatch } from './external-claims-stale-batch';
import { ExternalClaimsDailyFunnelCard } from './external-claims-daily-funnel-card';
import { ExternalClaimsFunnelCard } from './external-claims-funnel-card';
import { ExternalPointsReadinessCard } from './external-points-readiness-card';
import { ExternalInsertQrCard } from './external-insert-qr-card';
import { ExternalO2oSettingsCard } from './external-o2o-settings-card';
import { ExternalPhotoClaimsSection } from './external-photo-claims';
import { settleWithin } from '@/lib/settle-within';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { useDebounced } from './search-picker';
import { BTN_SECONDARY, BTN_XS_DANGER, BTN_XS_PRIMARY, BTN_XS_SECONDARY, DlRow, FIELD_XS, Notice, ToneBadge, chipClass, LoadError } from './ui';

type Who = ClaimActor;

/** Pill lọc nhanh claim `REVIEW` (đơn bị giữ: vượt ngưỡng tiền, lệch SĐT...). */
const REVIEW_PILL_LABEL = 'Đang kiểm duyệt';

/** Kết quả thao tác ở cấp danh sách: dòng có thể rời bộ lọc sau khi tải lại, lời báo đặt trong dòng sẽ mất theo. */
type Outcome = { ok: boolean; text: string } | null;
function OutcomeLine({ outcome, className = '' }: { outcome: Outcome; className?: string }) {
  if (!outcome) return null;
  return (
    <p role={outcome.ok ? 'status' : 'alert'} className={`text-xs ${outcome.ok ? 'text-success-fg' : 'text-danger-fg'} ${className}`}>
      {outcome.text}
    </p>
  );
}

/** Phần của thẻ Hôm nay cần mở sẵn; `n` đổi mỗi lần bấm thẻ để màn dựng lại với bộ lọc mới. */
export interface ExternalClaimsSeed {
  part: ExternalAttentionPart;
  n: number;
}

/**
 * Điểm Xanh cho đơn sàn khách tự nhập mã vận đơn. CSKH duyệt claim cần kiểm, huỷ (có lý do, có thể mở lại mã) và xử lý lần gửi
 * mã chưa ghép được; chỉ ADMIN đảo điểm đã cộng. KE_TOAN chỉ xem. SĐT luôn che.
 */
export function ExternalClaimsTab({ isAdmin, canAct, meId, seed }: Who & { seed?: ExternalClaimsSeed | null }) {
  const seeded = seed ? attentionPartView(seed.part) : null;
  const [state, setState] = useState<ExternalClaimState | ''>(seeded ? seeded.state : 'REVIEW');
  const [typed, setTyped] = useState('');
  const [attention, setAttention] = useState<AdminExternalClaimAttentionFilter | ''>(seeded ? seeded.attention : '');
  const attemptsRef = useRef<HTMLDivElement>(null);
  // Cùng khoá với thẻ Hôm nay nên dùng chung bộ nhớ đệm; chỉ CSKH và ADMIN có thẻ này.
  const inbox = useOpsInbox({ enabled: isAdmin || canAct, retry: false });
  const parts = inbox.data?.items.find((i) => i.key === 'externalPoints')?.parts;
  const openPart = (part: ExternalAttentionPart) => {
    const view = attentionPartView(part);
    if (!view) return attemptsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    setState(view.state);
    setAttention(view.attention);
    // Khối ảnh đơn ẩn khi ô tìm có chữ.
    if (part === 'photos') setTyped('');
  };
  const partActive = (part: ExternalAttentionPart) => {
    const view = attentionPartView(part);
    return view ? view.state === state && view.attention === attention : false;
  };
  const q = useDebounced(typed.trim(), 300);
  const claims = useInfiniteQuery({
    queryKey: ['admin-external-claims', state, q, attention],
    queryFn: ({ pageParam }) => listExternalClaims({ state: state || undefined, q: q || undefined, attention: attention || undefined }, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const rows = claims.data?.pages.flatMap((p) => p.data) ?? [];
  const total = claims.data?.pages[0]?.meta.total;
  const who = { isAdmin, canAct, meId };
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [setupOpened, setSetupOpened] = useState(false);
  // Chỉ admin đọc được cấu hình; nhân viên không thấy băng này.
  const flag = useQuery({ queryKey: ['admin-config', 'loyalty'], queryFn: () => getConfig('loyalty'), enabled: isAdmin });
  const flagOff = isAdmin && flag.isSuccess && configValue<unknown>(flag.data, 'loyalty.marketplace_claim_enabled', false) !== true;
  // Khối lần gửi mã nằm dưới danh sách yêu cầu và hàng chip: cuộn khi những phần đó đã tải xong, kẻo chúng đẩy khối xuống ngoài màn hình.
  const settled = !claims.isLoading && !inbox.isLoading && !flag.isLoading;
  // Số "Đang kiểm duyệt": hộp việc đếm đúng `state=REVIEW`; Kế toán không có hộp việc nên lấy tổng của danh sách khi đang xem đúng bộ lọc đó.
  const reviewActive = state === 'REVIEW' && !attention;
  const reviewCount = parts?.review ?? (reviewActive && !q && claims.isSuccess ? total : undefined);
  const openReview = () => {
    setState('REVIEW');
    setAttention('');
    setTyped('');
  };
  // Chờ duyệt đã có pill riêng ở đầu thanh lọc: hàng "Cần xử lý" chỉ còn các phần khác, khỏi hai nút cùng việc. Ảnh đơn hiện sẵn ở màn đó nên cũng ẩn chip khi đang đứng ở đó.
  const otherParts = ATTENTION_PART_ORDER.filter((p) => p !== 'review' && !(p === 'photos' && reviewActive) && (parts?.[p] ?? 0) > 0);
  const scrolledSeed = useRef<number | null>(null);
  useEffect(() => {
    if (seed?.part !== 'attempts' || !settled || scrolledSeed.current === seed.n) return;
    scrolledSeed.current = seed.n;
    attemptsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [seed, settled]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-stone-900">Tích điểm đơn sàn</h2>
        {total !== undefined && <span className="text-xs text-stone-500">{total} yêu cầu</span>}
      </div>
      {flagOff && <Notice tone="warning">Tính năng đang tắt với khách. Bật ở Bật/tắt tính năng.</Notice>}
      <ExternalPointsReadinessCard />
      <Notice>
        Khách nhập mã vận đơn đơn sàn trong Mini App để tích Điểm Xanh. Điểm chỉ được cộng khi đơn giao thành công và qua thời gian đối soát.
        Không ai xử lý được yêu cầu của chính mình, và người gắn đơn hoặc đưa yêu cầu vào chờ duyệt không tự duyệt được.
        {!canAct && ' Bạn chỉ có quyền xem.'}
      </Notice>
      <ExternalClaimsFunnelCard
        onShowWeak={() => {
          setState('');
          setTyped('');
          setAttention('weak_confirm');
        }}
      />
      <ExternalClaimsDailyFunnelCard />
      {isAdmin && (
        // Đóng sẵn, dựng thẻ từ lần mở đầu: tải tab không gọi /admin/config. Đã dựng thì giữ khi đóng lại, để chữ đang sửa và kết quả lưu
        // (kể cả "Đã lưu: … Chưa lưu: …") không mất.
        <details
          data-external-setup
          onToggle={(e) => {
            if ((e.currentTarget as HTMLDetailsElement).open) setSetupOpened(true);
          }}
          className="rounded-card border border-stone-200 bg-stone-0"
        >
          <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-medium text-stone-900 sm:min-h-[36px]">Cài đặt và thẻ in mã QR</summary>
          {setupOpened && (
            <div className="space-y-3 border-t border-stone-200 p-3">
              <ExternalO2oSettingsCard />
              <ExternalInsertQrCard />
            </div>
          )}
        </details>
      )}
      {parts && otherParts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Việc cần xử lý">
          <span className="text-xs font-medium text-stone-600">Cần xử lý:</span>
          {otherParts.map((p) => (
            <button key={p} type="button" data-attention-part={p} aria-pressed={partActive(p)} onClick={() => openPart(p)} className={chipClass(partActive(p))}>
              {ATTENTION_PART_LABEL[p]} ({parts[p]})
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-review-pill
          aria-pressed={reviewActive}
          onClick={openReview}
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold ${
            reviewActive ? 'border-warning-fg bg-warning-fg text-stone-0' : 'border-warning-fg bg-warning-bg text-warning-fg hover:bg-stone-0'
          }`}
        >
          {REVIEW_PILL_LABEL}
          {reviewCount !== undefined && (
            <span data-review-count className={`min-w-[1.5rem] rounded-full px-1.5 text-center text-xs tabular-nums ${reviewActive ? 'bg-stone-0 text-warning-fg' : 'bg-warning-fg text-stone-0'}`}>
              {reviewCount}
            </span>
          )}
        </button>
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Lọc theo trạng thái">
          {[...CLAIM_STATE_ORDER, ''].map((s) => (
            <button key={s || 'all'} type="button" role="tab" aria-selected={state === s} onClick={() => {
                setState(s as ExternalClaimState | '');
                setAttention('');
              }} className={chipClass(state === s)}>
              {s ? CLAIM_STATE_LABEL[s as ExternalClaimState] : 'Tất cả'}
            </button>
          ))}
        </div>
        <select
          aria-label="Lọc việc cần chú ý"
          value={attention}
          onChange={(e) => {
            const v = e.target.value as AdminExternalClaimAttentionFilter | '';
            setAttention(v);
            if (v) setState('');
          }}
          className={FIELD_XS}
        >
          <option value="">Mọi yêu cầu</option>
          {(Object.keys(ATTENTION_FILTER_LABEL) as AdminExternalClaimAttentionFilter[]).map((k) => (
            <option key={k} value={k}>{ATTENTION_FILTER_LABEL[k]}</option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Tìm yêu cầu tích điểm"
          placeholder="Mã vận đơn, mã đơn Pancake, mã yêu cầu hoặc SĐT đầy đủ"
          maxLength={100}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className={`${FIELD_XS} w-full sm:w-96`}
        />
      </div>
      {/* R52: đơn sàn chưa nối Pancake, khách gửi ảnh đơn: chờ duyệt cùng nhóm "Đang kiểm duyệt". */}
      {reviewActive && !q && <ExternalPhotoClaimsSection canAct={isAdmin || canAct} />}
      {(isAdmin || canAct) && state === 'REVIEW' && (
        <div className="flex flex-wrap items-start gap-2" data-batch-actions>
          <ExternalClaimsNoPhoneBatch />
          <ExternalClaimsStaleBatch />
        </div>
      )}
      {claims.isLoading && <p className="text-sm text-stone-500">Đang tải…</p>}
      {claims.isError && <LoadError onRetry={() => void claims.refetch()} retrying={claims.isFetching}>Không tải được danh sách yêu cầu.</LoadError>}
      {claims.isSuccess && rows.length === 0 && <p className="text-sm text-stone-500">Không có yêu cầu nào khớp.</p>}
      <OutcomeLine outcome={outcome} />
      <ul className="space-y-2">
        {rows.map((c) => (
          <ClaimRow key={c.id} claim={c} who={who} onOutcome={setOutcome} />
        ))}
      </ul>
      {claims.hasNextPage && (
        <div className="text-center">
          <button type="button" onClick={() => void claims.fetchNextPage()} disabled={claims.isFetchingNextPage} className={BTN_SECONDARY}>
            {claims.isFetchingNextPage ? 'Đang tải…' : 'Tải thêm'}
          </button>
        </div>
      )}
      <div ref={attemptsRef} className="scroll-mt-20 lg:scroll-mt-4">
        <AttemptsSection who={who} />
      </div>
    </div>
  );
}

type ClaimJob = {
  kind: 'approve' | 'void' | 'voidReopen' | 'keep' | 'reverse';
  run: () => Promise<string | null>;
  /** Máy chủ vẫn đòi ghi chú (400 NOTE_REQUIRED): mở lại hộp ghi chú thay vì báo lỗi. */
  onNoteRequired?: (e: unknown) => void;
};

function ClaimRow({ claim: c, who, onOutcome }: { claim: AdminExternalClaimRow; who: Who; onOutcome: (o: Outcome) => void }) {
  const qc = useQueryClient();
  const { confirm, ask, askWithChoice, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const detail = useQuery({ queryKey: ['admin-external-claim', c.id], queryFn: () => getExternalClaim(c.id), enabled: open });
  const row = detail.data ?? c;
  const acts = claimActions(c, who);
  const blockedApprove = acts.approve && isIntroducer(detail.data?.events ?? [], who.meId);

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-external-claims'] }),
      qc.invalidateQueries({ queryKey: ['admin-external-claim', c.id] }),
      qc.invalidateQueries({ queryKey: ['admin-ops-inbox'] }),
    ]);
  // Một khoá cho cả dòng, giữ tới khi danh sách tải lại xong (tối đa 4 giây): nhả sớm thì nút còn hiện với trạng thái cũ. Khác quy tắc chung (chỉ 400/404/409 mới
  // CHỜ tải lại): lỗi nào cũng chờ tải lại xong rồi mới nhả khoá vì lệnh có thể đã ghi trước khi lỗi mạng/5xx về; danh sách giữ dữ liệu cũ nếu lần tải lại hỏng.
  // Trên production MutationCache vẫn làm cũ khoá admin-* ở mọi lỗi, nhưng không chờ.
  const mut = useLockedMutation({
    mutationFn: (job: ClaimJob) => job.run(),
    onSuccess: (msg) => {
      onOutcome(msg === null ? null : { ok: true, text: msg });
      return settleWithin(refresh());
    },
    onError: (e, job) => {
      if (job.onNoteRequired && isNoteRequiredError(e)) {
        onOutcome(null);
        void refresh();
        job.onNoteRequired(e);
        return;
      }
      onOutcome({ ok: false, text: adminClaimErrorText(e) });
      return settleWithin(refresh());
    },
  });
  const acting = (kind: ClaimJob['kind']) => mut.isPending && mut.variables?.kind === kind;

  const approveWithNote = async (initial = '', error?: string): Promise<void> => {
    const note = await ask({
      title: 'Duyệt yêu cầu: SĐT xác minh đã cũ',
      message: `Mốc xác minh SĐT của thành viên đã cũ nên chưa chắc số vẫn của người đó. Hãy kiểm người nhận (ví dụ gọi xác nhận) rồi ghi lại cách bạn đã xác nhận cho mã ${c.maskedCode}. Không ghi số điện thoại đầy đủ vào ghi chú. Điểm được tính lại theo tiền hàng mới nhất của đơn.`,
      confirmLabel: 'Duyệt',
      input: { label: 'Ghi chú (đã xác nhận người nhận bằng cách nào)', maxLength: 300, required: true, validate: approveNoteError, initial, error },
    });
    if (!note) return;
    // Máy chủ vẫn đòi ghi chú (luật lệch hoặc mốc vừa đổi): mở lại hộp với lỗi ngay trong hộp, giữ nội dung đã gõ.
    mut.mutate({
      kind: 'approve',
      run: async () => (await approveExternalClaim(c.id, note), 'Đã duyệt, điểm đang chờ cộng.'),
      onNoteRequired: (e) => void approveWithNote(note, adminClaimErrorText(e)),
    });
  };
  const approve = async () => {
    if (mut.isPending) return;
    if (approveNeedsNote(row)) return approveWithNote();
    const ok = await confirm({
      title: 'Duyệt yêu cầu tích điểm',
      message: `Duyệt mã ${c.maskedCode}? Điểm được tính lại theo tiền hàng mới nhất của đơn và sẽ cộng cho khách sau khi đơn giao đủ thời gian đối soát.`,
      confirmLabel: 'Duyệt',
    });
    if (!ok) return;
    // Dữ liệu danh sách có thể cũ (mốc xác minh vừa hết hạn): API đòi ghi chú thì mở ngay hộp ghi chú cho đúng claim này.
    mut.mutate({
      kind: 'approve',
      run: async () => (await approveExternalClaim(c.id), 'Đã duyệt, điểm đang chờ cộng.'),
      onNoteRequired: () => void approveWithNote(),
    });
  };
  const voidIt = async (reopen: boolean) => {
    if (mut.isPending) return;
    const answer = await askWithChoice({
      title: reopen ? 'Huỷ và mở lại mã' : 'Huỷ yêu cầu tích điểm',
      message: reopen
        ? `Huỷ yêu cầu ${c.maskedCode} và mở lại mã: khách (hoặc người khác) có thể nhập lại mã này. Khách nhận thông báo điểm không được cộng.`
        : `Huỷ yêu cầu ${c.maskedCode}: điểm chờ không được cộng và mã này bị chặn nhập lại. Khách nhận thông báo điểm không được cộng.`,
      confirmLabel: reopen ? 'Huỷ và mở lại mã' : 'Huỷ yêu cầu',
      cancelLabel: 'Đóng',
      tone: 'danger',
      select: {
        label: 'Lý do báo khách',
        emptyLabel: 'Khác (báo chung: đơn chưa đủ điều kiện tích điểm)',
        options: VOID_NOTICE_REASON_OPTIONS.map((o) => ({ value: o.key, label: o.label })),
        hint: 'Khách chỉ đọc lý do chọn ở đây. Chữ bạn ghi bên dưới chỉ để nhật ký nội bộ.',
      },
      input: { label: 'Ghi chú nội bộ (khách không thấy)', maxLength: 300, required: true },
    });
    if (answer) {
      const { text: reason, choice } = answer;
      const noticeReason = VOID_NOTICE_REASON_OPTIONS.find((o) => o.key === choice)?.key;
      mut.mutate({
        kind: reopen ? 'voidReopen' : 'void',
        run: async () => (await voidExternalClaim(c.id, reason, reopen, noticeReason), reopen ? 'Đã huỷ và mở lại mã.' : 'Đã huỷ yêu cầu.'),
      });
    }
  };
  const reverse = async () => {
    if (mut.isPending) return;
    const reason = await ask({
      title: 'Đảo điểm đã cộng',
      message: `Thu hồi Điểm Xanh đã cộng cho mã ${c.maskedCode}. Số điểm thực thu hồi là nhỏ nhất của điểm đã cộng, phần còn thu hồi được của lô điểm và số dư hiện tại của khách. Không hoàn tác được.`,
      confirmLabel: 'Đảo điểm',
      tone: 'danger',
      input: { label: 'Lý do', maxLength: 300, required: true },
    });
    if (reason) mut.mutate({ kind: 'reverse', run: async () => `Đã thu hồi ${groupThousands((await reverseExternalClaim(c.id, reason)).reversedPoints)} điểm.` });
  };

  const keep = async () => {
    if (mut.isPending) return;
    const note = await ask({
      title: 'Giữ điểm, gỡ cờ',
      message: `Đơn của mã ${c.maskedCode} bị hoàn một phần. Giữ nguyên Điểm Xanh đã cộng và gỡ cờ "Cần xử lý" (không thu hồi một phần). Ghi lại để đối soát.`,
      confirmLabel: 'Giữ điểm',
      input: { label: 'Ghi chú (vì sao giữ điểm)', maxLength: 300, required: true },
    });
    if (note) mut.mutate({ kind: 'keep', run: async () => (await keepExternalClaimPoints(c.id, note), 'Đã giữ điểm và gỡ cờ.') });
  };

  const anyAction = acts.approve || acts.void || acts.voidAndReopen || acts.reverse || acts.keepPoints;
  return (
    <li data-external-claim={c.id} className="rounded-card border border-stone-200 bg-stone-0 p-3 text-sm tabular-nums">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="min-w-0 break-all font-mono text-xs font-medium text-stone-900">{c.maskedCode}</span>
        <span className="flex shrink-0 flex-wrap gap-1">
          <ToneBadge tone="info">{c.channel ? `${CLAIM_SOURCE_LABEL[c.source]} · ${c.channel}` : CLAIM_SOURCE_LABEL[c.source]}</ToneBadge>
          <ToneBadge tone={CLAIM_STATE_TONE[c.state]}>{CLAIM_STATE_LABEL[c.state]}</ToneBadge>
          {creditedOnClosedOrder(c) && <ToneBadge tone="danger">Đã cộng, đơn đã đóng: cần đảo điểm</ToneBadge>}
          {c.weakPhoneConfirm && (
            <span data-weak-confirm title={WEAK_CONFIRM_HINT}>
              <ToneBadge tone="warning">{WEAK_CONFIRM_LABEL}</ToneBadge>
            </span>
          )}
        </span>
      </div>
      <dl className="mt-1 grid grid-cols-1 gap-x-4 gap-y-0.5 text-xs text-stone-600 sm:grid-cols-2">
        <DlRow label="Khách">{c.userName ?? '—'} · {c.userPhoneMasked ?? 'không có SĐT'}</DlRow>
        <DlRow label="SĐT trên đơn">
          {c.orderPhoneMasked ?? 'không có hoặc bị che'}
          {c.phoneMatch && (
            <span data-phone-match={c.phoneMatch} className="ml-1 inline-block align-middle">
              <ToneBadge tone={PHONE_MATCH_TONE[c.phoneMatch]}>{PHONE_MATCH_LABEL[c.phoneMatch]}</ToneBadge>
            </span>
          )}
        </DlRow>
        <DlRow label="Tiền hàng">{c.goodsValue === null ? 'chưa tính được' : formatVnd(c.goodsValue)}</DlRow>
        <DlRow label="Điểm">{c.points > 0 ? `${groupThousands(c.points)} điểm` : 'chưa tính được'}</DlRow>
        <DlRow label="Trạng thái đơn">{ORDER_STATUS_LABEL[c.orderStatus] ?? c.orderStatus}</DlRow>
        <DlRow label="Gửi lúc">{formatDateTime(c.createdAt)}</DlRow>
        {c.userId && (c.kind === 'PHONE' || row.memberCreatedAt) && (
          <div className="sm:col-span-2" data-member-info>
            <dt className="inline">{c.kind === 'PHONE' ? 'Người nhận: ' : 'Thành viên: '}</dt>
            <dd className="inline">
              SĐT xác minh {row.memberPhoneVerifiedAt ? `lúc ${formatDateTime(row.memberPhoneVerifiedAt)}` : 'chưa từng'} · tài khoản tạo{' '}
              {row.memberCreatedAt ? formatDate(row.memberCreatedAt) : '—'} · {row.memberDeliveredAppOrders ?? 0} đơn app đã giao
              {c.kind === 'SCAN' && row.memberCreditedMarketplaceClaims != null && ` · ${row.memberCreditedMarketplaceClaims} đơn sàn khác đã cộng điểm`}
              {row.memberPhoneStale && (
                <span className="ml-1.5 align-middle">
                  <ToneBadge tone="warning">{PHONE_STALE_LABEL}</ToneBadge>
                </span>
              )}
              {row.recipientNameMatch && (
                <span className="ml-1.5 align-middle" data-recipient-name={row.recipientNameMatch}>
                  <ToneBadge tone={RECIPIENT_NAME_TONE[row.recipientNameMatch]}>{RECIPIENT_NAME_LABEL[row.recipientNameMatch]}</ToneBadge>
                </span>
              )}
            </dd>
          </div>
        )}
        {c.kind === 'SCAN' && row.itemSummary && (
          <DlRow label="Giỏ hàng" className="sm:col-span-2">
            <span data-item-summary>{row.itemSummary}</span>
          </DlRow>
        )}
        {c.reviewReason && (
          <DlRow label={c.state === 'CREDITED' ? 'Cờ cần xử lý' : 'Lý do cần duyệt'} className="sm:col-span-2">
            <span className="font-medium text-warning-fg">{c.reviewReason}</span>
          </DlRow>
        )}
        {c.voidReason && (
          <DlRow label="Lý do huỷ" className="sm:col-span-2">
            <span className="font-medium text-danger-fg">{c.voidReason}</span>
          </DlRow>
        )}
      </dl>
      {open && (
        <div data-claim-detail className="mt-2 rounded-control bg-stone-100 p-2 text-xs text-stone-700">
          {detail.isLoading && <p>Đang tải…</p>}
          {detail.isError && <LoadError onRetry={() => void detail.refetch()} retrying={detail.isFetching}>Không tải được chi tiết.</LoadError>}
          <dl className="grid grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2">
            <DlRow label="Mã yêu cầu"><span className="font-mono">{row.id}</span></DlRow>
            <DlRow label="Đơn Pancake"><span className="font-mono">#{row.pancakeOrderId}</span></DlRow>
            <DlRow label="Giao lúc">{row.deliveredAt ? formatDateTime(row.deliveredAt) : '—'}</DlRow>
            <DlRow label="Cộng lúc">{row.creditedAt ? formatDateTime(row.creditedAt) : '—'}</DlRow>
            <DlRow label="Người xử lý">{row.decidedById ?? '—'}</DlRow>
          </dl>
          {detail.data && (
            <div className="mt-1.5" data-claim-events>
              <div className="font-medium">Lịch sử thao tác</div>
              {detail.data.events.length === 0 && <div className="text-stone-500">Chưa có thao tác nào.</div>}
              <ol className="mt-0.5 space-y-0.5">
                {detail.data.events.map((e) => (
                  <li key={e.id}>
                    {formatDateTime(e.createdAt)} · {EVENT_ACTION_LABEL[e.action] ?? CONTEST_EVENT_LABEL[e.action] ?? e.action}
                    {e.fromState && e.toState && e.fromState !== e.toState ? ` (${CLAIM_STATE_LABEL[e.fromState as ExternalClaimState] ?? e.fromState} sang ${CLAIM_STATE_LABEL[e.toState as ExternalClaimState] ?? e.toState})` : ''}
                    {' · '}{e.actorId ? `người xử lý ${e.actorId}` : 'hệ thống'}
                    {e.orderStatus ? ` · đơn: ${ORDER_STATUS_LABEL[e.orderStatus] ?? e.orderStatus}` : ''}
                    {e.note ? ` · ${e.note}` : ''}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {detail.data?.contests && detail.data.contests.length > 0 && (
            <ExternalClaimContests
              claimId={c.id}
              maskedCode={c.maskedCode}
              state={row.state}
              contests={detail.data.contests}
              isAdmin={who.isAdmin}
              canAct={(who.isAdmin || who.canAct) && !(who.meId && c.userId === who.meId)}
              onDone={refresh}
            />
          )}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setOpen((v) => !v)} className={BTN_XS_SECONDARY}>
          {open ? 'Ẩn chi tiết' : 'Chi tiết'}
        </button>
        {anyAction && (
          <>
            {acts.approve && (
              <button
                type="button"
                disabled={blockedApprove}
                aria-busy={acting('approve') || undefined}
                aria-disabled={mut.isPending || undefined}
                title={blockedApprove ? 'Bạn đã gắn đơn hoặc đưa yêu cầu này vào chờ duyệt nên không tự duyệt được.' : undefined}
                onClick={() => void approve()}
                className={`${BTN_XS_PRIMARY} aria-disabled:opacity-60`}
              >
                Duyệt
              </button>
            )}
            {acts.void && (
              <button type="button" aria-busy={acting('void') || undefined} aria-disabled={mut.isPending || undefined} onClick={() => void voidIt(false)} className={`${BTN_XS_DANGER} aria-disabled:opacity-60`}>
                Huỷ
              </button>
            )}
            {acts.voidAndReopen && (
              <button type="button" aria-busy={acting('voidReopen') || undefined} aria-disabled={mut.isPending || undefined} onClick={() => void voidIt(true)} className={`${BTN_XS_DANGER} aria-disabled:opacity-60`}>
                Huỷ và mở lại mã
              </button>
            )}
            {acts.keepPoints && (
              <button type="button" aria-busy={acting('keep') || undefined} aria-disabled={mut.isPending || undefined} onClick={() => void keep()} className={`${BTN_XS_SECONDARY} aria-disabled:opacity-60`}>
                Giữ điểm, gỡ cờ
              </button>
            )}
            {acts.reverse && (
              <button type="button" aria-busy={acting('reverse') || undefined} aria-disabled={mut.isPending || undefined} onClick={() => void reverse()} className={`${BTN_XS_DANGER} aria-disabled:opacity-60`}>
                Đảo điểm
              </button>
            )}
          </>
        )}
      </div>
      {dialog}
    </li>
  );
}

function AttemptsSection({ who }: { who: Who }) {
  const attempts = useInfiniteQuery({
    queryKey: ['admin-external-claim-attempts'],
    queryFn: ({ pageParam }) => listExternalClaimAttempts(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const rows = attempts.data?.pages.flatMap((p) => p.data) ?? [];
  const [outcome, setOutcome] = useState<Outcome>(null);
  return (
    <section aria-label="Lần gửi mã chưa ghép được" className="space-y-2">
      <h3 className="text-sm font-semibold text-stone-900">Lần gửi mã chưa ghép được</h3>
      <p className="text-xs text-stone-500">
        Khách gửi mã mà hệ thống chưa tìm thấy đơn sau 3 ngày, hoặc đơn đã thấy nhưng chưa biết nguồn. Gắn đúng đơn Pancake (xem ở mục Đơn ngoài app) hoặc từ chối.
      </p>
      {attempts.isError && <LoadError onRetry={() => void attempts.refetch()} retrying={attempts.isFetching}>Không tải được các lần gửi mã.</LoadError>}
      {attempts.isSuccess && rows.length === 0 && <p className="text-sm text-stone-500">Không có lần gửi mã nào cần xử lý.</p>}
      <OutcomeLine outcome={outcome} />
      <ul className="space-y-2">
        {rows.map((a) => (
          <AttemptRow key={a.id} attempt={a} who={who} onOutcome={setOutcome} />
        ))}
      </ul>
      {attempts.hasNextPage && (
        <div className="text-center">
          <button type="button" onClick={() => void attempts.fetchNextPage()} disabled={attempts.isFetchingNextPage} className={BTN_SECONDARY}>
            {attempts.isFetchingNextPage ? 'Đang tải…' : 'Tải thêm'}
          </button>
        </div>
      )}
    </section>
  );
}

type AttemptJob = { kind: 'attach' | 'reject'; run: () => Promise<string | null> };

function AttemptRow({ attempt: a, who, onOutcome }: { attempt: AdminExternalAttemptRow; who: Who; onOutcome: (o: Outcome) => void }) {
  const qc = useQueryClient();
  const { ask, dialog } = useConfirm();
  const own = !!who.meId && a.userId === who.meId;
  const canAct = (who.isAdmin || who.canAct) && !own;
  // Đã thấy đơn mà vẫn nằm đây nghĩa là nguồn đơn chưa xác định: chỉ ADMIN gắn được.
  const canAttach = canAct && (who.isAdmin || a.externalOrderId === null);
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-external-claim-attempts'] }),
      qc.invalidateQueries({ queryKey: ['admin-external-claims'] }),
      qc.invalidateQueries({ queryKey: ['admin-ops-inbox'] }),
    ]);
  // Giữ khoá tới khi các danh sách tải lại xong (tối đa 4 giây); lỗi nào cũng chờ tải lại như trước (khác quy tắc chung chỉ chờ ở 400/404/409).
  const mut = useLockedMutation({
    mutationFn: (job: AttemptJob) => job.run(),
    onSuccess: (msg) => {
      onOutcome(msg === null ? null : { ok: true, text: msg });
      return settleWithin(refresh());
    },
    onError: (e) => {
      onOutcome({ ok: false, text: adminClaimErrorText(e) });
      return settleWithin(refresh());
    },
  });
  const acting = (kind: AttemptJob['kind']) => mut.isPending && mut.variables?.kind === kind;
  const attach = async () => {
    if (mut.isPending) return;
    const id = await ask({
      title: 'Gắn lần gửi mã vào đơn',
      message: attachDialogMessage(a.maskedCode, who.isAdmin),
      confirmLabel: 'Tiếp tục',
      input: { label: 'Mã đơn Pancake', maxLength: 100, required: true },
    });
    if (!id) return;
    const note = await ask({
      title: 'Ghi chú khi gắn đơn',
      message: `Gắn mã ${a.maskedCode} vào đơn Pancake #${id}. Ghi chú bắt buộc nếu mã không khớp đơn hoặc nguồn đơn chưa xác định; nếu mã khớp thì có thể để trống.`,
      confirmLabel: 'Gắn đơn',
      input: { label: 'Ghi chú (lý do gắn)', maxLength: 300 },
    });
    if (note === null) return;
    mut.mutate({
      kind: 'attach',
      run: async () => {
        const r = await attachExternalClaimAttempt(a.id, id, note || undefined);
        return r.state === 'REVIEW' ? 'Đã gắn đơn, yêu cầu đang chờ người khác duyệt.' : 'Đã gắn đơn, điểm đang chờ cộng.';
      },
    });
  };
  const reject = async () => {
    if (mut.isPending) return;
    const note = await ask({
      title: 'Từ chối lần gửi mã',
      message: `Đóng lần gửi mã ${a.maskedCode}: khách không được tích điểm cho mã này.`,
      confirmLabel: 'Từ chối',
      tone: 'danger',
      input: { label: 'Ghi chú (tuỳ chọn)', maxLength: 300 },
    });
    if (note !== null) mut.mutate({ kind: 'reject', run: async () => (await rejectExternalClaimAttempt(a.id, note || undefined), 'Đã từ chối lần gửi mã.') });
  };
  return (
    <li data-external-attempt={a.id} className="rounded-card border border-stone-200 bg-stone-0 p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-mono text-xs font-medium text-stone-900">{a.maskedCode}</span>
        <ToneBadge tone="warning">{a.externalOrderId ? 'Thấy đơn, chưa rõ nguồn' : 'Chưa thấy đơn'}</ToneBadge>
      </div>
      <div className="mt-1 text-xs text-stone-600">
        Khách: {a.userName ?? '—'} · {a.userPhoneMasked ?? 'không có SĐT'} · gửi lúc {formatDateTime(a.createdAt)}
      </div>
      {a.note && <div className="mt-0.5 text-xs text-stone-600">Ghi chú: {a.note}</div>}
      {!!a.otherSubmittersCount && a.otherSubmitters && (
        <div data-other-submitters className="mt-1 text-xs text-warning-fg">
          <div className="font-medium">{a.otherSubmittersCount} người khác cùng gửi mã này</div>
          <ul className="mt-0.5 space-y-0.5 text-stone-600">
            {a.otherSubmitters.map((o) => (
              <li key={o.userId}>
                {o.userName ?? '—'} · {o.userPhoneMasked ?? 'không có SĐT'} · gửi lúc {formatDateTime(o.createdAt)}
                {o.result && ATTEMPT_RESULT_LABEL[o.result] && (
                  <span data-attempt-result={o.result} className="font-medium text-danger-fg">
                    {' · '}
                    {ATTEMPT_RESULT_LABEL[o.result]}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {own && <p className="mt-1 text-xs text-stone-500">Đây là lần gửi mã của chính bạn, bạn không tự xử lý được.</p>}
      {canAct && (
        <div className="mt-2 flex flex-wrap gap-2">
          {canAttach ? (
            <button type="button" aria-busy={acting('attach') || undefined} aria-disabled={mut.isPending || undefined} onClick={() => void attach()} className={`${BTN_XS_PRIMARY} aria-disabled:opacity-60`}>
              Gắn đơn
            </button>
          ) : (
            <span className="self-center text-xs text-stone-500">Nguồn đơn chưa xác định: chỉ ADMIN gắn được.</span>
          )}
          <button type="button" aria-busy={acting('reject') || undefined} aria-disabled={mut.isPending || undefined} onClick={() => void reject()} className={`${BTN_XS_DANGER} aria-disabled:opacity-60`}>
            Từ chối
          </button>
        </div>
      )}
      {dialog}
    </li>
  );
}
