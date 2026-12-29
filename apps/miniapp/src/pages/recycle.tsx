import { Children, useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import { Page, useNavigate, useSnackbar } from 'zmp-ui';
import { useSmartNavigate } from '../lib/smart-nav';
import { offersTabHref } from '@tubutree/app-core/commerce/offers-hub';
import { pendingPointsBalanceLine, timelineCaption, wasteGiftLinks, wasteGuestCopy, wasteIntroCopy, wasteRulesSheetCopy } from '@tubutree/app-core/waste-copy';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { WasteItemDTO, WasteMeDTO, WasteMethod } from '@tubutree/shared-types';
import { getWasteCatalogue, getWasteMe, listWasteRequests, WASTE_QUERY_KEYS } from '../services/waste-api';
import { wasteRepeatOn } from '@tubutree/app-core/refill/refill-api';
import { lastCompletedRequest } from '@tubutree/app-core/refill/repeat-waste';
import { RepeatWasteCard } from '../components/refill/repeat-waste-card';
import { getLoyaltyRewards } from '../services/account-api';
import { getErrorMessage, getLoadErrorMessage } from '../services/api';
import { useAuthStore } from '../store/auth';
import { useRecycleLogin } from '../hooks/use-recycle-login';
import { trackRecycleStep } from '../services/recycle-funnel';
import { WasteItemThumb } from '../components/waste-item-thumb';
import { WasteRulesSheet, WasteStepStrip } from '../components/waste-steps';
import { RecyclePageSkeleton } from '../components/recycle-page-skeleton';
import { StickyActionBar } from '../components/ui/sticky-action-bar';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { usePublicConfig } from '../hooks/use-public-config';
import { SessionUnavailable } from '../components/ui/auth-gate';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { ErrorState } from '../components/ui/empty-state';
import { ListRow } from '../components/ui/list-row';
import { PageHeader } from '../components/ui/page-header';
import { ProgressBar } from '../components/ui/progress-bar';
import { Skeleton } from '../components/ui/skeleton';
import { Timeline } from '../components/ui/timeline';
import { Heading, Text } from '../components/ui/text';
import { formatPoints, formatVnd } from '../utils/format';
import { pointsSummary } from '../utils/points-lots';
import {
  METHOD_LABELS,
  PAUSED_TEXT,
  POINT_VALUE_VND,
  TIMELINE_STEPS,
  closedLabel,
  equivalentUnits,
  formatLineQty,
  nextRewardProgress,
  isRequestPaused,
  itemRuleNotes,
  requestStatusText,
  ruleText,
  timelineFor,
  impactLine,
} from '../utils/waste-labels';

const BLOCKED_TEXT = 'Tài khoản của bạn tạm không tham gia Đổi rác, liên hệ Tubu Tree';

const METHOD_FLAG = { DROP_OFF: 'dropoff', MAIL_IN: 'mailin', PICKUP: 'pickup', HOME_PICKUP: 'pickup' } as const;
const METHOD_ORDER: readonly WasteMethod[] = ['DROP_OFF', 'MAIL_IN', 'PICKUP', 'HOME_PICKUP'];
const METHOD_LINE: Record<WasteMethod, string> = {
  DROP_OFF: 'Miễn phí, nhận điểm khi người ở điểm xác nhận',
  MAIL_IN: 'Tự gửi qua hãng bất kỳ và tự trả phí ship',
  PICKUP: 'Miễn phí, bưu tá lấy khi giao đơn Tubu kế tiếp',
  HOME_PICKUP: 'Bưu tá tới tận nhà lấy, trừ phí ship bằng Điểm Xanh',
};

const SECTION_STYLE = { display: 'flex', flexDirection: 'column', gap: 8 } as const;

/**
 * Khối "Cách đổi": tiêu đề + nút "ⓘ Thể lệ" mở sheet, dải 3 bước có biểu tượng, rồi nút chính (nếu có).
 * Câu đầy đủ từng bước và các cách giao nằm trong sheet để màn chính chỉ còn một hàng bước và một nút.
 */
function HowTo({ methods = [], items, onRules, children }: { methods?: readonly WasteMethod[]; items?: readonly WasteItemDTO[]; onRules: () => void; children?: React.ReactNode }) {
  const cfg = usePublicConfig();
  const [open, setOpen] = useState(false);
  return (
    <section className="tubu-waste-howto">
      <div className="tubu-waste-howto-head">
        <Heading variant="title-md" as="h2">
          {wasteGuestCopy.stepsTitle}
        </Heading>
        <Button variant="ghost" icon={Info} onPress={() => setOpen(true)} style={{ flexShrink: 0 }}>
          {wasteRulesSheetCopy.button}
        </Button>
      </div>
      <WasteStepStrip flags={cfg.waste} />
      {children}
      <WasteRulesSheet
        open={open}
        onClose={() => setOpen(false)}
        steps={wasteIntroCopy(cfg.waste).steps}
        methods={methods.map((m) => ({ label: METHOD_LABELS[m], line: METHOD_LINE[m] }))}
        items={itemRuleNotes(items ?? [])}
        onFullRules={onRules}
      />
    </section>
  );
}

function NoticeCard({ text }: { text: string }) {
  return (
    <Card>
      <Text variant="body-md" as="div" style={{ fontWeight: 600 }}>
        {text}
      </Text>
    </Card>
  );
}

function RowsCard({ children }: { children: React.ReactNode }) {
  return (
    <Card padding={0}>
      {Children.toArray(children).map((row, i) => (
        <div key={i} style={{ padding: '0 var(--space-inset-page)', borderTop: i > 0 ? '1px solid var(--color-border-subtle)' : undefined }}>
          {row}
        </div>
      ))}
    </Card>
  );
}

function ItemList({ items }: { items: readonly WasteItemDTO[] }) {
  if (items.length === 0) return null;
  return (
    <section style={SECTION_STYLE}>
      <Heading variant="title-md" as="h2">
        {wasteGuestCopy.itemsTitle}
      </Heading>
      <Card>
        <div style={SECTION_STYLE}>
          {items.map((item) => (
            <div
              key={item.id}
              data-item
              data-status={item.status}
              aria-disabled={item.status === 'COMING_SOON' || undefined}
              style={{ display: 'flex', alignItems: 'center', gap: 12 }}
            >
              <WasteItemThumb item={item} size={40} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text variant="body-sm" as="span" tone={item.status === 'COMING_SOON' ? 'tertiary' : 'primary'} style={{ fontWeight: 600 }}>
                    {item.name}
                  </Text>
                  {item.status === 'COMING_SOON' && <Badge>Sắp nhận</Badge>}
                </div>
                <Text variant="caption" tone={item.status === 'COMING_SOON' ? 'tertiary' : 'secondary'} as="div">
                  {ruleText(item)}
                </Text>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </section>
  );
}

function GuestOverview({ items, onRules }: { items: readonly WasteItemDTO[] | undefined; onRules: () => void }) {
  const cfg = usePublicConfig();
  const intro = wasteIntroCopy(cfg.waste);
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Heading variant="title-md" as="h2">
          {wasteGuestCopy.introTitle}
        </Heading>
        <Text variant="body-sm" tone="secondary" as="p" style={{ margin: 0 }}>
          {intro.intro}
        </Text>
      </div>
      <HowTo items={items} onRules={onRules} />
      {items === undefined ? <Skeleton height={120} radius="var(--radius-card)" /> : <ItemList items={items} />}
    </>
  );
}

function RequestsBlock({ me, onOpen }: { me: WasteMeDTO; onOpen: (id: string) => void }) {
  const cfg = usePublicConfig();
  if (me.openRequests.length === 0) return null;
  return (
    <section style={SECTION_STYLE}>
      <Heading variant="title-md" as="h2">
        Yêu cầu đang xử lý
      </Heading>
      {me.openRequests.map((r) => {
        const tl = timelineFor(r);
        const closed = tl ? null : closedLabel({ ...r, rejectionReason: null, rejectionNote: null, reversedPoints: null, reversalReason: null });
        const subtitle = r.lines.map((l) => formatLineQty(l.itemName, l.declaredQty, l.unitLabel)).join(', ');
        const pauseCfg = { enabled: cfg.waste.enabled, pickup: cfg.waste.pickup, isLoaded: cfg.isLoaded };
        const paused = isRequestPaused(r, { programmeEnabled: me.programmeEnabled, blocked: me.blocked, shipLockedAt: me.shipLockedAt, cfg: pauseCfg });
        const status = requestStatusText(r, { blocked: me.blocked, paused });
        return (
          <Card key={r.id}>
            <ListRow title={`${r.code} · ${METHOD_LABELS[r.method]}`} subtitle={subtitle} trailing="chevron" onPress={() => onOpen(r.id)} />
            {tl ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div>
                  <Badge tone={paused ? 'warning' : 'brand'}>{status}</Badge>
                </div>
                <Timeline compact label={`Tiến độ ${r.code}`} steps={TIMELINE_STEPS[r.method]} current={tl.current} caption={timelineCaption(TIMELINE_STEPS[r.method], tl.current)} />
              </div>
            ) : (
              closed && (
                <Text variant="caption" tone="tertiary" as="div">
                  {closed.reason ? `${closed.label}: ${closed.reason}` : closed.label}
                </Text>
              )
            )}
          </Card>
        );
      })}
    </section>
  );
}

export default function RecyclePage() {
  const navigate = useNavigate();
  const goSmart = useSmartNavigate();
  const { openSnackbar } = useSnackbar();
  const qc = useQueryClient();
  const phase = useAuthPhase();
  const cfg = usePublicConfig();
  const ensurePhoneOrThrow = useAuthStore((s) => s.ensurePhoneOrThrow);

  useEffect(() => {
    trackRecycleStep('enter');
  }, []);

  const meQ = useQuery({ queryKey: WASTE_QUERY_KEYS.me, queryFn: getWasteMe, enabled: phase === 'authenticated' });
  const me = meQ.data;
  const fullPage = me?.programmeEnabled === true && me.eligibility === 'OK' && !me.blocked;
  // Cờ waste.repeat_request_enabled: khách đã có yêu cầu hoàn tất thấy "Gửi lại như lần trước" thay cho nút chính. Tắt thì không hỏi gì thêm.
  const repeatOn = wasteRepeatOn(cfg) && fullPage;
  const requestsQ = useQuery({ queryKey: WASTE_QUERY_KEYS.requests, queryFn: listWasteRequests, enabled: phase === 'authenticated' && repeatOn });
  const lastDone = repeatOn ? lastCompletedRequest(requestsQ.data) : null;
  const rewardsQ = useQuery({
    queryKey: WASTE_QUERY_KEYS.rewards,
    queryFn: getLoyaltyRewards,
    enabled: phase === 'authenticated' && fullPage,
  });

  const guestLogin = useRecycleLogin();
  const sharePhone = async () => {
    try {
      const phone = await ensurePhoneOrThrow();
      if (phone) {
        trackRecycleStep('phone_saved');
        await qc.invalidateQueries({ queryKey: ['waste'] });
      }
    } catch (e) {
      openSnackbar({ text: getErrorMessage(e), type: 'error' });
    }
  };

  const loginBar = (onPress: () => Promise<void>) => (
    <StickyActionBar
      summary={
        <Text variant="body-sm" tone="secondary" as="div">
          {wasteGuestCopy.whyPhone}
        </Text>
      }
      primary={
        <Button fullWidth onPress={onPress}>
          {wasteGuestCopy.loginButton}
        </Button>
      }
    />
  );

  const catalogueQ = useQuery({
    queryKey: [...WASTE_QUERY_KEYS.all, 'catalogue'],
    queryFn: getWasteCatalogue,
    enabled: phase === 'guest' && cfg.waste.enabled,
  });

  const showHistory = me?.eligibility === 'OK';
  const header = (
    <PageHeader
      title="Đổi rác lấy quà"
      actions={
        showHistory ? (
          <Button variant="ghost" style={{ padding: '0 8px', whiteSpace: 'nowrap', flex: '0 0 auto' }} onPress={() => navigate('/recycle/requests')}>
            Yêu cầu của tôi
          </Button>
        ) : undefined
      }
    />
  );
  const shell = (content: React.ReactNode, bar?: React.ReactNode) => (
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      {header}
      <div style={{ padding: 16, paddingBottom: bar ? 'calc(var(--sticky-bar-h, 9rem) + var(--space-gutter))' : 'calc(96px + var(--safe-bottom))', display: 'flex', flexDirection: 'column', gap: 16 }}>{content}</div>
      {bar}
    </Page>
  );

  // Lối sang quà, kể cả khi chương trình tạm dừng hay phần Đổi rác lỗi (quà nằm ở API khác); `mine` tắt khi chưa đăng nhập vì màn "Quà của tôi" cần tài khoản.
  const giftLinks = ({ giftNames, mine = true, extra }: { giftNames?: string; mine?: boolean; extra?: React.ReactNode } = {}) => (
    <RowsCard>
      <ListRow title={wasteGiftLinks.redeem} subtitle={giftNames || undefined} trailing="chevron" onPress={() => goSmart(offersTabHref('/offers', 'rewards'))} />
      {mine && <ListRow title={wasteGiftLinks.mine} trailing="chevron" onPress={() => navigate('/rewards/mine')} />}
      {extra}
    </RowsCard>
  );

  if (phase === 'loading' || (phase === 'authenticated' && meQ.isPending)) return <RecyclePageSkeleton />;
  if (phase === 'unavailable') return shell(<SessionUnavailable />);
  if (phase === 'guest') {
    if (!cfg.waste.enabled) {
      return shell(
        <>
          <NoticeCard text={PAUSED_TEXT} />
          {giftLinks({ mine: false })}
        </>,
      );
    }
    const guestItems = catalogueQ.data?.filter((i) => i.status !== 'HIDDEN').sort((a, b) => a.sortOrder - b.sortOrder);
    return shell(
      <>
        <GuestOverview items={catalogueQ.isError ? [] : guestItems} onRules={() => navigate('/recycle/rules')} />
        {giftLinks({ mine: false })}
      </>,
      loginBar(guestLogin),
    );
  }
  if (meQ.isError || !me) {
    return shell(
      <>
        <ErrorState message={getLoadErrorMessage(meQ.error)} onRetry={() => meQ.refetch()} />
        {giftLinks()}
      </>,
    );
  }

  const requestsBlock = <RequestsBlock me={me} onOpen={(id) => navigate(`/recycle/r/${id}`)} />;
  const recent = me.recentCompleted;
  const recentBlock =
    recent && recent.pointsAwarded != null && recent.pointsAwarded > 0 ? (
      <RowsCard>
        <ListRow
          title={`Vừa cộng ${formatPoints(recent.pointsAwarded)}`}
          subtitle={`${recent.code} · ${METHOD_LABELS[recent.method]}`}
          trailing="chevron"
          onPress={() => navigate(`/recycle/done/${recent.id}`)}
        />
      </RowsCard>
    ) : null;
  // Kho vẫn mở quầy khi chương trình tạm dừng hoặc khách bị khoá (15.1), nên lối vào không phụ thuộc hai nhánh đó.
  const deskRow =
    me.deskPoints.length > 0 ? (
      <RowsCard>
        <ListRow
          title="Nhận hàng tại điểm"
          subtitle={me.deskPoints.map((p) => p.name).join(', ')}
          trailing="chevron"
          onPress={() => navigate('/recycle/desk')}
        />
      </RowsCard>
    ) : null;
  if (!me.programmeEnabled) {
    return shell(
      <>
        {deskRow}
        <NoticeCard text={PAUSED_TEXT} />
        {requestsBlock}
        {giftLinks()}
      </>,
    );
  }
  if (me.eligibility !== 'OK') {
    return shell(
      <>
        {deskRow}
        <GuestOverview items={me.items.filter((i) => i.status !== 'HIDDEN')} onRules={() => navigate('/recycle/rules')} />
        {giftLinks()}
      </>,
      loginBar(sharePhone),
    );
  }
  if (me.blocked) {
    return shell(
      <>
        {deskRow}
        <NoticeCard text={BLOCKED_TEXT} />
        {requestsBlock}
        {giftLinks()}
      </>,
    );
  }

  const total = me.balance ? pointsSummary(me.balance).total : 0;
  const pendingLine = pendingPointsBalanceLine(me.pendingPoints);
  const items = [...me.items].sort((a, b) => a.sortOrder - b.sortOrder);
  const firstActive = items.find((i) => i.status === 'ACTIVE');
  const progress = nextRewardProgress(rewardsQ.data);
  const methods = METHOD_ORDER.filter((m) => {
    const flag = METHOD_FLAG[m];
    return cfg.waste[flag] && me.laneFlags[flag] && (m === 'DROP_OFF' || !me.shipLockedAt);
  });
  const impact = impactLine(me.impactGrams);
  const giftNames = rewardsQ.data?.rewards.slice(0, 2).map((r) => r.name).join(', ');

  return shell(
    <>
      {deskRow}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Text variant="caption" tone="tertiary" as="div">
            Điểm Xanh của bạn
          </Text>
          <Heading variant="display-md" as="p" className="tubu-nums">
            {formatPoints(total)}
          </Heading>
          {total > 0 && (
            <Text variant="body-sm" tone="secondary" as="div">
              {`Dùng như ${formatVnd(total * POINT_VALUE_VND)} khi mua sắm`}
            </Text>
          )}
          {pendingLine && (
            <Text variant="caption" tone="secondary" as="div" numeric>
              {pendingLine}
            </Text>
          )}
          {impact && (
            <div>
              <Text variant="body-sm" as="div">
                {impact}
              </Text>
              <Text variant="caption" tone="tertiary" as="div">
                Ước tính theo khối lượng trung bình
              </Text>
            </div>
          )}
          {progress && (
            <div>
              <ProgressBar value={progress.have} max={progress.cost} label={`Còn ${formatPoints(progress.missing)} tới ${progress.rewardName}`} />
              {firstActive && (
                <Text variant="caption" tone="tertiary" as="div" style={{ marginTop: 4 }}>
                  {`tương đương khoảng ${equivalentUnits(progress.missing, firstActive)} ${firstActive.name.toLowerCase()}`}
                </Text>
              )}
            </div>
          )}
        </div>
      </Card>

      {methods.length > 0 && (
        <HowTo methods={methods} items={items} onRules={() => navigate('/recycle/rules')}>
          {lastDone ? (
            <RepeatWasteCard request={lastDone} methodLabel={METHOD_LABELS[lastDone.method]} items={me.items} methods={methods} newHref="/recycle/new" />
          ) : (
            <Button fullWidth onPress={() => navigate('/recycle/new')}>
              Đổi rác ngay
            </Button>
          )}
        </HowTo>
      )}

      {recentBlock}

      {requestsBlock}

      <ItemList items={items} />

      {giftLinks({ giftNames, extra: methods.length === 0 && <ListRow title="Thể lệ chương trình" trailing="chevron" onPress={() => navigate('/recycle/rules')} /> })}
    </>,
  );
}
