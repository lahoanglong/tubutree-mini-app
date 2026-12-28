import { homePickupCancelCopy, homePickupCancelDone, homePickupTimelineView, homePickupUnavailableText } from '@tubutree/app-core/recycle-home-pickup-view';
import { dropOffCreditNote } from '@tubutree/app-core/waste-simple-pick';
import { WASTE_PENDING_POINTS_SUBNOTE, homePickupCopy, pausedNote, pendingPointsText } from '@tubutree/app-core/waste-copy';
import { wasteRequestRefetchMs } from '@tubutree/app-core/waste-request-poll';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Page, useNavigate, useParams, useSnackbar } from 'zmp-ui';
import { useSmartNavigate } from '../lib/smart-nav';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useLockedMutation } from '../components/game/use-locked-mutation';
import type { WasteRequestDetailDTO, WasteRequestLineDTO } from '@tubutree/shared-types';
import {
  WASTE_QUERY_KEYS,
  cancelWasteRequest,
  getWasteMe,
  getWastePoints,
  getWasteRequest,
  invalidateAfterWasteWrite,
  setWasteTracking,
} from '../services/waste-api';
import { getErrorMessage, getLoadErrorMessage, isNotFoundError, isServerRejection, isStaleStateError } from '../services/api';
import { settleWithin } from '../utils/settle-within';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { useSheetSeq } from '../hooks/use-sheet-seq';
import { useSyncedDraft } from '../hooks/use-synced-draft';
import { usePublicConfig } from '../hooks/use-public-config';
import { HomePickupDetail, HomePickupFeeQrCard } from '../components/recycle-home-pickup';
import { QrCode } from '../components/qr-code';
import { SupportContact } from '../components/support-contact';
import { SessionUnavailable } from '../components/ui/auth-gate';
import { BottomSheet } from '../components/ui/bottom-sheet';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { Field } from '../components/ui/form';
import { PageHeader } from '../components/ui/page-header';
import { Skeleton } from '../components/ui/skeleton';
import { Heading, Text } from '../components/ui/text';
import { Timeline } from '../components/ui/timeline';
import { openingStatus, todayHoursText } from '@tubutree/app-core/waste-hours';
import { copyText } from '../utils/clipboard';
import { formatDate, formatDateTime, formatNumber, formatPoints } from '../utils/format';
import { formatPhoneDisplay } from '../utils/phone';
import { METHOD_LABELS, SHORTFALL_LABELS, TIMELINE_STEPS, closedLabel, dayMonth, pointAddress, isRequestPaused, requestStatusText, timelineFor } from '../utils/waste-labels';
import { INPUT_LIMITS } from '../utils/input-limits';
import { Input } from '../components/ui/input';

const COLUMN = { display: 'flex', flexDirection: 'column' } as const;
const BLOCK: CSSProperties = {
  ...COLUMN,
  gap: 10,
  padding: 16,
  background: 'var(--color-bg-surface)',
  borderRadius: 'var(--radius-card)',
};
const CELL: CSSProperties = { textAlign: 'left', padding: '8px 4px', verticalAlign: 'top' };

const POINT_PAUSED = 'Điểm nhận đang tạm ngừng, hãy chọn điểm khác';
const POINT_QUOTA_FULL = 'Điểm này tạm hết hạn mức tháng này, hãy chọn điểm khác';

export function DeclaredCountedTable({ lines }: { lines: readonly WasteRequestLineDTO[] }) {
  if (lines.length === 0) {
    return (
      <Text variant="body-sm" tone="secondary">
        Yêu cầu này chưa có món nào
      </Text>
    );
  }
  return (
    <table aria-label="Đã khai và đã đếm" style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead>
        <tr style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
          <th scope="col" style={CELL}>
            <Text variant="caption" tone="secondary" as="span">Món</Text>
          </th>
          <th scope="col" style={CELL}>
            <Text variant="caption" tone="secondary" as="span">Đã khai</Text>
          </th>
          <th scope="col" style={CELL}>
            <Text variant="caption" tone="secondary" as="span">Đã đếm</Text>
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.itemId} style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
            <td style={CELL}>
              <Text variant="body-sm" as="span">{l.itemName}</Text>
            </td>
            <td style={CELL}>
              <Text variant="body-sm" as="span">{`${formatNumber(l.declaredQty)} ${l.unitLabel}`}</Text>
            </td>
            <td style={CELL}>
              <Text variant="body-sm" as="span">
                {l.receivedQty == null ? '—' : `${formatNumber(l.receivedQty)} ${l.unitLabel}`}
              </Text>
              {l.shortfallReason && (
                <Text variant="caption" tone="secondary" as="div">{SHORTFALL_LABELS[l.shortfallReason]}</Text>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Máy chủ từ chối kiểu dữ liệu cũ (yêu cầu đã huỷ, hết hạn, đã nhận hàng...): tải lại chi tiết yêu cầu và danh sách yêu cầu rồi mới nhả khoá
 * (tối đa `settleWithin`), kẻo nút sáng lại trên trạng thái cũ và khách bấm tiếp nhận đúng lời từ chối đó. Lỗi tạm thì không gọi hàm này.
 */
function refreshAfterRejection(qc: QueryClient, id: string): Promise<void> {
  return settleWithin(
    Promise.all([
      qc.invalidateQueries({ queryKey: WASTE_QUERY_KEYS.request(id) }),
      qc.invalidateQueries({ queryKey: WASTE_QUERY_KEYS.requests }),
    ]),
  );
}

const TRACKING_EMPTY = { carrier: '', code: '' };

function TrackingForm({
  id,
  liveCarrier,
  liveCode,
  onDone,
}: {
  id: string;
  liveCarrier: string;
  liveCode: string;
  onDone?: () => void;
}) {
  const qc = useQueryClient();
  const { openSnackbar } = useSnackbar();
  // Yêu cầu được hỏi lại mỗi 15 giây và sau lệnh bị từ chối: ô khách chưa gõ bám dữ liệu mới, ô đã gõ giữ chữ.
  const draft = useSyncedDraft(TRACKING_EMPTY, { carrier: liveCarrier, code: liveCode }, id);
  const { carrier, code } = draft.values;
  const m = useLockedMutation({
    mutationFn: () => setWasteTracking(id, { carrier: carrier.trim(), trackingCode: code.trim() }),
    onSuccess: async () => {
      await settleWithin(invalidateAfterWasteWrite(qc));
      openSnackbar({ text: 'Đã lưu mã vận đơn', type: 'success' });
      onDone?.();
    },
    onError: (e) => {
      openSnackbar({ text: getErrorMessage(e), type: 'error' });
      return isStaleStateError(e) ? refreshAfterRejection(qc, id) : undefined;
    },
  });
  const ready = carrier.trim() !== '' && code.trim() !== '';
  return (
    <div style={{ ...COLUMN, gap: 10 }}>
      <Field label="Hãng">
        <Input maxLength={INPUT_LIMITS.recycleCarrier} value={carrier} onChange={(e) => draft.set('carrier', e.target.value)} />
      </Field>
      <Field label="Mã vận đơn">
        <Input maxLength={INPUT_LIMITS.recycleTrackingCode} value={code} onChange={(e) => draft.set('code', e.target.value)} />
      </Field>
      <Button fullWidth disabled={!ready} loading={m.isPending} onPress={() => m.mutate()}>
        Đã gửi
      </Button>
    </div>
  );
}

export default function RecycleRequestPage() {
  const navigate = useNavigate();
  const goSmart = useSmartNavigate();
  const { openSnackbar } = useSnackbar();
  const qc = useQueryClient();
  const { id = '' } = useParams();
  const idRef = useRef(id);
  idRef.current = id;
  const phase = useAuthPhase();
  const cfg = usePublicConfig();

  const [qrOpen, setQrOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [editingTracking, setEditingTracking] = useState(false);

  useEffect(() => {
    if (phase === 'guest') navigate('/recycle', { replace: true });
  }, [phase, navigate]);

  const authed = phase === 'authenticated';
  // Còn chờ thì hỏi lại 15 giây một lần (5 giây khi đang mở mã QR) để thấy ngay lúc quầy xác nhận.
  const q = useQuery({
    queryKey: WASTE_QUERY_KEYS.request(id),
    queryFn: () => getWasteRequest(id),
    enabled: authed,
    refetchInterval: (query) => wasteRequestRefetchMs(query.state.data?.status, qrOpen),
  });
  const meQ = useQuery({ queryKey: WASTE_QUERY_KEYS.me, queryFn: getWasteMe, enabled: authed });
  const r: WasteRequestDetailDTO | undefined = q.data;
  const liveStatus = r?.status;
  useEffect(() => {
    if (!qrOpen || !liveStatus || liveStatus === 'OPEN') return;
    setQrOpen(false);
    // Quầy vừa cộng điểm: làm mới số dư và tiến tới quà trước khi sang màn kết quả, nếu không màn đó dùng lại số cũ còn tươi trong bộ nhớ.
    void invalidateAfterWasteWrite(qc);
    void qc.invalidateQueries({ queryKey: WASTE_QUERY_KEYS.rewards });
    if (liveStatus === 'COMPLETED') navigate(`/recycle/done/${id}`, { replace: true });
  }, [qrOpen, liveStatus, id, navigate, qc]);
  const pointsQ = useQuery({
    queryKey: WASTE_QUERY_KEYS.points(null),
    queryFn: () => getWastePoints(),
    enabled: authed && r?.method === 'DROP_OFF' && r.status === 'OPEN',
  });
  // Lệnh huỷ mang số lần mở tấm lúc gửi: khách tự đóng tấm rồi mở lại trong lúc lệnh còn bay thì phản hồi muộn không đóng tấm mới mở.
  const cancelSeq = useSheetSeq(cancelOpen);
  const cancel = useLockedMutation<WasteRequestDetailDTO, Error, string, number>({
    mutationFn: (rid: string) => cancelWasteRequest(rid),
    onMutate: () => cancelSeq.mark(),
    onSuccess: async (data, _rid, sent) => {
      await settleWithin(invalidateAfterWasteWrite(qc));
      if (cancelSeq.isCurrent(sent)) setCancelOpen(false);
      openSnackbar({ text: data.method === 'HOME_PICKUP' ? homePickupCancelDone(data.homePickup) : 'Đã huỷ yêu cầu', type: 'success' });
    },
    onError: (e, rid, sent) => {
      openSnackbar({ text: homePickupUnavailableText(e) ?? getErrorMessage(e), type: 'error' });
      const held = isStaleStateError(e) ? refreshAfterRejection(qc, rid) : undefined;
      if (!isServerRejection(e)) return held;
      // Tấm huỷ chỉ có nút Xác nhận: máy chủ từ chối hẳn (400/404/409/422) thì bấm lại nhận đúng lỗi đó. Đóng SAU khi yêu cầu mới về để nút báo bận tới lúc đó.
      // Màn có thể đã chuyển sang yêu cầu khác (cùng route, đổi id) nên chỉ đóng khi vẫn đang ở yêu cầu bị từ chối; id lấy từ biến của lệnh vì tuỳ chọn của
      // useMutation được cập nhật theo từng lần vẽ, `id` trong closure lúc này đã là id mới.
      return Promise.resolve(held).then(() => {
        if (idRef.current === rid && cancelSeq.isCurrent(sent)) setCancelOpen(false);
      });
    },
  });

  const shell = (content: ReactNode, title = 'Yêu cầu đổi rác', subtitle?: string) => (
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title={title} subtitle={subtitle} />
      <div style={{ ...COLUMN, padding: 16, paddingBottom: 48, gap: 16 }}>{content}</div>
    </Page>
  );

  if (phase === 'unavailable') return shell(<SessionUnavailable />);
  if (q.isError) {
    if (isNotFoundError(q.error)) {
      return shell(
        <EmptyState
          art="search"
          heading="Không tìm thấy yêu cầu"
          ctaLabel="Xem yêu cầu của tôi"
          onCta={() => navigate('/recycle/requests', { replace: true })}
        />,
      );
    }
    return shell(<ErrorState message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} />);
  }
  if (!r) return shell(<Skeleton height={120} />);

  const me = meQ.data;
  const open = r.status === 'OPEN';
  const editPath = `/recycle/r/${id}/edit`;
  const isHome = r.method === 'HOME_PICKUP';
  const canEdit =
    !isHome &&
    r.editable &&
    cfg.waste.enabled &&
    me?.programmeEnabled !== false &&
    !me?.blocked &&
    !(r.method !== 'DROP_OFF' && me?.shipLockedAt);
  const t = timelineFor(r);
  const closed = t ? null : closedLabel(r);
  const homeTimeline = isHome ? homePickupTimelineView(r) : null;
  const homeHints = homeTimeline
    ? Object.fromEntries(
        Object.entries(homeTimeline.hints).map(([i, h]) => [
          i,
          <Text key={i} variant="caption" tone="secondary" as="span" numeric>
            {[formatDateTime(h.at), h.extra].filter(Boolean).join(' · ')}
          </Text>,
        ]),
      )
    : undefined;
  const cancelCopy = isHome ? homePickupCancelCopy(r.code, r.homePickup) : null;

  const pauseFacts = {
    programmeEnabled: me?.programmeEnabled,
    blocked: me?.blocked,
    shipLockedAt: me?.shipLockedAt,
    cfg: { enabled: cfg.waste.enabled, pickup: cfg.waste.pickup, isLoaded: cfg.isLoaded },
  };
  const paused = isRequestPaused(r, pauseFacts);
  const pausedPickup = paused && r.method === 'PICKUP';
  const dropOffPaused = paused && r.method === 'DROP_OFF';

  const quotaFull =
    r.method === 'DROP_OFF' &&
    open &&
    r.pointAvailable &&
    (pointsQ.data ?? []).some((p) => p.id === r.point?.id && p.quotaFull);

  const cancelButton = (
    <Button variant="ghost" fullWidth onPress={() => setCancelOpen(true)} style={{ color: 'var(--color-text-danger)' }}>
      {isHome ? homePickupCopy.detail.cancel : 'Huỷ yêu cầu'}
    </Button>
  );
  const changePointButton = canEdit ? (
    <Button variant="secondary" fullWidth onPress={() => navigate(editPath)}>
      Đổi điểm nhận
    </Button>
  ) : null;

  const prep: string[] = [];
  for (const line of r.lines) {
    const text = me?.items.find((i) => i.id === line.itemId)?.prepInstructions;
    if (text && !prep.includes(text)) prep.push(text);
  }

  const recipient = r.point;
  const mailBlock =
    r.method === 'MAIL_IN' && open ? (
      <section style={BLOCK}>
        <Heading variant="display-md" as="p">{r.code}</Heading>
        <Text variant="body-sm">Ghi mã này lên kiện, mỗi kiện một yêu cầu</Text>
        {recipient && (
          <div data-recipient style={{ ...COLUMN, gap: 2 }}>
            <Text variant="body-md" style={{ fontWeight: 600 }}>{recipient.name}</Text>
            {recipient.phone && <Text variant="body-sm">{formatPhoneDisplay(recipient.phone)}</Text>}
            <Text variant="body-sm">{pointAddress(recipient)}</Text>
            <div style={{ marginTop: 8 }}>
              <Button
                variant="secondary"
                onPress={async () => {
                  if (await copyText([recipient.name, recipient.phone, pointAddress(recipient)].filter(Boolean).join('\n'))) {
                    openSnackbar({ text: 'Đã sao chép', type: 'success' });
                  }
                }}
              >
                Sao chép
              </Button>
            </div>
          </div>
        )}
        <Text variant="body-sm">Đóng gói không lẫn pin, hoá chất, vật nhọn, đồ ướt hoặc bẩn</Text>
        <Text variant="body-sm">Kho từ chối kiện còn cước phải trả khi nhận</Text>
        <Text variant="body-sm" tone="secondary">{`Nhập mã vận đơn đến hết ${dayMonth(r.expiresAt ?? r.createdAt)}`}</Text>
        <TrackingForm id={id} liveCarrier={r.carrier ?? ''} liveCode={r.trackingCode ?? ''} />
      </section>
    ) : null;

  const pickupBlock =
    r.method === 'PICKUP' && open ? (
      <section style={BLOCK}>
        <Heading variant="display-md" as="p">{r.code}</Heading>
        <Text variant="body-sm">Ghi mã này lên túi</Text>
        {r.orderCode ? (
          <Text variant="body-md" style={{ fontWeight: 600 }}>{`Đã gắn vào đơn ${r.orderCode}`}</Text>
        ) : pausedPickup ? (
          <>
            <Text variant="body-sm">
              {`Yêu cầu này chưa gắn được vào đơn lúc này và sẽ tự hết hạn ngày ${dayMonth(r.expiresAt ?? r.createdAt)}`}
            </Text>
            {r.cancellable && cancelButton}
          </>
        ) : (
          <>
            <Text variant="body-sm">Gắn yêu cầu này vào đơn mua kế tiếp ở bước thanh toán</Text>
            <Button fullWidth onPress={() => goSmart('/')}>Đi mua hàng</Button>
          </>
        )}
      </section>
    ) : null;

  const pointNotice =
    r.method === 'DROP_OFF' && open && (!r.pointAvailable || quotaFull) ? (
      <section style={BLOCK}>
        <Text variant="body-sm">{r.pointAvailable ? POINT_QUOTA_FULL : POINT_PAUSED}</Text>
        {changePointButton}
      </section>
    ) : null;

  const hoursLine = r.point ? [todayHoursText(r.point.openingHours, new Date()), openingStatus(r.point.openingHours, new Date()).text].filter(Boolean).join(' · ') : '';
  const stepHints =
    r.method === 'DROP_OFF' && open && r.point && r.pointAvailable && !quotaFull && !dropOffPaused
      ? {
          1: (
            <>
              <Text variant="caption" tone="secondary" as="span">{`Mang tới ${r.point.name} đến hết ${dayMonth(r.expiresAt ?? r.createdAt)}`}</Text>
              <Text variant="caption" tone="secondary" as="span">{pointAddress(r.point)}</Text>
              <Text variant="caption" tone="secondary" as="span">{hoursLine}</Text>
            </>
          ),
        }
      : undefined;
  const codeBlockShown = mailBlock !== null || pickupBlock !== null;

  return shell(
    <>
      {t && (
        <div>
          <Badge tone={paused ? 'warning' : 'brand'}>{requestStatusText(r, { blocked: !!me?.blocked, paused })}</Badge>
        </div>
      )}
      {mailBlock}
      {pickupBlock}
      {pointNotice}
      {paused && (
        <Text variant="body-sm" tone="secondary" as="p" style={{ margin: 0 }}>
          {pausedNote(r, pauseFacts, dayMonth(r.expiresAt ?? r.createdAt))}
        </Text>
      )}
      {t ? (
        <Timeline steps={TIMELINE_STEPS[r.method]} current={t.current} hints={homeHints ?? stepHints} />
      ) : (
        closed && (
          <section style={{ ...COLUMN, gap: 4 }}>
            <Heading variant="title-md" as="h2">{closed.label}</Heading>
            {closed.reason && <Text variant="body-sm" tone="secondary">{closed.reason}</Text>}
          </section>
        )
      )}
      {isHome && open && r.homePickup?.shipFeeCashMethod === 'BANK_TRANSFER' && !r.homePickup.shipFeeCashPaid && (
        <section style={BLOCK}>
          <HomePickupFeeQrCard requestId={r.id} />
        </section>
      )}
      {isHome && r.homePickup && (
        <section style={BLOCK}>
          <HomePickupDetail homePickup={r.homePickup} />
        </section>
      )}
      {isHome && r.cancellable && <div>{cancelButton}</div>}
      {open && !isHome && (
        <div style={{ ...COLUMN, gap: 10 }}>
          {r.method === 'DROP_OFF' &&
            (dropOffPaused ? (
              <Text variant="body-sm">Tạm chưa mang tới điểm được</Text>
            ) : (
              <Button fullWidth onPress={() => setQrOpen(true)}>Xem mã QR</Button>
            ))}
          {canEdit && (
            <Button variant="secondary" fullWidth onPress={() => navigate(editPath)}>
              Sửa món
            </Button>
          )}
          {r.cancellable && !pausedPickup && cancelButton}
        </div>
      )}
      {r.method === 'MAIL_IN' && r.trackingCode && (
        <section style={BLOCK}>
          <Heading variant="title-md" as="h2">Vận chuyển</Heading>
          <Text variant="body-md">{`${r.carrier ?? ''} · ${r.trackingCode}`}</Text>
          {r.status === 'IN_TRANSIT' &&
            (editingTracking ? (
              <TrackingForm
                id={id}
                liveCarrier={r.carrier ?? ''}
                liveCode={r.trackingCode}
                onDone={() => setEditingTracking(false)}
              />
            ) : (
              <div>
                <Button variant="secondary" onPress={() => setEditingTracking(true)}>Sửa</Button>
              </div>
            ))}
        </section>
      )}
      <DeclaredCountedTable lines={r.lines} />
      {t && r.status !== 'COMPLETED' && r.estimatedPoints > 0 && (
        <div style={{ textAlign: 'right' }}>
          <Text variant="body-md" as="div" numeric style={{ fontWeight: 600 }}>
            {pendingPointsText(formatPoints(r.estimatedPoints))}
          </Text>
          <Text variant="caption" tone="secondary" as="div">
            {WASTE_PENDING_POINTS_SUBNOTE}
          </Text>
        </div>
      )}
      {r.status === 'COMPLETED' && (
        <Button fullWidth onPress={() => navigate(`/recycle/done/${id}`)}>Xem kết quả cộng điểm</Button>
      )}
      <section style={{ ...COLUMN, gap: 8 }}>
        <SupportContact />
      </section>

      <BottomSheet
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        title="Mã đổi rác"
        footer={
          <Button fullWidth onPress={() => setQrOpen(false)}>
            Theo dõi yêu cầu
          </Button>
        }
      >
        <div style={{ ...COLUMN, alignItems: 'center', gap: 10, textAlign: 'center' }}>
          {!r.pointAvailable && (
            <>
              <Text variant="body-sm">{POINT_PAUSED}</Text>
              {changePointButton}
            </>
          )}
          <QrCode value={r.code} />
          <Heading variant="display-md" as="p">{r.code}</Heading>
          {r.point && (
            <div style={{ ...COLUMN, gap: 2 }}>
              <Text variant="body-md" style={{ fontWeight: 600 }}>{r.point.name}</Text>
              <Text variant="body-sm" tone="secondary">{pointAddress(r.point)}</Text>
              <Text variant="body-sm" tone="secondary">{hoursLine}</Text>
            </div>
          )}
          <Text variant="body-sm">{`Giữ chỗ tới ${formatDate(r.expiresAt)}`}</Text>
          {prep.map((p) => (
            <Text key={p} variant="body-sm">{p}</Text>
          ))}
          <Text variant="body-sm" tone="secondary">
            {dropOffCreditNote(r.receivedCredit)}
          </Text>
        </div>
      </BottomSheet>

      <BottomSheet
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={cancelCopy?.title ?? 'Huỷ yêu cầu này?'}
        footer={
          <Button variant="danger" fullWidth loading={cancel.isPending} onPress={() => cancel.mutate(id)}>
            {cancelCopy?.confirm ?? 'Xác nhận huỷ'}
          </Button>
        }
      >
        <Text variant="body-md">{cancelCopy?.body ?? `Mã ${r.code} sẽ hết hiệu lực. Bạn có thể tạo yêu cầu mới bất cứ lúc nào.`}</Text>
      </BottomSheet>
    </>,
    codeBlockShown ? 'Yêu cầu đổi rác' : r.code,
    METHOD_LABELS[r.method],
  );
}
