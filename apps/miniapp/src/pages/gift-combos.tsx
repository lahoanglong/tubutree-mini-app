import { lazy, Suspense, useRef, useState, type CSSProperties } from 'react';
import { Page, useNavigate } from 'zmp-ui';
import { useQuery } from '@tanstack/react-query';
import { Share2, Sparkles } from 'lucide-react';
import { GIFT_AI_ENTRY_COPY } from '@tubutree/app-core/commerce/gift-ai-entry';
import type { ComboView } from '@tubutree/app-core/commerce/bundle-combo';
import { comboAddedCue, giftCombosCallouts, giftCombosIntro, giftCombosMetaDescription, giftCombosSplit, giftCombosViews, type CueCart, type GiftCombosCallout } from '@tubutree/app-core/commerce/gift-combos';
import { shareDescription, welcomeOfferOf } from '@tubutree/app-core/commerce/share-offer';
import { giftLandingQuery } from '@tubutree/app-core/queries/bundle';
import { serverNow } from '@tubutree/app-core/server-clock';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { useBundleAdd } from '../components/product/use-bundle-add';
import { useOrderingPaused } from '../components/consult/ordering-paused';
import { useShareWithFallback } from '../components/share-sheet';
import { useAiAdvisorEnabled, usePublicConfig } from '../hooks/use-public-config';
import { RefillLandingEntry } from '../components/refill/refill-landing-entry';
import { Card } from '../components/ui/card';
import { ComboCard } from '../components/ui/combo-card';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { Icon } from '../components/ui/icon';
import { ListRow } from '../components/ui/list-row';
import { PageHeader } from '../components/ui/page-header';
import { Skeleton } from '../components/ui/skeleton';
import { SR_ONLY } from '../components/ui/sr-only';
import { Text } from '../components/ui/text';
import { useSmartNavigate } from '../lib/smart-nav';
import { getLoadErrorMessage } from '../services/api';
import { useAuthStore } from '../store/auth';
import { haptic } from '../utils/haptic';
import { miniAppLink } from '../utils/miniapp-link';
import { withReferral } from '../utils/share-link';
import { coreHttp } from '../services/core-http';

const PAGE_STYLE: CSSProperties = { background: 'var(--color-bg-canvas)', paddingBottom: 'var(--space-stack-xl)' };
const BODY: CSSProperties = { padding: '0 var(--space-inset-page)' };
const LIST: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--space-inline-md)', fontVariantNumeric: 'tabular-nums' };
const SHARE_BUTTON: CSSProperties = { background: 'none', border: 'none', cursor: 'pointer', flexShrink: 0 };
// Dấu "·" đứng trước mỗi câu, cả câu dịch trái đúng bề rộng dấu và khung cắt phần thò ra: đầu dòng không có dấu dù hai câu xuống hai dòng.
const CALLOUTS: CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', overflow: 'hidden' };
const CALLOUT: CSSProperties = { display: 'flex', position: 'relative', left: 'calc(-1 * var(--space-inline-sm))' };
const CALLOUT_DOT: CSSProperties = { flex: 'none', width: 'var(--space-inline-sm)', textAlign: 'center' };
// Noel Xanh (`theme.seasonal` = christmas): thẻ combo đội nắp tuyết, góc ruy băng, nút có ánh sáng chạy; kiểu nạp lười, mùa khác không tải.
const ChristmasStyles = lazy(() => import('../components/season/christmas-styles'));
// AI lắp combo quà Tết: tấm chọn chỉ tải khi khách chạm lối vào lần đầu (chunk lười `gift-ai-sheet`).
const GiftAiSheet = lazy(() => import('../components/gift/gift-ai-sheet'));

/** Hai mốc kèm đơn (Miễn phí giao hàng, quà dùng thử 0đ): chỉ là thông tin, không nút. Cùng `GiftCombosCallouts` của web. */
function GiftCombosCallouts({ items }: { items: readonly GiftCombosCallout[] }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={fillCopy('giftCombos.calloutsLabel')} style={CALLOUTS}>
      {items.map((c) => (
        <li key={c.kind} style={CALLOUT}>
          <Text variant="caption" tone="tertiary" aria-hidden="true" style={CALLOUT_DOT}>
            ·
          </Text>
          <Text variant="caption" tone="brand" numeric data-testid="gift-combos-callout">
            {c.text}
          </Text>
        </li>
      ))}
    </ul>
  );
}

/**
 * Bộ quà tặng & combo khởi đầu (lối vào: "Xem tất cả" của Combo tiết kiệm ở Trang chủ). Combo thật đang bán được, tối đa 8; "Tiết kiệm" của thẻ là số
 * máy chủ tính bằng đúng hàm giỏ trừ; hai mốc kèm đơn đọc từ máy chủ; "Thêm cả combo" một chạm, xong thì ngay dưới thẻ vừa bấm có một dòng nói còn thiếu
 * bao nhiêu tới Miễn phí giao hàng, rồi tới quà dùng thử 0đ (đọc từ giỏ máy chủ trả về). Cùng dữ liệu và luật với web `/bo-qua-tang`.
 */
export default function GiftCombosPage() {
  const navigate = useNavigate();
  const goSmart = useSmartNavigate();
  const q = useQuery(giftLandingQuery(coreHttp));
  const { add, busyId } = useBundleAdd();
  const xmas = usePublicConfig().seasonalTheme === 'christmas';
  const [cue, setCue] = useState<{ id: string; text: string } | null>(null);
  const config = usePublicConfig();
  const shareWithFallback = useShareWithFallback();
  const referralCode = useAuthStore((st) => st.user?.referralCode);
  const sharing = useRef(false);
  // Chia sẻ trang Bộ quà tặng kiểu sàn: thẻ Zalo mang tên, lời mời (ưu đãi khách mới thật) và ảnh món đầu; link mở thẳng /gift-combos, kèm mã giới thiệu của người chia sẻ nếu có.
  const handleShare = async () => {
    if (sharing.current) return;
    sharing.current = true;
    try {
      haptic('light');
      const path = withReferral('/gift-combos', referralCode);
      await shareWithFallback(
        {
          title: fillCopy('giftCombos.title'),
          description: paused ? giftCombosMetaDescription(true) : shareDescription(fillCopy('giftCombos.metaDescription'), welcomeOfferOf(config)),
          thumbnail: q.data?.combos?.[0]?.items?.[0]?.product?.thumbnail ?? undefined,
          path,
        },
        withReferral(miniAppLink('/gift-combos'), referralCode),
      );
    } finally {
      sharing.current = false;
    }
  };
  const aiEnabled = useAiAdvisorEnabled();
  // `aiOpened` giữ tấm đã nạp sau lần mở đầu để lần đóng chạy hết hiệu ứng trượt và lần mở sau không tải lại.
  const [aiOpen, setAiOpen] = useState(false);
  const [aiOpened, setAiOpened] = useState(false);
  const views = giftCombosViews(q.data, serverNow());
  const { lead, rest } = giftCombosSplit(views);
  const paused = useOrderingPaused();
  const callouts = paused ? [] : giftCombosCallouts(q.data);
  const aiEntry = aiEnabled && (
    <div data-testid="gift-ai-entry">
      <Card variant="outline" padding={0}>
        <ListRow
          icon={<Icon icon={Sparkles} tone="brand" />}
          title={GIFT_AI_ENTRY_COPY.title}
          subtitle={GIFT_AI_ENTRY_COPY.sub}
          trailing="chevron"
          style={{ padding: 'var(--space-inset-card)' }}
          onPress={() => {
            setAiOpened(true);
            setAiOpen(true);
          }}
        />
      </Card>
    </div>
  );
  const comboCell = (v: ComboView) => {
    // Ưu tiên món còn hàng: "Xem từng món" luôn dẫn tới một món mua được.
    const target = v.items.find((it) => it.stock !== 'out') ?? v.items[0];
    const onDone = (cart: CueCart) => {
      const next = comboAddedCue(cart);
      setCue(next ? { id: v.id, text: next.text } : null);
    };
    return (
      <div key={v.id}>
        <div className={xmas ? 'tubu-xmas-combo' : undefined} data-season={xmas ? 'christmas' : undefined}>
          <ComboCard
            title={v.title}
            items={v.items}
            pct={v.pct}
            total={v.total}
            comboTotal={v.comboTotal}
            busy={busyId === v.id}
            itemPrices={!v.clamped}
            itemRows
            onItemOpen={(it) => navigate(`/product/${encodeURIComponent(it.slug)}`)}
            onAddAll={() => {
              setCue(null);
              add({ id: v.id, lines: v.lines, errorKey: 'shop.comboError', successText: fillCopy('shop.comboAdded'), onDone });
            }}
            onSeeItems={target?.slug ? () => navigate(`/product/${encodeURIComponent(target.slug)}`) : undefined}
          />
        </div>
        {/* Vùng đọc luôn có sẵn để câu mốc được đọc khi vừa hiện; báo "đã thêm" là thông báo nổi của hook. */}
        <div role="status" data-testid="gift-combos-cue">
          {cue?.id === v.id && (
            <Text variant="caption" tone="brand" as="p" numeric style={{ paddingTop: 'var(--space-stack-xs)', fontWeight: 600 }}>
              {cue.text}
            </Text>
          )}
        </div>
      </div>
    );
  };

  return (
    <Page style={PAGE_STYLE}>
      {xmas && (
        <Suspense fallback={null}>
          <ChristmasStyles />
        </Suspense>
      )}
      <PageHeader
        title={fillCopy('giftCombos.title')}
        dense
        actions={
          <button type="button" aria-label="Chia sẻ Bộ quà tặng" onClick={handleShare} className="tubu-press touch-target" style={SHARE_BUTTON}>
            <Share2 size={20} color="var(--color-text-brand)" strokeWidth={2} aria-hidden="true" />
          </button>
        }
      />
      <div style={BODY}>
        <Text variant="body-sm" tone="secondary" as="p">
          {giftCombosIntro(paused)}
        </Text>
        <div style={{ marginTop: 'var(--space-stack-sm)' }}>
          <GiftCombosCallouts items={callouts} />
        </div>
        {aiOpened && (
          <Suspense fallback={null}>
            <GiftAiSheet open={aiOpen} onClose={() => setAiOpen(false)} />
          </Suspense>
        )}
        <div style={{ marginTop: 'var(--space-stack-md)' }}>
          {q.isLoading ? (
            <div style={LIST} aria-hidden="true">
              {[0, 1].map((i) => (
                <Skeleton key={i} height={248} radius="var(--radius-card)" />
              ))}
            </div>
          ) : q.isError && !q.data ? (
            <ErrorState variant="inline" message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} />
          ) : views.length === 0 ? (
            <EmptyState variant="inline" art="basket" heading={fillCopy('giftCombos.empty')} ctaLabel={fillCopy('flash.emptyCta')} onCta={() => goSmart('/browse')} />
          ) : (
            <section aria-labelledby="gift-combos-list-title" data-testid="gift-combos-list" style={LIST}>
              <h2 id="gift-combos-list-title" style={SR_ONLY}>
                {fillCopy('giftCombos.listLabel', { n: views.length })}
              </h2>
              {lead.map(comboCell)}
              {aiEntry}
              {rest.map(comboCell)}
            </section>
          )}
        </div>
        {/* Đang tải thì chưa vẽ: khi combo về, nút "+ Thêm" sẽ thế đúng chỗ khách đang định chạm. */}
        {!q.isLoading && views.length === 0 && aiEntry && <div style={{ marginTop: 'var(--space-stack-md)' }}>{aiEntry}</div>}
        <RefillLandingEntry style={{ marginTop: 'var(--space-stack-md)' }} />
      </div>
    </Page>
  );
}
