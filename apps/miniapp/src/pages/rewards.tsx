import { useRef, useState } from 'react';
import { useNavigate, useSnackbar } from 'zmp-ui';
import { useTabParam } from '../hooks/use-tab-param';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gift, Info, Leaf, Sprout, Ticket } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { RedeemRewardResultDTO, RewardCatalogDTO, RewardItemDTO } from '@tubutree/shared-types';
import { guestPreviewCopy, previewAsCatalog } from '@tubutree/app-core/guest-preview';
import { loyaltyPreviewQuery } from '@tubutree/app-core/queries/loyalty';
import { couponUseCopy } from '@tubutree/app-core/coupon-use';
import {
  REWARD_TABS,
  WAREHOUSE_PICKUP_DONE,
  freeShipConfirmText,
  rewardPhoneVerifyCopy,
  rewardsGuideCopy,
  NEW_COUPON_PARAM,
  rewardDetailLines,
  rewardFreeShipNote,
  rewardPill,
  isWarehousePickup,
  openingHoursText,
  orderRewards,
  warehouseConfirmText,
} from '@tubutree/app-core/reward-rules';
import { getLoyalty, getLoyaltyRewards, lockedPointsNote, redeemLoyaltyReward, rewardCardState } from '../services/account-api';
import { buyTree } from '../services/game-api';
import { getErrorCode, getErrorMessage, getLoadErrorMessage, isServerRejection, isStaleStateError } from '../services/api';
import { coreHttp } from '../services/core-http';
import { WASTE_QUERY_KEYS, invalidateAfterRedeem } from '../services/waste-api';
import { useAuthStore } from '../store/auth';
import { usePublicConfig } from '../hooks/use-public-config';
import { useCouponUse } from '../hooks/use-coupon-use';
import { useIdempotencyKey } from '../hooks/use-idempotency-key';
import { rewardVoucherView } from '@tubutree/app-core/commerce/reward-voucher';
import { VoucherTicket } from '../components/ui/voucher-ticket';
import { GuestLinkCard } from '../components/home/guest-link-card';
import { AuthGate, useBlockedMessage } from '../components/ui/auth-gate';
import { Chip } from '../components/ui/chip';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Badge } from '../components/ui/badge';
import { BottomSheet } from '../components/ui/bottom-sheet';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { ErrorState } from '../components/ui/empty-state';
import { Icon } from '../components/ui/icon';
import { ListRow } from '../components/ui/list-row';
import { ProgressBar } from '../components/ui/progress-bar';
import { Skeleton } from '../components/ui/skeleton';
import { Heading, Text } from '../components/ui/text';
import { formatDate, formatNumber, formatPoints, formatVnd } from '../utils/format';
import { pointsSummary } from '../utils/points-lots';
import { pointsRulesNote } from '../utils/points-rules-note';
import { settleWithin } from '../utils/settle-within';
import { pointAddress } from '../utils/waste-labels';
import '../css/member-polish.css';
import { ORDERING_PAUSED_NOTICE_MINI } from '@tubutree/app-core/commerce/ordering-pause';
import { useOrderingPaused } from '../components/consult/ordering-paused';

export { REWARD_TABS, openingHoursText };

type RewardTabKey = (typeof REWARD_TABS)[number]['key'];
// `kind`, không phải `tab`: khối này nằm trong trang Ưu đãi, nơi `?tab=` đã là tab của trang.
const REWARD_TAB_KEYS: readonly RewardTabKey[] = REWARD_TABS.map((t) => t.key);

const COLUMN = { display: 'flex', flexDirection: 'column' } as const;

/** Khoá chung của mọi lệnh đổi quà: trang đọc `useIsMutating` để biết còn lệnh bay kể cả khi khung xác nhận đã gỡ. */
const REDEEM_MUTATION_KEY = ['loyalty-redeem'] as const;

type RedeemOutcome =
  | { kind: 'VOUCHER'; couponCode: string | null }
  | { kind: 'CLAIM'; code: string | null; claimExpiresAt: string | null }
  | { kind: 'TREE' };

function outcomeOf(reward: RewardItemDTO, res: RedeemRewardResultDTO | null): RedeemOutcome {
  if (reward.kind === 'TREE' || !res) return { kind: 'TREE' };
  if (reward.kind === 'VOUCHER') return { kind: 'VOUCHER', couponCode: res.coupon?.code ?? res.redemption.couponCode };
  return { kind: 'CLAIM', code: res.redemption.code, claimExpiresAt: res.redemption.claimExpiresAt };
}

interface RedeemConfirmProps {
  reward: RewardItemDTO;
  catalog: RewardCatalogDTO;
  idemKey: string;
  onRedeemed: () => void;
  onDone: (outcome: RedeemOutcome) => void;
  onCancel: () => void;
  onPhoneNotVerified?: () => void;
}

function RedeemConfirm({ reward, catalog, idemKey, onRedeemed, onDone, onCancel, onPhoneNotVerified }: RedeemConfirmProps) {
  const qc = useQueryClient();
  const { openSnackbar } = useSnackbar();
  const busyRef = useRef(false);
  const claimPoint = reward.kind === 'SEED_PACK' || reward.kind === 'GIFT' ? catalog.claimPoint : null;
  const freeNote = rewardFreeShipNote(reward, catalog, formatVnd);

  const redeem = useMutation({
    mutationKey: [...REDEEM_MUTATION_KEY, reward.id],
    mutationFn: async (): Promise<RedeemOutcome> => {
      if (reward.kind === 'TREE') {
        await buyTree(idemKey);
        return outcomeOf(reward, null);
      }
      return outcomeOf(reward, await redeemLoyaltyReward(reward.id, idemKey));
    },
    // Điểm đã trừ nên kết quả phải hiện ngay cả khi làm mới dữ liệu treo: chờ có hạn, không chờ vô hạn.
    onSuccess: async (outcome) => {
      onRedeemed();
      await settleWithin(invalidateAfterRedeem(qc));
      onDone(outcome);
    },
    // Máy chủ từ chối vì danh mục đã cũ (400/404/409: hết quà, hết điểm, vừa đổi): khoá giữ tới khi danh mục (tồn, số dư) làm mới về, chạm tiếp lúc này chỉ gửi lại đúng lệnh vừa bị từ chối.
    // Mất mạng, quá hạn, 5xx: điểm có thể đã trừ nên vẫn làm mới danh mục ở nền nhưng nhả khoá ngay (bấm lại phát lại đúng khoá cũ).
    onError: async (e) => {
      openSnackbar({ text: getErrorMessage(e), type: 'error' });
      const refresh = qc.invalidateQueries({ queryKey: WASTE_QUERY_KEYS.rewards });
      if (getErrorCode(e) === 'PHONE_NOT_VERIFIED') {
        await settleWithin(refresh);
        onCancel();
        onPhoneNotVerified?.();
        return;
      }
      if (isStaleStateError(e)) await settleWithin(refresh);
      // Lệnh bị từ chối hẳn (400/404/409/422) thì bấm lại đúng lệnh đó nhận đúng lỗi đó: đóng khung xác nhận, khách chọn lại trên danh mục mới. Lỗi mạng/5xx/401 giữ khung mở để thử lại.
      if (isServerRejection(e)) onCancel();
    },
    onSettled: () => {
      busyRef.current = false;
    },
  });

  const confirm = () => {
    if (busyRef.current) return;
    busyRef.current = true;
    redeem.mutate();
  };

  return (
    <div style={{ ...COLUMN, gap: 12 }}>
      <Text variant="body-md" as="div" style={{ fontWeight: 600 }}>{reward.name}</Text>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <Text variant="body-sm" tone="secondary" as="span">Điểm đổi</Text>
        <Text variant="body-sm" as="span">{`-${formatPoints(reward.pointsCost)}`}</Text>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <Text variant="body-sm" tone="secondary" as="span">Điểm còn lại</Text>
        <Text variant="body-sm" as="span">{formatPoints(Math.max(0, pointsSummary(catalog).total - reward.pointsCost))}</Text>
      </div>
      {isWarehousePickup(reward) && (
        <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>{warehouseConfirmText(claimPoint)}</Text>
      )}
      {freeNote && <Text variant="body-sm" tone="secondary" as="div">{freeShipConfirmText(freeNote)}</Text>}
      {claimPoint && (
        <div style={{ ...COLUMN, gap: 2 }}>
          <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>{claimPoint.name}</Text>
          <Text variant="caption" tone="secondary" as="div">{pointAddress(claimPoint)}</Text>
          <Text variant="caption" tone="secondary" as="div">{openingHoursText(claimPoint.openingHours)}</Text>
          <Text variant="caption" tone="secondary" as="div">{`Hạn nhận ${catalog.giftClaimDays} ngày`}</Text>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <Button
          variant="secondary"
          fullWidth
          aria-disabled={redeem.isPending || undefined}
          onPress={() => {
            if (!busyRef.current) onCancel();
          }}
        >
          Huỷ
        </Button>
        <Button fullWidth loading={redeem.isPending} onPress={confirm}>Xác nhận đổi</Button>
      </div>
    </div>
  );
}

const KIND_ICON: Record<RewardItemDTO['kind'], LucideIcon> = {
  VOUCHER: Ticket,
  TREE: Sprout,
  SEED_PACK: Leaf,
  GIFT: Gift,
};

/** Phần nút của thẻ quà theo trạng thái (Đổi, Đã hết, Chờ mở khoá, Cần thêm): dùng chung cho thẻ và chân sheet chi tiết. */
function RewardAction({ s, preview, onRedeem }: { s: ReturnType<typeof rewardCardState>; preview: boolean; onRedeem: () => void }) {
  if (s.kind === 'soldOut') return <Badge>Đã hết</Badge>;
  if (preview) return null;
  if (s.kind === 'redeem') return <Button style={{ minWidth: 88 }} onPress={onRedeem}>Đổi</Button>;
  if (s.kind === 'needPhoneVerify') return <Button disabled>Đổi</Button>;
  if (s.kind === 'locked') return <Button disabled>Chờ mở khoá điểm</Button>;
  return <Text variant="caption" tone="secondary" as="div" numeric>{`Cần thêm ${formatNumber(s.missing)} điểm`}</Text>;
}

/**
 * Thẻ quà gọn: biểu tượng, tên, viên giá điểm, tối đa một viên ngắn (`rewardPill`) và nút Đổi. Câu dài (mô tả, ghi chú hạng, nơi nhận, cách nhận)
 * nằm trong sheet chi tiết: quà có nội dung thêm thì tên là nút phủ cả thẻ (`.tubu-reward-hit`), nút Đổi đứng trên lớp phủ.
 */
function RewardCard({ reward, catalog, onRedeem, onDetail, preview = false }: { reward: RewardItemDTO; catalog: RewardCatalogDTO; onRedeem: () => void; onDetail: () => void; preview?: boolean }) {
  const s = rewardCardState(reward, catalog);
  const freeNote = preview ? null : rewardFreeShipNote(reward, catalog, formatVnd);
  const pill = rewardPill(reward, { covered: freeNote !== null, formatNumber });
  const hasDetail = rewardDetailLines(reward, { freeNote, formatNumber }).length > 0;
  const paused = useOrderingPaused();
  if (reward.kind === 'VOUCHER') {
    const { view, reason } = rewardVoucherView(reward, s, { price: formatPoints(reward.pointsCost), pill, formatNumber });
    const primary = preview || paused || s.kind === 'soldOut' || s.kind === 'need' ? undefined : { label: s.kind === 'locked' ? 'Chờ mở khoá điểm' : 'Đổi', onClick: onRedeem };
    return (
      <div data-reward style={{ ...COLUMN, gap: 'var(--space-inline-sm)' }}>
        <VoucherTicket
          voucher={preview && s.kind !== 'soldOut' ? { ...view, state: 'saved' } : view}
          variant="ticket"
          primary={primary}
          reason={!preview && s.kind === 'need' ? reason : undefined}
          onDetail={hasDetail ? onDetail : undefined}
        />
        {!preview && s.kind === 'need' && <ProgressBar value={reward.pointsCost - s.missing} max={reward.pointsCost} ariaLabel={`${reward.name}: điểm đang có so với điểm cần để đổi`} />}
      </div>
    );
  }
  return (
    <Card variant="outline" style={{ position: 'relative' }}>
      <div data-reward className="tubu-reward-card">
        <div className="tubu-reward-row">
          <span data-testid="reward-icon" className="tubu-reward-icon">
            <Icon icon={KIND_ICON[reward.kind]} tone="brand" />
          </span>
          <div className="tubu-reward-main">
            <Text variant="body-md" as="div" numeric className="tubu-reward-title" style={{ fontWeight: 600 }}>
              {hasDetail ? (
                <button type="button" className="tubu-reward-hit" aria-haspopup="dialog" onClick={onDetail}>
                  {reward.name}
                  <span className="tubu-reward-info">
                    <Icon icon={Info} size="sm" tone="muted" />
                  </span>
                </button>
              ) : (
                reward.name
              )}
            </Text>
            <div className="tubu-reward-meta">
              <span className="tubu-reward-points" data-testid="reward-points">{formatPoints(reward.pointsCost)}</span>
              {pill && <span className="tubu-reward-pill" data-testid="reward-pill">{pill}</span>}
            </div>
          </div>
          <div className="tubu-reward-cta">
            <RewardAction s={s} preview={preview} onRedeem={onRedeem} />
          </div>
        </div>
        {!preview && s.kind === 'need' && <ProgressBar value={reward.pointsCost - s.missing} max={reward.pointsCost} ariaLabel={`${reward.name}: điểm đang có so với điểm cần để đổi`} />}
      </div>
    </Card>
  );
}

/** Danh sách thẻ quà kèm MỘT sheet chi tiết (mô tả, ghi chú, nơi nhận) dùng chung; chân sheet có nút Đổi khi quà đổi được. */
function RewardList({ rewards, catalog, onRedeem, preview = false }: { rewards: readonly RewardItemDTO[]; catalog: RewardCatalogDTO; onRedeem: (r: RewardItemDTO) => void; preview?: boolean }) {
  const [detail, setDetail] = useState<RewardItemDTO | null>(null);
  const shown = useLastNonNull(detail);
  const s = shown ? rewardCardState(shown, catalog) : null;
  const paused = useOrderingPaused();
  const lines = shown ? rewardDetailLines(shown, { freeNote: preview ? null : rewardFreeShipNote(shown, catalog, formatVnd), formatNumber }) : [];
  return (
    <>
      {paused && rewards.some((r) => r.kind === 'VOUCHER') && (
        <div role="status">
          <Text variant="body-sm" tone="secondary" as="p">
            {ORDERING_PAUSED_NOTICE_MINI}
          </Text>
        </div>
      )}
      <div style={{ ...COLUMN, gap: 12 }}>
        {rewards.map((r) => (
          <RewardCard key={r.id} reward={r} catalog={catalog} onRedeem={() => onRedeem(r)} onDetail={() => setDetail(r)} preview={preview} />
        ))}
      </div>
      <BottomSheet
        open={detail !== null}
        onClose={() => setDetail(null)}
        title={shown?.name ?? ''}
        footer={
          shown && s && !preview && s.kind === 'redeem' && !(paused && shown.kind === 'VOUCHER') ? (
            <Button
              fullWidth
              onPress={() => {
                setDetail(null);
                onRedeem(shown);
              }}
            >
              {`Đổi · ${formatPoints(shown.pointsCost)}`}
            </Button>
          ) : (
            <Button fullWidth variant="secondary" onPress={() => setDetail(null)}>
              Đóng
            </Button>
          )
        }
      >
        {shown && (
          <div style={{ ...COLUMN, gap: 'var(--space-stack-sm)' }} data-testid="reward-detail">
            <div className="tubu-reward-meta">
              <span className="tubu-reward-points">{formatPoints(shown.pointsCost)}</span>
            </div>
            {lines.map((l) => (
              <Text key={l} variant="body-sm" tone="secondary" as="p">
                {l}
              </Text>
            ))}
          </div>
        )}
      </BottomSheet>
    </>
  );
}

/** Giữ giá trị khác null gần nhất: sheet còn chạy hoạt ảnh đóng sau khi state về null, nội dung không được biến mất giữa chừng. */
function useLastNonNull<T>(value: T | null): T | null {
  const ref = useRef<T | null>(value);
  if (value !== null) ref.current = value;
  return ref.current;
}

function RewardResult({ outcome, onClose }: { outcome: RedeemOutcome | null; onClose: () => void }) {
  const navigate = useNavigate();
  const { apply } = useCouponUse();
  const go = (path: string) => {
    onClose();
    navigate(path);
  };
  return (
    <BottomSheet open={outcome !== null} onClose={onClose} title="Đổi quà thành công">
      {outcome?.kind === 'VOUCHER' && (
        <div style={{ ...COLUMN, gap: 12 }}>
          <Text variant="body-md" as="div">{`Mã ${outcome.couponCode ?? ''} đã vào ví mã giảm giá`}</Text>
          {outcome.couponCode && <Button onPress={() => apply(outcome.couponCode ?? '', onClose)}>{couponUseCopy.use}</Button>}
          <Button variant="secondary" onPress={() => go(outcome.couponCode ? `/rewards/mine?${NEW_COUPON_PARAM}=${encodeURIComponent(outcome.couponCode)}` : '/rewards/mine')}>Xem ví mã</Button>
        </div>
      )}
      {outcome?.kind === 'CLAIM' && (
        <div style={{ ...COLUMN, gap: 12 }}>
          <Heading variant="display-md" as="p">{outcome.code ?? ''}</Heading>
          <Text variant="body-md" as="div">{WAREHOUSE_PICKUP_DONE}</Text>
          {outcome.claimExpiresAt && <Text variant="body-sm" tone="secondary" as="div">{`Hạn nhận ${formatDate(outcome.claimExpiresAt)}`}</Text>}
          <Button onPress={() => go('/rewards/mine')}>Quà của tôi</Button>
        </div>
      )}
      {outcome?.kind === 'TREE' && <Text variant="body-md" as="div">Bạn đã góp một cây vào quỹ trồng cây của Tubu</Text>}
    </BottomSheet>
  );
}

function RewardsBody() {
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const qc = useQueryClient();
  const ensurePhoneOrThrow = useAuthStore((s) => s.ensurePhoneOrThrow);
  const verifyBannerRef = useRef<HTMLDivElement | null>(null);
  const [verifyingPhone, setVerifyingPhone] = useState(false);
  const rewardsQ = useQuery({ queryKey: WASTE_QUERY_KEYS.rewards, queryFn: getLoyaltyRewards });
  const loyaltyQ = useQuery({ queryKey: ['loyalty'], queryFn: getLoyalty });
  const cfg = usePublicConfig();
  const [tab, setTab] = useTabParam(REWARD_TAB_KEYS, REWARD_TABS[0].key, 'kind');
  const [confirmReward, setConfirmReward] = useState<RewardItemDTO | null>(null);
  const [result, setResult] = useState<RedeemOutcome | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  // Giữ khoá ở thân trang để đóng khung rồi mở lại cùng quà sau lỗi mạng vẫn gửi đúng khoá cũ: máy chủ có thể đã trừ điểm.
  const idem = useIdempotencyKey({ rewardId: confirmReward?.id ?? null });
  // Đang có lệnh đổi bay: không đóng khung xác nhận, kẻo mở lại thấy nút sáng và gửi thêm một lệnh (cùng khoá) trong khi lệnh đầu chưa xong.
  const redeeming = useIsMutating({ mutationKey: REDEEM_MUTATION_KEY }) > 0;

  if (rewardsQ.isError && !rewardsQ.data) return <ErrorState message={getLoadErrorMessage(rewardsQ.error)} onRetry={() => rewardsQ.refetch()} />;
  const c = rewardsQ.data;
  if (!c) return <div style={{ padding: 16 }}><Skeleton height={120} /></div>;

  const kinds: readonly string[] = REWARD_TABS.find((t) => t.key === tab)?.kinds ?? [];
  const shown = orderRewards(c.rewards.filter((r) => kinds.includes(r.kind)), c);
  const showPhoneBanner = c.phoneVerified === false && shown.some(isWarehousePickup);
  const total = pointsSummary(c).total;
  const rulesNote = cfg.isLoaded ? pointsRulesNote(cfg.loyalty) : null;
  const lockedNote = loyaltyQ.data ? lockedPointsNote(loyaltyQ.data) : null;

  const scrollToVerifyBanner = () => {
    requestAnimationFrame(() => {
      verifyBannerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    });
  };

  const verifyPhone = async () => {
    if (verifyingPhone) return;
    setVerifyingPhone(true);
    try {
      const phone = await ensurePhoneOrThrow({ reverify: true });
      if (phone) {
        await Promise.all([
          qc.invalidateQueries({ queryKey: WASTE_QUERY_KEYS.rewards }),
          qc.invalidateQueries({ queryKey: ['loyalty'] }),
        ]);
      }
    } catch (e) {
      openSnackbar({ text: getErrorMessage(e), type: 'error' });
    } finally {
      setVerifyingPhone(false);
    }
  };

  return (
    <div style={{ ...COLUMN, padding: 16, paddingBottom: 48, gap: 16 }}>
      <div style={{ ...COLUMN, gap: 4 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Heading variant="display-md" as="div" className="tubu-nums">{formatPoints(total)}</Heading>
          <Button variant="ghost" icon={Info} onPress={() => setRulesOpen(true)} style={{ flexShrink: 0 }}>{rewardsGuideCopy.rulesButton}</Button>
        </div>
        {c.redeemablePoints !== total && (
          <Text variant="body-sm" tone="secondary" as="div">{`Đổi quà dùng được ${formatPoints(c.redeemablePoints)}`}</Text>
        )}
        {lockedNote && <Text variant="caption" tone="tertiary" as="div">{lockedNote}</Text>}
      </div>
      {total === 0 && (
        <Card variant="outline">
          <div style={{ ...COLUMN, gap: 8 }}>
            <Heading variant="title-sm" as="h2">{rewardsGuideCopy.earnTitle}</Heading>
            {rewardsGuideCopy.earnItems.map((line) => (
              <Text key={line} variant="body-sm" tone="secondary" as="div">{line}</Text>
            ))}
            <Button variant="secondary" fullWidth onPress={() => navigate('/loyalty')}>{rewardsGuideCopy.earnCta}</Button>
          </div>
        </Card>
      )}
      <BottomSheet open={rulesOpen} onClose={() => setRulesOpen(false)} title={rewardsGuideCopy.rulesTitle}>
        <div style={{ ...COLUMN, gap: 8 }}>
          {rulesNote && <Text variant="body-sm" tone="secondary" as="div">{rulesNote}</Text>}
          {c.pointsConvertedBalance > 0 && (
            <Text variant="body-sm" tone="secondary" as="div">
              Điểm không hết hạn chỉ dùng khi thanh toán và góp quỹ trồng cây, không dùng để đổi mã giảm giá hay quà.
            </Text>
          )}
        </div>
      </BottomSheet>
      <ListRow icon={<Icon icon={Gift} tone="brand" />} title="Quà của tôi" trailing="chevron" onPress={() => navigate('/rewards/mine')} />
      <KindChips value={tab} onChange={setTab} />
      {showPhoneBanner && (
        <div ref={verifyBannerRef} data-testid="rewards-phone-verify-banner">
          <Card variant="outline">
            <div style={{ ...COLUMN, gap: 'var(--space-inline-sm)' }}>
              <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>
                {rewardPhoneVerifyCopy.notice}
              </Text>
              <Button variant="secondary" fullWidth loading={verifyingPhone} onPress={verifyPhone}>
                {rewardPhoneVerifyCopy.miniCta}
              </Button>
            </div>
          </Card>
        </div>
      )}
      {shown.length === 0 ? (
        <Text variant="body-sm" tone="secondary" as="div">Chưa có quà trong mục này</Text>
      ) : (
        <RewardList rewards={shown} catalog={c} onRedeem={setConfirmReward} />
      )}
      <BottomSheet
        open={confirmReward !== null}
        onClose={() => {
          if (!redeeming) setConfirmReward(null);
        }}
        dismissible={!redeeming}
        title="Xác nhận đổi quà"
      >
        {confirmReward && (
          <RedeemConfirm
            reward={confirmReward}
            catalog={c}
            idemKey={idem.key}
            onRedeemed={idem.rotate}
            onDone={(outcome) => {
              setConfirmReward(null);
              setResult(outcome);
            }}
            onCancel={() => setConfirmReward(null)}
            onPhoneNotVerified={scrollToVerifyBanner}
          />
        )}
      </BottomSheet>
      <RewardResult outcome={result} onClose={() => setResult(null)} />
    </div>
  );
}

/** Khách chưa đăng nhập: xem được quà đổi bằng Điểm Xanh nhưng chưa đổi được. */
function GuestRewards() {
  const q = useQuery(loyaltyPreviewQuery(coreHttp));
  const blocked = useBlockedMessage();
  const login = useAuthStore((s) => s.login);
  const [tab, setTab] = useTabParam(REWARD_TAB_KEYS, REWARD_TABS[0].key, 'kind');
  const kinds: readonly string[] = REWARD_TABS.find((t) => t.key === tab)?.kinds ?? [];
  const shown = q.data ? q.data.rewards.filter((r) => kinds.includes(r.kind)) : [];
  const catalog = q.data ? previewAsCatalog(q.data) : null;
  return (
    <div style={{ paddingBottom: 48 }}>
    <div style={{ ...COLUMN, padding: 16, paddingBottom: 0, gap: 16 }}>
      {q.isError && !q.data ? (
        <ErrorState message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : !catalog ? (
        <Skeleton height={120} />
      ) : (
        <>
          <KindChips value={tab} onChange={setTab} />
          {shown.length === 0 ? (
            <Text variant="body-sm" tone="secondary" as="div">Chưa có quà trong mục này</Text>
          ) : (
            <RewardList rewards={shown} catalog={catalog} onRedeem={() => undefined} preview />
          )}
        </>
      )}
    </div>
    <GuestLinkCard title={fillCopy('rewards.guestTitle')} body={blocked ?? guestPreviewCopy.hint} cta={fillCopy('login.cta')} onLogin={login} />
    </div>
  );
}

/** Loại quà lọc bằng chip: Ưu đãi đã có một hàng tab ngay trên. */
function KindChips({ value, onChange }: { value: RewardTabKey; onChange: (key: RewardTabKey) => void }) {
  return (
    <div role="group" aria-label="Loại quà" style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-inline-sm)' }}>
      {REWARD_TABS.map((t) => (
        <Chip key={t.key} selected={t.key === value} onPress={() => onChange(t.key)}>
          {t.label}
        </Chip>
      ))}
    </div>
  );
}

/** Thân Kho quà ở tab Đổi quà của Ưu đãi (`/rewards` cũ chỉ còn là chuyển hướng tới tab này). */
export function RewardsView() {
  return (
    <AuthGate guest={<GuestRewards />}>
      <RewardsBody />
    </AuthGate>
  );
}
