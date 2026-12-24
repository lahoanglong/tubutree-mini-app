import type { CSSProperties, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Page } from 'zmp-ui';
import { useInfiniteQuery, useQuery, type UseInfiniteQueryResult, type InfiniteData } from '@tanstack/react-query';
import { walletCopy } from '@tubutree/app-core/account-copy';
import { loadMoreFailed } from '@tubutree/app-core/client-copy';
import { CheckCircle2, ChevronRight, Clock, History, Leaf, ShoppingBag, Wallet, type LucideIcon } from 'lucide-react';
import { getWallet, getWalletTransactions, getLoyalty, type WalletTxnPage } from '../services/account-api';
import { getLoadErrorMessage } from '../services/api';
import { useAuthStore } from '../store/auth';
import { AuthPhaseView } from '../components/ui/auth-gate';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { walletTxLabel, formatWalletTxTime, walletNegativeNote } from '../utils/wallet-rules';
import { formatVnd, formatPoints } from '../utils/format';
import { uniqueById } from '../utils/unique-by-id';
import { FIRST_PAGE, nextPageParam } from '../utils/keyset-paging';
import { convertedPointsNote, marketplacePointsNote, pointsSummary } from '../utils/points-lots';
import { CASHBACK_ENABLED } from '../utils/features';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { ErrorState } from '../components/ui/empty-state';
import { Icon } from '../components/ui/icon';
import { PageHeader } from '../components/ui/page-header';
import { rowKeyboardProps } from '../components/ui/row-keyboard';
import { Skeleton } from '../components/ui/skeleton';
import { Text } from '../components/ui/text';
import { viProfile } from '../i18n/vi-account';
import { COMMISSION_PENDING_LABEL, COMMISSION_PENDING_NOTE } from '@tubutree/app-core/ctv-dashboard';

const CARD: CSSProperties = {
  background: 'var(--color-bg-surface)',
  borderRadius: 'var(--radius-card)',
  boxShadow: 'var(--elevation-1)',
};

// Chú thích dưới thẻ: lùi 4px cho thẳng mép chữ trong thẻ (thẻ bo góc làm chữ nhìn như lệch trái).
const CAPTION_BELOW: CSSProperties = { marginTop: 6, paddingLeft: 4 };

export default function WalletPage() {
  const navigate = useNavigate();
  // enabled theo trạng thái auth: nếu fetch trước khi restore() xong → 401 → (retry:false) kẹt
  // error vĩnh viễn dù login thành công ~200ms sau → màn Ví "trắng". Chờ authenticated rồi mới fetch.
  const phase = useAuthPhase();
  const authed = phase === 'authenticated';
  const isCommissionRole = useAuthStore((s) => s.user?.role === 'AFFILIATE' || s.user?.role === 'DEALER');
  const walletQ = useQuery({ queryKey: ['wallet'], queryFn: getWallet, enabled: authed });
  const txQ = useInfiniteQuery({
    // Khoá con của ['wallet'] → làm mới ['wallet'] cũng làm mới sao kê.
    queryKey: ['wallet', 'transactions'],
    queryFn: ({ pageParam }) => (pageParam.cursor ? getWalletTransactions(pageParam.page, 20, pageParam.cursor) : getWalletTransactions(pageParam.page)),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: nextPageParam,
    enabled: authed,
  });
  const loyaltyQ = useQuery({ queryKey: ['loyalty'], queryFn: getLoyalty, enabled: authed });

  const w = walletQ.data;
  const loyalty = loyaltyQ.data;

  // Khách thường không có hoa hồng: hai thẻ 0đ chỉ khiến tiền hoàn bị hiểu thành hoa hồng.
  // Vẫn hiện khi còn khoản hoa hồng thật dù role chưa khớp (tiền của khách không được giấu).
  const showCommission = isCommissionRole || (w?.commissionPending ?? 0) > 0 || (w?.commissionApproved ?? 0) > 0;
  const points = loyalty ? pointsSummary(loyalty) : null;
  const convertedNote = convertedPointsNote(points?.converted);
  const marketplaceNote = marketplacePointsNote(points?.marketplace);
  // Ví 0đ và chưa có biến động: nói tiền vào Ví từ đâu thay cho câu chung chung và khối Mẹo (trùng ý).
  const walletEmpty = !!w && w.walletBalance === 0 && txQ.isSuccess && (txQ.data?.pages[0]?.data.length ?? 0) === 0;

  const pageSkeleton = (
    <div style={{ padding: 16, gap: 12, display: 'flex', flexDirection: 'column' }}>
      <Skeleton height={140} radius="var(--radius-card)" />
      <Skeleton height={110} radius="var(--radius-card)" />
      <Skeleton height={90} radius="var(--radius-card)" />
    </div>
  );

  return (
    <Page className="tubu-nums" style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title={viProfile.wallet} />
      {phase !== 'authenticated' ? (
        <AuthPhaseView phase={phase} loading={pageSkeleton} />
      ) : walletQ.isLoading ? (
        pageSkeleton
      ) : walletQ.isError && !w ? (
        <div style={{ padding: 24 }}>
          <ErrorState message={getLoadErrorMessage(walletQ.error)} onRetry={() => walletQ.refetch()} />
        </div>
      ) : w ? (
        <>
          {/* Ví Tubu (tiền thật) */}
          <div style={{ padding: '16px 16px 8px' }}>
            <div
              style={{
                padding: 20,
                background: 'linear-gradient(135deg, var(--forest-600), var(--forest-700))',
                borderRadius: 'var(--radius-card)',
                boxShadow: 'var(--elevation-2)',
              }}
            >
              <Text variant="body-sm" tone="inverse" as="div">
                Ví Tubu (số dư khả dụng)
              </Text>
              <Text
                variant="price-xl"
                tone="inverse"
                as="div"
                style={{ fontSize: 'var(--type-display-lg-size)', lineHeight: 'var(--type-display-lg-lh)', marginTop: 4 }}
              >
                {formatVnd(w.walletBalance)}
              </Text>
            </div>
            <Text variant="caption" tone="tertiary" as="div" style={CAPTION_BELOW}>
              {walletNegativeNote(w.walletBalance) ??
                (walletEmpty
                ? walletCopy.empty
                : showCommission
                ? `Tiền thật từ hoa hồng${CASHBACK_ENABLED ? ' & hoàn tiền sàn ngoài' : ''} — dùng để trả tiền hàng trên website.`
                : 'Dùng để trả tiền hàng ở bước thanh toán trên website')}
            </Text>
          </div>

          {/* Điểm Xanh (đổi giảm giá) */}
          <div style={{ padding: '0 16px 8px' }}>
            <div
              role="button"
              {...rowKeyboardProps()}
              className="tubu-press"
              onClick={() => navigate('/loyalty')}
              style={{ ...CARD, padding: 16, display: 'flex', alignItems: 'center', gap: 12 }}
            >
              <IconBubble>
                <Icon icon={Leaf} size="md" tone="brand" />
              </IconBubble>
              <div style={{ flex: 1, minWidth: 0 }}>
                <Text variant="body-sm" tone="tertiary" as="div">
                  Điểm Xanh (đổi giảm giá)
                </Text>
                {/* Hạng nằm dưới số, không cùng hàng: ở 390px cột số chỉ còn ~120px nên số bị gãy "130.000 / điểm". */}
                <Text variant="price-xl" as="div" style={{ whiteSpace: 'nowrap' }}>
                  {points ? formatPoints(points.total) : '—'}
                </Text>
                {loyalty?.tier && (
                  <Badge tone="brand" style={{ marginTop: 4, display: 'block', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', boxSizing: 'border-box', width: 'fit-content' }}>
                    {loyalty.tier.name}
                  </Badge>
                )}
                {(convertedNote || marketplaceNote) && (
                  <Text variant="caption" tone="secondary" as="div" style={{ marginTop: 4 }}>
                    {convertedNote && <div>{convertedNote}</div>}
                    {marketplaceNote && <div data-testid="marketplace-points-note">{marketplaceNote}</div>}
                  </Text>
                )}
              </div>
              <Icon icon={ChevronRight} size="sm" tone="muted" style={{ flex: '0 0 auto' }} />
            </div>
            <Text variant="caption" tone="tertiary" as="div" style={CAPTION_BELOW}>
              Tích từ mỗi đơn đã giao — đổi giảm giá cho đơn sau &amp; lên hạng thành viên.
            </Text>
            {convertedNote && (
              <Text variant="caption" tone="tertiary" as="div" style={{ marginTop: 2, paddingLeft: 4 }}>
                Điểm không hết hạn dùng trả đơn hàng tới 100% giá trị hàng và góp quỹ trồng cây. Không rút ra tiền.
              </Text>
            )}
          </div>

          {/* Nguồn tiền chờ */}
          {showCommission && (
            <div style={{ margin: '0 16px 12px', display: 'flex', gap: 10 }}>
              {/* Cùng câu với trang CTV; có tiền chờ thì chạm để xem từng khoản ở tab Hoa hồng. */}
              <SourceCard
                label={COMMISSION_PENDING_LABEL}
                value={w.commissionPending}
                Icon={Clock}
                note={COMMISSION_PENDING_NOTE}
                hint={w.commissionPending > 0 ? 'Xem chi tiết →' : undefined}
                onClick={w.commissionPending > 0 ? () => navigate('/affiliate?tab=commission') : undefined}
              />
              {/* Hoa hồng APPROVED còn ở đây là phần chưa tự vào Ví (cờ tự chuyển tắt, thiếu MST hoặc lỗi): CTV bấm "Chuyển vào Ví" ở trang Cộng tác viên. */}
              <SourceCard
                label="Hoa hồng có thể chuyển vào Ví"
                value={w.commissionApproved}
                Icon={CheckCircle2}
                hint={w.commissionApproved > 0 ? 'Chuyển vào Ví →' : undefined}
                onClick={w.commissionApproved > 0 ? () => navigate('/affiliate') : undefined}
              />
            </div>
          )}

          {/* Khoản đã duyệt còn chờ về Ví là tiền của khách nên vẫn hiện dù lối vào Hoàn tiền sàn ngoài đã ẩn. */}
          {(CASHBACK_ENABLED || w.cashbackPending > 0) && (
            <div style={{ margin: '0 16px 12px', display: 'flex' }}>
              {/* Cùng lý do với màn Hoàn tiền: đây là khoản sàn ĐÃ duyệt, đang chờ về Ví —
                  không phải đơn đang chờ sàn duyệt. */}
              <SourceCard label="Hoàn tiền đã duyệt, chờ về Ví" value={w.cashbackPending} Icon={ShoppingBag} wide />
            </div>
          )}

          {!walletEmpty && (
            <div
              style={{
                margin: '0 16px 16px',
                padding: 16,
                display: 'flex',
                gap: 8,
                background: 'var(--color-promo-bg)',
                borderRadius: 'var(--radius-card)',
              }}
            >
              <Icon icon={Wallet} size="md" style={{ flex: '0 0 auto', color: 'var(--color-promo-fg)' }} />
              <Text variant="caption" as="div" style={{ color: 'var(--color-promo-fg)' }}>
                Mẹo: tiền hoàn đơn và hoa hồng CTV vào Ví Tubu, dùng <b>trả đơn sau</b> ở bước thanh toán trên website.
              </Text>
            </div>
          )}

          <WalletHistory q={txQ} />
        </>
      ) : null}

    </Page>
  );
}

/** Ô tròn chứa biểu tượng ở đầu thẻ số dư. */
function IconBubble({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        width: 44,
        height: 44,
        borderRadius: '50%',
        background: 'var(--color-bg-subtle)',
        display: 'grid',
        placeItems: 'center',
        flex: '0 0 auto',
      }}
    >
      {children}
    </div>
  );
}

/** Sao kê Ví Tubu từ sổ cái: mỗi biến động một dòng kèm số dư sau giao dịch. */
function WalletHistory({ q }: { q: UseInfiniteQueryResult<InfiniteData<WalletTxnPage>> }) {
  const rows = uniqueById(q.data?.pages.flatMap((p) => p.data) ?? []);

  return (
    <div style={{ ...CARD, margin: '0 16px 24px', padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <Icon icon={History} size="md" tone="brand" />
        <Text variant="body-lg" style={{ fontWeight: 600 }}>Lịch sử Ví</Text>
      </div>
      {q.isLoading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
          <Skeleton height={44} />
          <Skeleton height={44} />
        </div>
      ) : q.isError && rows.length === 0 ? (
        <ErrorState message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <Text variant="caption" tone="tertiary" as="div" style={{ marginTop: 4 }}>
          Chưa có biến động nào trong Ví.
        </Text>
      ) : (
        <>
          {rows.map((t) => (
            <div
              key={t.id}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderTop: '1px solid var(--color-border-subtle)' }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <Text variant="body-sm" as="div">{walletTxLabel(t.type, t.reason)}</Text>
                <Text variant="caption" tone="tertiary" as="div">
                  {formatWalletTxTime(t.createdAt)}
                  {t.reason ? ` · ${t.reason}` : ''}
                </Text>
              </div>
              <div style={{ textAlign: 'right', flex: '0 0 auto' }}>
                <Text variant="price-sm" tone={t.delta > 0 ? 'success' : 'primary'} as="div">
                  {t.delta > 0 ? '+' : '−'}
                  {formatVnd(Math.abs(t.delta))}
                </Text>
                <Text variant="caption" tone="tertiary" as="div">Số dư {formatVnd(t.balanceAfter)}</Text>
              </div>
            </div>
          ))}
          {q.hasNextPage && (
            <Button
              fullWidth
              variant="ghost"
              loading={q.isFetchingNextPage}
              onPress={() => q.fetchNextPage()}
              style={{ marginTop: 8 }}
            >
              Xem thêm
            </Button>
          )}
          {q.isError && (
            <div role="alert" style={{ textAlign: 'center', marginTop: 'var(--space-stack-sm)' }}>
              <Text variant="body-sm" tone="danger">
                {loadMoreFailed('lịch sử')}
              </Text>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function SourceCard({
  label,
  value,
  Icon: SourceIcon,
  wide,
  hint,
  note,
  onClick,
}: {
  label: string;
  value: number;
  Icon: LucideIcon;
  wide?: boolean;
  /** Dòng phụ giải thích tiền này ở đâu / cần làm gì để lấy về. */
  hint?: string;
  /** Giải thích ngắn dưới nhãn. */
  note?: string;
  onClick?: () => void;
}) {
  return (
    <div
      role={onClick ? 'button' : undefined}
      {...(onClick ? rowKeyboardProps() : null)}
      className={onClick ? 'tubu-press' : undefined}
      onClick={onClick}
      style={{ ...CARD, flex: 1, minWidth: 0, padding: 12 }}
    >
      <div
        style={{ width: 32, height: 32, borderRadius: '50%', background: 'var(--color-bg-subtle)', display: 'grid', placeItems: 'center' }}
      >
        <Icon icon={SourceIcon} size="sm" tone="brand" />
      </div>
      <Text variant={wide ? 'price-md' : 'price-sm'} as="div" style={{ marginTop: 4 }}>
        {formatVnd(value)}
      </Text>
      <Text variant="caption" tone="tertiary" as="div">
        {label}
      </Text>
      {note && (
        <Text variant="label" tone="tertiary" as="div" style={{ fontWeight: 400 }}>
          {note}
        </Text>
      )}
      {hint && (
        <Text variant="caption" tone="brand" as="div" style={{ marginTop: 4, fontWeight: 600 }}>
          {hint}
        </Text>
      )}
    </div>
  );
}
