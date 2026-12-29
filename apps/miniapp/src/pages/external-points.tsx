import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { Page, useLocation } from 'zmp-ui';
import { canPop, useSmartNavigate } from '../lib/smart-nav';
import { isBackableRoot } from '../components/nav-config';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, ChevronDown, ChevronRight, Clock, Info, MessageCircle, ScanLine } from 'lucide-react';
import {
  externalClaimPhoneConfirm,
  externalClaimRejectCode,
  getMyExternalClaims,
  retryExternalClaimPhone,
  submitExternalClaim,
  type MyExternalClaimItem,
  type PhoneRetryTarget,
  type SubmitExternalClaimResponse,
} from '../services/external-points-api';
import { getErrorMessage, getLoadErrorMessage, isStaleStateError } from '../services/api';
import { settleWithin } from '../utils/settle-within';
import { useAuthStore } from '../store/auth';
import { getPublicConfig } from '../services/shop-api';
import { getLoyalty } from '../services/account-api';
import { checkoutPoints } from '../utils/checkout-rules';
import { followOA, getOaPromptState, hasOA, openOAChat, requestNotifyPermission, scanCode, setOaPromptState } from '../services/zmp-bridge';
import { trackEvent } from '../services/analytics';
import { useCardGiftNote } from '../services/card-gift-note';
import { getSessionAttribution, type LaunchAttribution } from '../utils/entry-source';
import { extractClaimCode, normalizeClaimCode } from '@tubutree/app-core/claim-code';
import { MARKETPLACE_SCAN_COPY, claimProgressSteps, marketplaceScanSteps, scanGuideCollapsed, scanSuccessCtaLabel } from '@tubutree/app-core/marketplace-scan-guide';
import {
  DEAD_CLAIM_STATES,
  PHONE_CONFIRM_COPY,
  claimChannelLabel,
  claimDetail as claimDetailOf,
  claimResultDetail,
  retryDoneView,
  claimStateView,
  isPastMilestone,
  marketplaceChannelName,
} from '@tubutree/app-core/marketplace-claim-copy';
import { phoneFullErrorText } from '@tubutree/app-core/marketplace-photo-claim-copy';
import { useLockedMutation } from '../components/game/use-locked-mutation';
import { AuthPhaseView } from '../components/ui/auth-gate';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { PhoneConfirmSheet } from '../components/loyalty/phone-confirm-sheet';
import { PointsBoostStrip } from '../components/loyalty/points-boost-strip';
import { SilentBoundary } from '../components/route-shell';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { Field } from '../components/ui/form';
import { Icon } from '../components/ui/icon';
import { PageHeader } from '../components/ui/page-header';
import { Skeleton } from '../components/ui/skeleton';
import { Text } from '../components/ui/text';
import { viExternalPoints } from '../i18n/vi-external-points';
import { formatDate, formatNumber } from '../utils/format';
import { haptic } from '../utils/haptic';
import { INPUT_LIMITS } from '../utils/input-limits';
import { Input } from '../components/ui/input';
import '../css/scan-guide.css';

const PAGE_SIZE = 10;
const DEAD_STATES = DEAD_CLAIM_STATES;
const t = viExternalPoints;
/** Hàng yêu cầu chạm được: cao hơn mức tối thiểu 44 để đủ chỗ cho hai dòng chữ. */
const ROW_MIN_HEIGHT = 56;

// Thẻ gợi ý sau khi quét (w55-01): chỉ khách vừa gửi mã thành công mới cần, nên chunk lười riêng như thẻ Mua lại.
const PostScanOffer = lazy(() => import('../components/loyalty/post-scan-offer'));

// App đã có SĐT mà máy chủ vẫn không coi tài khoản đủ điều kiện (máy chủ thiếu SĐT hoặc tài khoản bị khoá): chia sẻ lại SĐT không giúp vì máy chủ giữ SĐT cũ, chỉ CSKH gỡ được.
const ACCOUNT_NOT_ELIGIBLE = 'Tài khoản của bạn chưa đủ điều kiện tích điểm đơn sàn. Bạn liên hệ CSKH Tubu để được hỗ trợ nhé.';

const MARKETPLACE_SOURCES = ['shopee', 'lazada', 'tiktok', 'san'];
const CHANNEL_LABEL: Record<string, string> = { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok Shop' };

/** Khách vào từ thẻ trong hộp hàng sàn: link thẻ mang nguồn là sàn hoặc đợt thẻ (`card=`). */
export function cardEntryOf(a: LaunchAttribution | null): { fromCard: boolean; channel: string | null } {
  if (!a) return { fromCard: false, channel: null };
  const fromCard = MARKETPLACE_SOURCES.includes(a.source) || a.source.startsWith('card-') || a.campaign?.startsWith('card-') === true;
  return { fromCard, channel: CHANNEL_LABEL[a.source] ?? null };
}

function maskForSupport(code: string): string {
  return code.length <= 6 ? code : `${code.slice(0, 3)}***${code.slice(-3)}`;
}

// Nhãn trạng thái, dòng phụ và câu thẻ kết quả dùng chung với web `/quet-ma` (app-core `marketplace-claim-copy.ts`, W44).
export { claimStateView };

function claimDetail(item: MyExternalClaimItem): string | null {
  return claimDetailOf(item, formatDate);
}

/**
 * Hướng dẫn 3 bước ở đầu màn khi tính năng đã mở (kể cả khi chưa đăng nhập), gọn dưới 120px; chưa mở thì không hứa tỉ lệ tích, chỉ còn màn
 * "sắp mở". Tỉ lệ tích đơn sàn đọc từ cấu hình công khai, cùng chữ với web `/quet-ma` (`marketplace-scan-guide.ts`). `collapsed` (W46, khách đã
 * có đơn sàn, luật `scanGuideCollapsed`): chỉ còn dòng "Hướng dẫn quét mã", chạm để mở 3 bước.
 */
export function ScanGuide({ marketplaceEarnPct, collapsed = false }: { marketplaceEarnPct: number | null | undefined; collapsed?: boolean }) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const showList = !collapsed || expanded;
  return (
    <>
      {collapsed && (
        <button
          type="button"
          className="tubu-scan-guide-toggle tubu-hit-44"
          aria-expanded={expanded}
          aria-controls={listId}
          data-testid="scan-guide-toggle"
          onClick={() => setExpanded((v) => !v)}
        >
          <Info aria-hidden="true" />
          {MARKETPLACE_SCAN_COPY.guideToggle}
          <ChevronDown aria-hidden="true" className="tubu-scan-guide-toggle__chevron" />
        </button>
      )}
      {showList && (
        <ol id={listId} className="tubu-scan-guide" aria-label={MARKETPLACE_SCAN_COPY.guideTitle} data-testid="scan-guide">
          {marketplaceScanSteps(marketplaceEarnPct).map((step, i) => (
            <li key={step} className="tubu-scan-guide__step">
              <span aria-hidden="true" className="tubu-scan-guide__num">
                {i + 1}
              </span>
              <span className="tubu-scan-guide__text">{step}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/**
 * Tiến trình 3 bước của yêu cầu vừa gửi (cùng chữ với web `/quet-ma`, `claim-progress.tsx`): bước 1 xong, bước 2 đang chờ (`aria-current`).
 * Chỉ chữ, không nút: không thêm vùng chạm nào vào màn quét. Số ngày giữ đọc từ cấu hình công khai.
 */
export function ClaimProgress({ pendingDays }: { pendingDays: number | null | undefined }) {
  return (
    <ol className="tubu-claim-progress" aria-label={MARKETPLACE_SCAN_COPY.progressAria} data-testid="claim-progress">
      {claimProgressSteps(pendingDays).map((label, i) => (
        <li
          key={label}
          className={`tubu-claim-progress__step${i === 0 ? ' is-done' : i === 1 ? ' is-current' : ''}`}
          aria-current={i === 1 ? 'step' : undefined}
        >
          <span aria-hidden="true" className="tubu-claim-progress__dot">
            {i === 0 ? <Check /> : i + 1}
          </span>
          <span className="tubu-claim-progress__label">
            {i === 0 && <span className="tubu-claim-progress__sr">{MARKETPLACE_SCAN_COPY.progressDone}</span>}
            {label}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Lịch sử trống: một câu nói tình trạng, một câu nói việc kế tiếp. Không thêm nút: nút quét nằm ngay phía trên. */
export function ClaimHistoryEmpty() {
  return (
    <div data-testid="claim-history-empty">
      <Text variant="label" as="p" style={{ margin: 0 }}>
        {t.listEmpty}
      </Text>
      <Text variant="body-sm" tone="secondary" as="p" style={{ margin: 'var(--space-stack-xs) 0 0' }}>
        {MARKETPLACE_SCAN_COPY.emptyHint}
      </Text>
    </div>
  );
}

/**
 * Nút chính sau khi gửi mã thành công: về Trang chủ mua sắm. Điểm của đơn vừa quét còn chờ nên nhãn chỉ nhắc số điểm khách dùng được ngay
 * (`checkoutPoints().usable`: trừ điểm còn khoá chờ đổi trả, cộng lô không hết hạn và lô điểm sàn, cùng số với màn thanh toán).
 */
function ShopNowButton() {
  const goSmart = useSmartNavigate();
  const loyaltyQ = useQuery({ queryKey: ['loyalty'], queryFn: getLoyalty });
  const available = loyaltyQ.data ? checkoutPoints(loyaltyQ.data, 0).usable : null;
  return (
    <div data-testid="scan-shop-now" style={{ marginTop: 'var(--space-inline-md)' }}>
      <Button fullWidth size="lg" onPress={() => goSmart('/')}>
        {scanSuccessCtaLabel(available)}
      </Button>
    </div>
  );
}

/** Liên kết chữ dưới nút chính sau khi quét xong (w55-01): xoá kết quả và mở khung quét cho đơn kế tiếp. */
function ScanAnotherLink({ onPress }: { onPress: () => void }) {
  return (
    <div data-testid="scan-another" style={{ marginTop: 'var(--space-inline-sm)' }}>
      <Button variant="ghost" fullWidth onPress={onPress}>
        {MARKETPLACE_SCAN_COPY.scanAnother}
      </Button>
    </div>
  );
}

function ResultCard({ result, children }: { result: SubmitExternalClaimResponse; children?: React.ReactNode }) {
  const past = isPastMilestone(result);
  const byOther = result.status === 'CLAIMED_BY_OTHER';
  const detail = claimResultDetail(result, formatDate);
  const waiting = result.status === 'SEARCHING' || result.status === 'REVIEW';
  const cfgQ = useQuery({ queryKey: ['public-config'], queryFn: getPublicConfig, staleTime: 5 * 60_000 });
  const showProgress = (result.status === 'CLAIMED' || result.status === 'REVIEW') && !past;
  return (
    <Card variant="outline" padding={16} style={{ marginTop: 12 }}>
      <div role="status" data-testid="claim-result" style={{ display: 'flex', gap: 10 }}>
        <Icon icon={byOther ? Info : waiting ? Clock : CheckCircle2} tone={waiting || byOther ? 'muted' : 'brand'} style={{ flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          {result.status !== 'SEARCHING' && !byOther && (
            <Text variant="label" as="div">
              {t.resultClaimed(result.channel, result.maskedCode)}
            </Text>
          )}
          {result.points != null && (
            <Text variant="body-md" tone="brand" as="div" style={{ fontWeight: 600 }}>
              {past ? `${formatNumber(result.points)} Điểm Xanh` : t.resultPoints(result.points)}
            </Text>
          )}
          <Text variant="body-sm" tone="secondary" as="div" style={{ marginTop: 2 }}>
            {detail}
          </Text>
          {children}
        </div>
      </div>
      {showProgress && <ClaimProgress pendingDays={cfgQ.data?.loyalty?.externalPendingDays} />}
    </Card>
  );
}

function SupportButton({ maskedCode }: { maskedCode: string }) {
  if (!hasOA) return null;
  return (
    <Button variant="secondary" icon={MessageCircle} onPress={() => openOAChat(t.chatSupportMessage(maskedCode))} style={{ marginTop: 10 }}>
      {t.chatSupport}
    </Button>
  );
}

/** Dòng lịch sử đang mở hộp nhập SĐT người nhận (W59): dòng nào, sàn, mã che, câu lỗi máy chủ, đơn đã khoá chưa, lần trả lời thứ mấy, gợi ý đã che. */
interface HistoryRetry {
  target: PhoneRetryTarget;
  channel: string | null;
  maskedCode: string;
  error: string | null;
  locked: boolean;
  attempt: number;
  hint: string | null;
}

/** Câu lỗi trong hộp nhập đủ 10 số theo mã PHONE_CONFIRM_* (C7: cùng câu với web R52); null ở lần hỏi đầu. */
const confirmErrorText = (p: { code: string; remainingAttempts: number | null }) => phoneFullErrorText(p.code, p.remainingAttempts, PHONE_CONFIRM_COPY.locked);

/**
 * "Đơn sàn của bạn". W59 (PO 28/11): mã dừng ở bước nhập SĐT (`needsPhone`) và claim chờ chỉ vì SĐT (`phoneRetry`) là dòng chạm được: khách nhập
 * đủ 10 số SĐT người nhận ngay tại đây, không quét lại; cùng luồng với web `/quet-ma`.
 */
export function ClaimList() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState<HistoryRetry | null>(null);
  const [done, setDone] = useState<{ result: SubmitExternalClaimResponse; channel: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['external-claims', page], queryFn: () => getMyExternalClaims(page, PAGE_SIZE) });
  const send = useLockedMutation({
    mutationFn: (v: { target: PhoneRetryTarget; phone: string; channel: string | null }) => retryExternalClaimPhone(v.target, v.phone),
    onSuccess: (result, v) => {
      haptic('medium');
      setDone({ result, channel: result.channel ?? v.channel });
      setRetry(null);
      setNotice(null);
      void qc.invalidateQueries({ queryKey: ['external-claims'] });
    },
    onError: (e) => {
      const prompt = externalClaimPhoneConfirm(e);
      if (prompt) {
        haptic('light');
        setRetry((c) =>
          c
            ? {
                ...c,
                channel: prompt.channel ?? c.channel,
                error: confirmErrorText(prompt),
                locked: prompt.code === 'PHONE_CONFIRM_LOCKED',
                attempt: c.attempt + 1,
                hint: prompt.phoneHint ?? c.hint,
              }
            : c,
        );
        return undefined;
      }
      const rejected = externalClaimRejectCode(e);
      // Dòng không còn để nhập lại (người khác vừa duyệt, đã có claim...): đóng hộp, báo câu máy chủ, giữ khoá tới khi lịch sử mới về.
      if (rejected || isStaleStateError(e)) {
        setRetry(null);
        setNotice(rejected ? t.reject[rejected] : getErrorMessage(e));
        return settleWithin(qc.invalidateQueries({ queryKey: ['external-claims'] }));
      }
      setRetry((c) => (c ? { ...c, error: getErrorMessage(e), attempt: c.attempt + 1 } : c));
      return undefined;
    },
  });
  const open = (target: PhoneRetryTarget, channel: string | null, maskedCode: string) => {
    setDone(null);
    setNotice(null);
    setRetry({ target, channel, maskedCode, error: null, locked: false, attempt: 0, hint: null });
  };
  const sheet = (
    <PhoneConfirmSheet
      open={retry !== null}
      channel={retry?.channel ?? null}
      error={retry?.error ?? null}
      locked={retry?.locked ?? false}
      pending={send.isPending}
      attempt={retry?.attempt ?? 0}
      hint={retry?.hint ?? null}
      onSubmit={(phone) => {
        if (retry) send.mutate({ target: retry.target, phone, channel: retry.channel });
      }}
      onClose={() => setRetry(null)}
      onSupport={hasOA && retry ? () => openOAChat(t.chatSupportMessage(retry.maskedCode)) : undefined}
    />
  );
  if (q.isPending) return <Skeleton height={96} radius="var(--radius-card)" />;
  if (q.isError) return <ErrorState message={t.listLoadFailed} onRetry={() => q.refetch()} />;
  const { data, meta, searching } = q.data;
  const needsPhone = q.data.needsPhone ?? [];
  const pages = Math.max(1, Math.ceil(meta.total / meta.limit));
  return (
    <div>
      {done && (
        <div role="status" data-testid="claim-retry-done" style={{ marginBottom: 'var(--space-inline-md)' }}>
          {retryDoneView(done.result, formatDate).recorded && (
            <Text variant="label" tone="brand" as="div">
              {PHONE_CONFIRM_COPY.retryDone(marketplaceChannelName(done.channel), done.result.maskedCode)}
            </Text>
          )}
          <Text variant="body-sm" tone="secondary" as="div">
            {retryDoneView(done.result, formatDate).detail}
          </Text>
        </div>
      )}
      {notice && (
        <Text variant="body-sm" tone="secondary" as="div" style={{ marginBottom: 'var(--space-inline-md)' }}>
          <span role="status" data-testid="claim-retry-notice">{notice}</span>
        </Text>
      )}
      {needsPhone.length > 0 && (
        <div data-testid="claim-needs-phone" style={{ marginBottom: 'var(--space-inline-md)' }}>
          <Text variant="label" tone="secondary" as="div" style={{ marginBottom: 'var(--space-stack-xs)' }}>
            {PHONE_CONFIRM_COPY.retryTitle}
          </Text>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-sm)' }}>
            {needsPhone.map((n) => (
              <li key={n.attemptId} data-testid="claim-needs-phone-row">
                <Card variant="outline" padding={12} style={{ minHeight: ROW_MIN_HEIGHT }} onPress={() => open({ attemptId: n.attemptId }, n.channel, n.maskedCode)}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-stack-sm)' }}>
                    <div style={{ minWidth: 0 }}>
                      <Text variant="label" as="div">{marketplaceChannelName(n.channel)}</Text>
                      <Text variant="caption" tone="tertiary" as="div">{n.maskedCode}</Text>
                    </div>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-inline-xs)', flexShrink: 0 }}>
                      <Badge tone="warning">{t.state.needPhone}</Badge>
                      <ChevronRight size={16} aria-hidden="true" />
                    </span>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </div>
      )}
      {searching.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <Text variant="label" tone="secondary" as="div" style={{ marginBottom: 6 }}>
            {t.searchingTitle}
          </Text>
          {searching.map((s) => (
            <div key={`${s.maskedCode}-${s.createdAt}`} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0' }}>
              <Text variant="body-sm">{s.maskedCode}</Text>
              <Text variant="caption" tone="tertiary">{formatDate(s.createdAt)}</Text>
            </div>
          ))}
        </div>
      )}
      {data.length === 0 && searching.length === 0 && needsPhone.length === 0 ? (
        <ClaimHistoryEmpty />
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {data.map((item) => {
            const view = item.state === 'REVIEW' && item.phoneRetry ? { label: t.state.needPhone, tone: 'warning' as const } : claimStateView(item);
            const detail = claimDetail(item);
            const retryable = item.state === 'REVIEW' && item.phoneRetry === true;
            return (
              <li key={item.id} data-testid={retryable ? 'claim-row-retry' : undefined}>
                <Card variant="raised" padding={12} style={retryable ? { minHeight: ROW_MIN_HEIGHT } : undefined} onPress={retryable ? () => open({ claimId: item.id }, item.channel, item.maskedCode) : undefined}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0 }}>
                      <Text variant="label" as="div">{claimChannelLabel(item.channel)}</Text>
                      <Text variant="caption" tone="tertiary" as="div">{item.maskedCode}</Text>
                    </div>
                    <Badge tone={view.tone}>{view.label}</Badge>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, gap: 8 }}>
                    <Text
                      variant="body-sm"
                      tone={item.points != null && !DEAD_STATES.includes(item.state) ? 'brand' : 'tertiary'}
                      style={{ fontWeight: 600, textDecoration: DEAD_STATES.includes(item.state) ? 'line-through' : undefined }}
                    >
                      {item.points != null ? `${formatNumber(item.points)} Điểm Xanh` : t.pointsPending}
                    </Text>
                    {detail && <Text variant="caption" tone="secondary">{detail}</Text>}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {pages > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
          <Button variant="ghost" disabled={page <= 1} onPress={() => setPage((p) => Math.max(1, p - 1))}>{t.prev}</Button>
          <Text variant="caption" tone="secondary">{t.pageOf(page, pages)}</Text>
          <Button variant="ghost" disabled={page >= pages} onPress={() => setPage((p) => Math.min(pages, p + 1))}>{t.next}</Button>
        </div>
      )}
      {sheet}
    </div>
  );
}

function OaInvite({ onDone }: { onDone: (note: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const finish = async (result: 'followed' | 'declined' | 'dismissed') => {
    trackEvent('oa_follow_result', 'miniapp', { placement: 'points_scan', result });
    await setOaPromptState({ promptSeen: true, followed: result === 'followed' });
    onDone(result === 'followed' ? t.oaFollowed : result === 'declined' ? t.oaDeclined : null);
  };
  const follow = async () => {
    setBusy(true);
    const followed = await followOA();
    if (followed) await requestNotifyPermission().catch(() => false);
    haptic(followed ? 'medium' : 'light');
    await finish(followed ? 'followed' : 'declined');
    setBusy(false);
  };
  return (
    <Card variant="outline" padding={16} style={{ marginTop: 12 }}>
      <div data-testid="oa-invite">
        <Text variant="label" as="div">{t.oaInviteTitle}</Text>
        <Text variant="body-sm" tone="secondary" as="div" style={{ marginTop: 2 }}>{t.oaInviteBody}</Text>
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <Button variant="secondary" loading={busy} onPress={follow}>{t.oaFollow}</Button>
          <Button variant="ghost" disabled={busy} onPress={() => finish('dismissed')}>{t.oaLater}</Button>
        </div>
      </div>
    </Card>
  );
}

/** Đang hỏi SĐT người nhận (W46, C7 đủ 10 số): mã và cách nhập để gửi lại, sàn của đơn, câu lỗi máy chủ trả, đơn đã bị khoá chưa, gợi ý đã che. */
interface PhoneConfirm {
  code: string;
  via: 'scan' | 'typed';
  channel: string | null;
  error: string | null;
  locked: boolean;
  attempt: number;
  hint: string | null;
}

function ClaimForm({ fromCard, channel, initialCode, codeParamRejected }: { fromCard: boolean; channel: string | null; initialCode: string; codeParamRejected: boolean }) {
  const qc = useQueryClient();
  const hasPhone = useAuthStore((s) => !!s.user?.phone);
  const ensurePhoneOrThrow = useAuthStore((s) => s.ensurePhoneOrThrow);
  const giftNote = useCardGiftNote();
  const [code, setCode] = useState(initialCode);
  const [error, setError] = useState<string | null>(codeParamRejected ? t.codeLinkInvalid : null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needPhone, setNeedPhone] = useState(false);
  const [phoneDeclined, setPhoneDeclined] = useState(false);
  const [result, setResult] = useState<SubmitExternalClaimResponse | null>(null);
  const [rejectedCode, setRejectedCode] = useState<{ reject: string; code: string } | null>(null);
  const [confirm, setConfirm] = useState<PhoneConfirm | null>(null);
  const [oaState, setOaState] = useState<'unknown' | 'ask' | 'done'>(hasOA ? 'unknown' : 'done');
  const [oaNote, setOaNote] = useState<string | null>(null);
  const scanning = useRef(false);
  // Mã tới từ QR (quét trong app hoặc link trên nhãn riêng từng đơn): nút Tích điểm thành nút chính, gửi với via=scan.
  const [scanned, setScanned] = useState<string | null>(initialCode || null);
  const submitWrap = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (codeParamRejected) setError(t.codeLinkInvalid);
  }, [codeParamRejected]);

  useEffect(() => {
    if (initialCode) {
      setCode(initialCode);
      setScanned(initialCode);
    }
  }, [initialCode]);

  useEffect(() => {
    if (scanned === null) return;
    submitWrap.current?.querySelector('button')?.focus();
  }, [scanned]);

  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [result]);

  useEffect(() => {
    if (!hasOA) return;
    let alive = true;
    void getOaPromptState().then((s) => {
      if (alive) setOaState(s.promptSeen ? 'done' : 'ask');
    });
    return () => {
      alive = false;
    };
  }, []);

  // Khoá của Button chỉ giữ tới khi Promise của `send` xong (ngay sau mutate khi đã có SĐT) và không phủ nút `sharePhone`;
  // khoá này giữ tới khi API trả lời, chung cho cả gõ tay, quét QR và chia sẻ SĐT.
  const submit = useLockedMutation({
    mutationFn: (v: { code: string; via: 'scan' | 'typed'; phone?: string }) =>
      v.phone ? submitExternalClaim(v.code, v.via, v.phone) : submitExternalClaim(v.code, v.via),
    onSuccess: (r) => {
      haptic('medium');
      setResult(r);
      setConfirm(null);
      setError(null);
      setNotice(null);
      setRejectedCode(null);
      setNeedPhone(false);
      setPhoneDeclined(false);
      setCode('');
      setScanned(null);
      void qc.invalidateQueries({ queryKey: ['external-claims'] });
    },
    onError: (e, v) => {
      setResult(null);
      setNotice(null);
      const prompt = externalClaimPhoneConfirm(e);
      if (prompt) {
        // SĐT người nhận trên đơn khác SĐT tài khoản (W46): hỏi đủ 10 số rồi gửi lại đúng mã đó; sai, khoá thì báo trong hộp.
        if (prompt.code !== 'PHONE_CONFIRM_REQUIRED') haptic('light');
        setError(null);
        setRejectedCode(null);
        setConfirm((c) => ({
          code: v.code,
          via: v.via,
          channel: prompt.channel ?? c?.channel ?? null,
          error: confirmErrorText(prompt),
          locked: prompt.code === 'PHONE_CONFIRM_LOCKED',
          attempt: (c?.attempt ?? 0) + 1,
          hint: prompt.phoneHint ?? c?.hint ?? null,
        }));
        return undefined;
      }
      // Mất mạng hay máy chủ lỗi khi đang ở hộp nhập SĐT: báo ngay trong hộp, khách gửi lại được mà không mất mã.
      if (v.phone && !externalClaimRejectCode(e) && !isStaleStateError(e)) {
        setConfirm((c) => (c ? { ...c, error: getErrorMessage(e), attempt: c.attempt + 1 } : c));
        return undefined;
      }
      setConfirm(null);
      const rejected = externalClaimRejectCode(e);
      const blockedAccount = rejected === 'NOT_ELIGIBLE_USER' && hasPhone;
      setError(blockedAccount ? ACCOUNT_NOT_ELIGIBLE : rejected ? t.reject[rejected] : getErrorMessage(e));
      setRejectedCode(rejected ? { reject: rejected, code: v.code } : null);
      setNeedPhone(rejected === 'NOT_ELIGIBLE_USER' && !hasPhone);
      // Máy chủ từ chối vì mã đã dùng/hết hạn/không còn (400/404/409): tải lại danh sách yêu cầu và giữ khoá tới khi dữ liệu về (tối đa `settleWithin`), kẻo gửi lại đúng mã đó nhận đúng lời từ chối. Mất mạng, quá hạn, 401, 5xx nhả ngay.
      if (!isStaleStateError(e)) return undefined;
      return settleWithin(qc.invalidateQueries({ queryKey: ['external-claims'] }));
    },
  });

  // Đăng nhập ngầm không xin SĐT, nên khách vào từ thẻ trong hộp hay từ sàn thường chưa có SĐT; máy chủ chỉ cộng điểm theo SĐT.
  const requestPhone = async (): Promise<boolean> => {
    let granted = false;
    let failure: string | null = null;
    try {
      granted = !!(await ensurePhoneOrThrow());
    } catch (e) {
      // Khách từ chối thì trả null, không ném: lỗi ở đây là của máy chủ hay mạng, phải nói đúng lý do.
      failure = getErrorMessage(e);
    }
    trackEvent('ext_claim_phone', 'miniapp', { result: granted ? 'granted' : 'denied' });
    if (granted) return true;
    setError(failure);
    setPhoneDeclined(failure === null);
    setNeedPhone(true);
    return false;
  };

  const send = async (raw: string, via: 'scan' | 'typed') => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setError(t.emptyCode);
      return;
    }
    setResult(null);
    setNotice(null);
    if (!hasPhone && !(await requestPhone())) return;
    submit.mutate({ code: trimmed, via });
  };

  const sharePhone = async () => {
    const trimmed = code.trim();
    if (!(await requestPhone())) return;
    setNeedPhone(false);
    setPhoneDeclined(false);
    setError(null);
    if (trimmed) submit.mutate({ code: trimmed, via: scanned === trimmed ? 'scan' : 'typed' });
  };

  const scan = async () => {
    if (scanning.current) return;
    scanning.current = true;
    try {
      const res = await scanCode();
      if (res.kind !== 'ok') {
        trackEvent('ext_claim_scan', 'miniapp', { result: res.kind, parsed: 'none' });
        if (res.kind === 'failed') {
          setError(t.scanFailed);
          setNotice(null);
        }
        return;
      }
      const parsed = extractClaimCode(res.content);
      trackEvent('ext_claim_scan', 'miniapp', { result: 'ok', parsed: parsed.kind });
      if (parsed.kind === 'code' && parsed.code) {
        setCode(parsed.code);
        setError(null);
        setNotice(null);
        setScanned(parsed.code);
      } else if (parsed.kind === 'card_link' && parsed.code) {
        setCode(parsed.code);
        setError(null);
        setNotice(null);
        setScanned(parsed.code);
      } else if (parsed.kind === 'card_link') {
        setNotice(null);
        setError(t.scanCardLink);
      } else {
        setScanned(null);
        setCode(res.content.slice(0, 100));
        setNotice(null);
        setError(t.scanNoCode);
      }
    } catch {
      setError(t.scanFailed);
    } finally {
      scanning.current = false;
    }
  };

  const scanAnother = () => {
    setConfirm(null);
    setCode('');
    setScanned(null);
    setError(null);
    void scan();
  };

  // Liên kết "Quét đơn khác" sau khi gửi xong: bỏ thẻ kết quả cũ rồi mở khung quét ngay.
  const scanAnotherFromResult = () => {
    setResult(null);
    scanAnother();
  };

  const oaDone = (note: string | null) => {
    setOaState('done');
    setOaNote(note);
  };
  const showOaInvite = oaState === 'ask' && result != null && (result.status === 'CLAIMED' || result.status === 'REVIEW');
  const showSupportOnReject = rejectedCode?.reject === 'ALREADY_CLAIMED' || rejectedCode?.reject === 'PHONE_MISMATCH';
  const shopNow = result != null && (result.status === 'CLAIMED' || result.status === 'REVIEW');
  // Thẻ quét bị gỡ khi gửi xong (nút "Tích điểm" đang giữ focus mất theo): đưa focus tới kết quả. Bấm "Quét đơn khác" thì khung quét của Zalo nhận lượt.
  useEffect(() => {
    if (shopNow) resultRef.current?.focus({ preventScroll: true });
  }, [shopNow]);
  // Mã từ QR hoặc mã gõ tay đã đúng dạng (cùng luật máy chủ) thì việc kế tiếp là Tích điểm: nút gửi thành nút chính.
  const ready = scanned !== null || normalizeClaimCode(code) !== null;

  return (
    <div style={{ padding: 16 }}>
      {/* Gửi mã xong (CLAIMED/REVIEW): màn kết quả chỉ còn một lối quét tiếp là "Quét đơn khác" dưới nút chính, nên thẻ quét ẩn tới khi khách bấm nó. */}
      {!shopNow && (
        <Card variant="raised" padding={16}>
          {fromCard && (
            <div data-testid="card-welcome" style={{ marginBottom: 14 }}>
              <Text variant="body-lg" as="h2" style={{ fontWeight: 600 }}>{t.greeting(channel)}</Text>
            </div>
          )}
          {/* Một nút chính trên màn: khi mã đã sẵn (quét xong hay gõ đúng dạng) thì "Tích điểm" là nút chính. */}
          <Button fullWidth size="lg" variant={ready ? 'secondary' : 'primary'} icon={ScanLine} onPress={scan}>{t.scanMain}</Button>
          {!hasPhone && (
            <Text variant="caption" tone="tertiary" as="div" style={{ marginTop: 8 }}>
              {t.phoneWhy}
            </Text>
          )}
          {giftNote === 'new-customers-only' && (
            <Text variant="caption" tone="secondary" as="div" style={{ marginTop: 8 }}>
              <span role="status">{t.giftNewOnly}</span>
            </Text>
          )}
          <div style={{ marginTop: 16 }}>
            <Field label={t.inputLabel}>
              <Input maxLength={INPUT_LIMITS.externalPointsCode}
                placeholder={t.inputPlaceholder}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setScanned(null);
                }}
                autoCapitalize="characters"
                autoComplete="off"
              />
            </Field>
            <Text variant="caption" tone="tertiary" as="div" style={{ marginTop: 6 }}>
              {t.inputHelp}
            </Text>
          </div>
          {error && (
            <Text variant="body-sm" tone="danger" as="div" style={{ marginTop: 8 }}>
              <span role="alert">{error}</span>
            </Text>
          )}
          {notice && (
            <Text variant="body-sm" tone="secondary" as="div" style={{ marginTop: 8 }}>
              <span role="status">{notice}</span>
            </Text>
          )}
          {phoneDeclined && !hasPhone && (
            <Text variant="body-sm" tone="secondary" as="div" data-testid="phone-declined" style={{ marginTop: 8 }}>
              <span role="status">{t.phoneDeclined}</span>
            </Text>
          )}
          {showSupportOnReject && rejectedCode && <SupportButton maskedCode={maskForSupport(rejectedCode.code)} />}
          {needPhone && !hasPhone && (
            <Button fullWidth variant="secondary" onPress={sharePhone} style={{ marginTop: 8 }}>{t.sharePhone}</Button>
          )}
          <div ref={submitWrap} style={{ marginTop: 12 }}>
            <Button
              fullWidth
              size={ready ? 'lg' : undefined}
              variant={ready ? 'primary' : 'secondary'}
              loading={submit.isPending}
              onPress={() => send(code, scanned !== null && scanned === code.trim() ? 'scan' : 'typed')}
            >
              {t.submit}
            </Button>
          </div>
        </Card>
      )}
      <div ref={resultRef} tabIndex={-1} style={{ outline: 'none' }}>
        {result && (
          <ResultCard result={result}>
            {result.status === 'CLAIMED_BY_OTHER' && <SupportButton maskedCode={result.maskedCode} />}
          </ResultCard>
        )}
      </div>
      {shopNow && result && (
        <SilentBoundary>
          <Suspense fallback={null}>
            <PostScanOffer points={result.status === 'CLAIMED' ? result.points : null} />
          </Suspense>
        </SilentBoundary>
      )}
      {shopNow && <ShopNowButton />}
      {shopNow && <ScanAnotherLink onPress={scanAnotherFromResult} />}
      {showOaInvite && <OaInvite onDone={oaDone} />}
      <PhoneConfirmSheet
        open={confirm !== null}
        channel={confirm?.channel ?? null}
        error={confirm?.error ?? null}
        locked={confirm?.locked ?? false}
        pending={submit.isPending}
        attempt={confirm?.attempt ?? 0}
        hint={confirm?.hint ?? null}
        onSubmit={(phone) => {
          if (confirm) submit.mutate({ code: confirm.code, via: confirm.via, phone });
        }}
        onOther={scanAnother}
        onClose={() => {
          // Đóng hộp mà chưa khớp (W59): không có claim nào, mã nằm ở lịch sử "Chờ bạn nhập số điện thoại người nhận"; làm mới để dòng đó hiện ra.
          setNotice(confirm?.locked ? PHONE_CONFIRM_COPY.locked : PHONE_CONFIRM_COPY.later);
          setConfirm(null);
          void qc.invalidateQueries({ queryKey: ['external-claims'] });
        }}
        onSupport={hasOA && confirm ? () => openOAChat(t.chatSupportMessage(maskForSupport(confirm.code))) : undefined}
      />
      {oaNote && (
        <Text variant="body-sm" tone="secondary" as="div" style={{ marginTop: 8 }}>
          <span role="status">{oaNote}</span>
        </Text>
      )}
    </div>
  );
}

function ClosedView({ fromCard, maxAgeDays }: { fromCard: boolean; maxAgeDays: number | null }) {
  const goSmart = useSmartNavigate();
  return (
    <div data-testid={fromCard ? 'claim-soon' : 'claim-closed'}>
      <EmptyState
        art="sprout"
        heading={fromCard ? t.soonTitle : t.closedTitle}
        body={fromCard ? t.soonBody(maxAgeDays) : t.closedBody}
        ctaLabel={t.soonShop}
        onCta={() => goSmart('/browse')}
      />
      <div style={{ padding: '0 16px 24px' }}>
        <Button fullWidth variant="ghost" onPress={() => goSmart('/')}>{t.soonHome}</Button>
      </div>
    </div>
  );
}

export default function ExternalPointsPage() {
  const phase = useAuthPhase();
  const { pathname, search, state } = useLocation();
  const backable = isBackableRoot(pathname, state, canPop);
  const cfgQ = useQuery({ queryKey: ['public-config'], queryFn: getPublicConfig, staleTime: 5 * 60_000 });
  const enabled = cfgQ.data?.loyalty?.marketplaceClaimEnabled === true;
  const { fromCard, channel } = cardEntryOf(getSessionAttribution());
  const codeParam = new URLSearchParams(search).get('code');
  const initialCode = extractClaimCode(codeParam).code ?? '';
  const codeParamRejected = !!codeParam?.trim() && !initialCode;

  // Cùng khoá trang 1 với `ClaimList` nên không gọi API thêm lần nào.
  const historyQ = useQuery({
    queryKey: ['external-claims', 1],
    queryFn: () => getMyExternalClaims(1, PAGE_SIZE),
    enabled: enabled && phase === 'authenticated',
  });
  const guideCollapsed = phase === 'guest' || phase === 'unavailable' ? false : scanGuideCollapsed(historyQ.data);
  const guide = enabled ? <ScanGuide marketplaceEarnPct={cfgQ.data?.loyalty?.marketplaceEarnPct} collapsed={guideCollapsed} /> : null;
  let body;
  if (cfgQ.isError) {
    body = <ErrorState message={getLoadErrorMessage(cfgQ.error)} onRetry={() => cfgQ.refetch()} />;
  } else if (cfgQ.isPending) {
    body = <div style={{ padding: 16 }}><Skeleton height={160} radius="var(--radius-card)" /></div>;
  } else if (!enabled) {
    const days = cfgQ.data?.loyalty?.marketplaceClaimMaxAgeDays;
    body = <ClosedView fromCard={fromCard} maxAgeDays={typeof days === 'number' && Number.isInteger(days) && days > 0 ? days : null} />;
  } else if (phase !== 'authenticated') {
    body = <AuthPhaseView phase={phase} loading={<div style={{ padding: 16 }}><Skeleton height={160} radius="var(--radius-card)" /></div>} />;
  } else {
    body = (
      <>
        <ClaimForm fromCard={fromCard} channel={channel} initialCode={initialCode} codeParamRejected={codeParamRejected} />
        <PointsBoostStrip placement="scan" />
        <div style={{ padding: '16px 16px 32px' }}>
          <Text variant="body-lg" as="h2" style={{ fontWeight: 600, marginBottom: 10 }}>{t.listTitle}</Text>
          <ClaimList />
        </div>
      </>
    );
  }

  // Trang gốc của tab giữa "Quét mã" (W42): thanh đáy luôn hiện nên đệm đáy chừa chỗ (lớp .tubu-scan-page). Không nút lùi, trừ khi vào bằng PUSH
  // từ trang con (`isBackableRoot`): khi đó tiêu đề chừa 48px cho nút lùi nổi.
  return (
    <Page className="tubu-scan-page" style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title={t.title} back={backable ? 'auto' : false} />
      {guide}
      {body}
    </Page>
  );
}
