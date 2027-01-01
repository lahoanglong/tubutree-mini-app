'use client';

// Nguồn: apps/miniapp/src/pages/gift-combos.tsx
import { useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight, Sparkles } from 'lucide-react';
import { tetCopy } from '@tubutree/app-core/seasonal/tet-copy';
import type { GiftLanding } from '@tubutree/app-core/api/bundle';
import { GIFT_AI_ENTRY_COPY } from '@tubutree/app-core/commerce/gift-ai-entry';
import type { ComboView } from '@tubutree/app-core/commerce/bundle-combo';
import { comboAddedCue, giftCombosCallouts, giftCombosIntro, giftCombosMetaDescription, giftCombosSplit, giftCombosViews, type CueCart, type GiftCombosCallout } from '@tubutree/app-core/commerce/gift-combos';
import { applyGiftFilter, giftFilterOptions, NO_GIFT_FILTER, type GiftFilter } from '@tubutree/app-core/commerce/gift-filter';
import { pickStarterCombos, starterQuizShown, type StarterAnswers } from '@tubutree/app-core/commerce/starter-quiz';
import { bundleKeys, giftLandingQuery } from '@tubutree/app-core/queries/bundle';
import { serverNow } from '@tubutree/app-core/server-clock';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyState } from '@/components/empty-state';
import { Card, ComboCard, Icon, ListRow, Skeleton, Text } from '@/components/mini';
import { useOrderingPaused } from '@/components/ordering-pause';
import { RefillLandingEntry } from '@/components/refill/refill-landing-entry';
import { ErrorState } from '@/components/ui/error-state';
import ShareButton from '@/components/share-button';
import { PageHeader } from '@/components/ui/page-header';
import { coreHttp } from '@/lib/core-http';
import { loadErrorText } from '@/lib/error-text';
import { comboBundleLines, useBundleAdd } from '@/lib/use-bundle-add';
import { useHydrated } from '@/lib/use-hydrated';
import { useAiAdvisorEnabled, usePublicConfig } from '@/lib/use-public-config';
import { GiftFilters } from './gift-filters';
import { StarterQuiz } from './starter-quiz';

const GRID = 'grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3 md:gap-4';
// Dấu "·" đứng trước mỗi câu, cả câu dịch trái đúng bề rộng dấu và khung cắt phần thò ra: đầu dòng không có dấu dù hai câu xuống hai dòng.
const CALLOUTS: CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', overflow: 'hidden' };
const CALLOUT: CSSProperties = { display: 'flex', position: 'relative', left: 'calc(-1 * var(--space-inline-sm))' };
const CALLOUT_DOT: CSSProperties = { flex: 'none', width: 'var(--space-inline-sm)', textAlign: 'center' };
// Noel Xanh (`theme.seasonal` = christmas): thẻ combo đội nắp tuyết, góc ruy băng, nút có ánh sáng chạy; kiểu nạp lười, mùa khác không tải.
const ChristmasStyles = dynamic(() => import('@/components/home/season/christmas-styles'), { ssr: false });
// AI lắp combo quà Tết: tấm chọn chỉ tải khi khách chạm lối vào lần đầu, không dựng ở máy chủ.
const GiftAiSheet = dynamic(() => import('@/components/gift/gift-ai-sheet'), { ssr: false });

/** Hai mốc kèm đơn (Miễn phí giao hàng, quà dùng thử 0đ): chỉ là thông tin, không nút. Cùng `GiftCombosCallouts` của Mini App. */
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
 * Trang Bộ quà tặng & combo khởi đầu của web: combo thật đang bán được (luật Combo Trang chủ, tối đa 8), "Tiết kiệm" của thẻ là số máy chủ tính bằng
 * đúng hàm giỏ trừ, hai mốc đọc từ máy chủ, "Thêm cả combo" một chạm (khách chưa đăng nhập: cờ giỏ khách bật thì vào giỏ trình duyệt ngay tại trang, tắt thì sang đăng nhập rồi quay lại, như Combo Trang chủ).
 * Kết quả hiện ngay dưới thẻ vừa bấm (web không có thông báo nổi): "Đã thêm…" kèm câu còn thiếu bao nhiêu tới Miễn phí giao hàng, rồi quà dùng thử 0đ,
 * đọc từ giỏ máy chủ trả về. HTML máy chủ (ISR 5 phút) vẽ sẵn; lượt hydrate đầu lọc hạn theo đúng giờ dựng HTML, sau đó theo giờ máy chủ hiện tại.
 */
/**
 * `bare`: trang khác (như /tet) tự đặt tiêu đề và lời dẫn; khối chỉ vẽ phần combo. `filters`: thêm lọc theo tầm giá và người nhận, thay cho bài hỏi
 * "Bộ khởi đầu" (hai khối cùng hỏi "chọn combo nào").
 */
export default function GiftCombosView({ initial, initialFetchedAt, bare = false, filters = false, tetPageOpen = false, orderingPaused = false }: { initial?: GiftLanding; initialFetchedAt?: number; bare?: boolean; filters?: boolean; tetPageOpen?: boolean; orderingPaused?: boolean }) {
  const q = useQuery({ ...giftLandingQuery(coreHttp), ...(initial ? { initialData: initial, initialDataUpdatedAt: initialFetchedAt } : {}) });
  const hydrated = useHydrated();
  const { add, busyId, result } = useBundleAdd([bundleKeys.giftLanding]);
  const [cue, setCue] = useState<{ id: string; text: string } | null>(null);
  const router = useRouter();
  const title = fillCopy('giftCombos.title');
  const publicConfig = usePublicConfig();
  const xmas = publicConfig.seasonalTheme === 'christmas';
  // `tetPageOpen` là bản máy chủ lúc dựng HTML: liên kết có sẵn từ lượt vẽ đầu, không đẩy combo xuống khi cấu hình về.
  const tetOpen = publicConfig.isLoaded ? publicConfig.tetPageEnabled === true : tetPageOpen;
  const [answers, setAnswers] = useState<StarterAnswers>({ areas: [], household: null });
  const [gift, setGift] = useState<GiftFilter>(NO_GIFT_FILTER);
  const aiEnabled = useAiAdvisorEnabled();
  // `aiOpened` giữ tấm đã nạp sau lần mở đầu để lần đóng chạy hết hiệu ứng trượt và lần mở sau không tải lại.
  const [aiOpen, setAiOpen] = useState(false);
  const [aiOpened, setAiOpened] = useState(false);
  const now = hydrated ? serverNow() : (initialFetchedAt ?? serverNow());
  // Trước hydrate `now` là giờ máy chủ dựng HTML (cùng mốc lọc hạn với JSON-LD của page.tsx) nên hai lượt vẽ đầu khớp nhau; sau hydrate là giờ thật.
  const allViews = giftCombosViews(q.data, now);
  // Bài hỏi chỉ xếp lại: combo hợp (tối đa 2) đứng ngay dưới câu hỏi, phần còn lại giữ nguyên thứ tự admin; không combo nào hợp thì giữ nguyên cả danh sách.
  // Dưới hai combo thì không có gì để xếp nên không hỏi.
  const quizOn = !filters && allViews.length > 1 && starterQuizShown(publicConfig.greenStarterQuizEnabled);
  const picked = quizOn ? pickStarterCombos(allViews, answers) : [];
  const views = filters ? applyGiftFilter(allViews, gift) : allViews;
  const { lead, rest } = giftCombosSplit(views, picked);
  const asksRef = useRef<HTMLDivElement>(null);
  // Xếp lại có thể làm phần trên câu hỏi cao lên hay thấp đi (ít combo, thẻ cao thấp khác nhau): cuộn bù để chip khách vừa bấm đứng yên.
  const answer = (next: StarterAnswers) => {
    const before = asksRef.current?.getBoundingClientRect().top ?? 0;
    flushSync(() => setAnswers(next));
    const shift = (asksRef.current?.getBoundingClientRect().top ?? before) - before;
    if (shift !== 0) window.scrollBy(0, shift);
  };
  // Bản máy chủ lo lượt vẽ đầu (cờ phía trình duyệt về sau).
  const paused = useOrderingPaused() || orderingPaused;
  const callouts = paused ? [] : giftCombosCallouts(q.data);
  // Máy chủ từ chối vì món hết hàng thì danh sách tải lại và thẻ vừa bấm có thể biến mất cùng vùng báo của nó: lời báo khi đó hiện ở vùng chung của trang.
  // Bộ lọc cũng có thể ẩn thẻ đó: lỗi vẫn phải báo, còn thêm được thì số trên giỏ đã đủ nói.
  const orphan = result && !(result.ok ? allViews : views).some((v) => v.id === result.id) ? result : null;

  // Khổ hai cột: khối hỏi vào ô trống cạnh combo thứ ba; ba cột: trọn hàng dưới ba combo đầu.
  const asks = (aiEnabled || quizOn) && (
    <div ref={asksRef} className="flex flex-col gap-2 lg:col-span-full">
      {aiEnabled && (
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
      )}
      {quizOn && <StarterQuiz answers={answers} onChange={answer} picked={picked.length} total={allViews.length} />}
    </div>
  );
  const comboCell = (v: ComboView) => {
    // Ưu tiên món còn hàng: "Xem từng món" luôn dẫn tới một món mua được.
    const target = v.items.find((it) => it.stock !== 'out') ?? v.items[0];
    const mine = result?.id === v.id ? result : null;
    const onDone = (cart: CueCart | null) => {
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
            onItemOpen={(it) => router.push(`/san-pham/${encodeURIComponent(it.slug)}`)}
            onAddAll={() => {
              setCue(null);
              add({ id: v.id, lines: comboBundleLines(v), errorKey: 'shop.comboError', successText: fillCopy('shop.comboAdded'), onDone });
            }}
            onSeeItems={target?.slug ? () => router.push(`/san-pham/${encodeURIComponent(target.slug)}`) : undefined}
          />
        </div>
        {/* Vùng đọc luôn có sẵn dưới mỗi thẻ để kết quả được đọc khi vừa hiện, ngay chỗ khách vừa bấm. */}
        <div role="status" data-testid="gift-combos-cue" className={mine ? 'pt-2 text-sm' : undefined}>
          {mine && <p className={mine.ok ? 'text-success-fg' : 'text-danger-fg'}>{mine.text}</p>}
          {mine?.ok && cue?.id === v.id && <p className="pt-1 text-caption font-semibold tabular-nums text-[color:var(--color-text-brand)]">{cue.text}</p>}
        </div>
      </div>
    );
  };

  return (
    <>
      {xmas && <ChristmasStyles />}
      {!bare && (
        <PageHeader
          title={title}
          backHref="/"
          dense
          // Chia sẻ combo kiểu sàn: link /bo-qua-tang kèm mã giới thiệu của người chia sẻ (ShareButton), thẻ chia sẻ mang tên và lời mời của trang.
          actions={<ShareButton title={title} path="/bo-qua-tang" description={giftCombosMetaDescription(paused)} copiedNote="Đã sao chép liên kết Bộ quà tặng." />}
        />
      )}
      {!bare && (
        <Text variant="body-sm" tone="secondary" as="p" style={{ marginTop: 'var(--space-stack-sm)' }}>
          {giftCombosIntro(paused)}
        </Text>
      )}
      {!bare && tetOpen && (
        <Link href="/tet" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[color:var(--color-text-brand)]">
          {tetCopy.giftsCta}
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      )}
      <div style={{ marginTop: 'var(--space-stack-sm)' }}>
        <GiftCombosCallouts items={callouts} />
      </div>
      {filters && (
        <div style={{ marginTop: 'var(--space-stack-md)' }}>
          <GiftFilters {...giftFilterOptions(allViews)} value={gift} onChange={setGift} shown={views.length} />
        </div>
      )}
      {aiOpened && <GiftAiSheet open={aiOpen} onClose={() => setAiOpen(false)} />}
      <div role="status" data-testid="gift-combos-status" className={orphan ? 'mt-3 text-sm' : 'sr-only'}>
        {orphan && <p className={orphan.ok ? 'text-success-fg' : 'text-danger-fg'}>{orphan.text}</p>}
      </div>
      <div style={{ marginTop: 'var(--space-stack-md)' }}>
        {q.isLoading ? (
          <div className={GRID} aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} height={248} radius="var(--radius-card)" />
            ))}
          </div>
        ) : q.isError && !q.data ? (
          <ErrorState message={loadErrorText(q.error)} onRetry={() => void q.refetch()} />
        ) : allViews.length === 0 ? (
          <EmptyState title={fillCopy('giftCombos.empty')} actionHref="/san-pham" actionLabel={fillCopy('flash.emptyCta')} />
        ) : views.length === 0 ? null : (
          <section aria-labelledby="gift-combos-list-title" data-testid="gift-combos-list" className={`${GRID} tabular-nums`}>
            <h2 id="gift-combos-list-title" className="sr-only">
              {fillCopy('giftCombos.listLabel', { n: views.length })}
            </h2>
            {lead.map(comboCell)}
            {asks}
            {rest.map(comboCell)}
          </section>
        )}
      </div>
      {/* Đang tải thì chưa vẽ: khi combo về, nút "+ Thêm" sẽ thế đúng chỗ khách đang định chạm. */}
      {!q.isLoading && views.length === 0 && asks && <div className="mt-4">{asks}</div>}
      <RefillLandingEntry className="mt-4" />
    </>
  );
}
