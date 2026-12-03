import { useEffect, useRef, useState } from 'react';
import { Page, useLocation, useNavigate } from 'zmp-ui';
import { useSmartNavigate } from '../lib/smart-nav';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { fetchOrders } from '../services/shop-api';
import { getLoadErrorMessage } from '../services/api';
import { getNewCustomerOffer } from '../services/account-api';
import { normalizeOrderSearchInput } from '@tubutree/app-core/phone-input';
import { loadMoreFailed } from '@tubutree/app-core/client-copy';
import { withReviewFocus } from '@tubutree/app-core/order-review-cta';
import { useAuthStore } from '../store/auth';
import { AuthGate } from '../components/ui/auth-gate';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { viOrders } from '../i18n/vi-orders';
import { haptic } from '../utils/haptic';
import { formatVnd } from '../utils/format';
import { uniqueById } from '../utils/unique-by-id';
import { FIRST_PAGE, nextPageParam } from '../utils/keyset-paging';
import { PageHeader } from '../components/ui/page-header';
import { SegmentedTabs } from '../components/ui/segmented-tabs';
import { SearchField } from '../components/ui/search-field';
import { Button } from '../components/ui/button';
import { Text } from '../components/ui/text';
import { LineItemSkeleton } from '../components/ui/skeleton';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { OrderCard } from '../components/orders/order-card';
import { ordersTabs, parseOrdersTab, type OrdersTabKey } from '../components/orders/orders-tabs';
import { useHasSubscription } from '../hooks/use-has-subscription';
import { BestSellerRailQuery } from '../components/home/best-seller-rail';
import { PurchasedRail } from '../components/reorder/purchased-rail';
import { ReorderSheet } from '../components/reorder/reorder-sheet';
import { orderReorderTarget, type ReorderTarget } from '../components/reorder/reorder-types';
import { SubscriptionsPanel } from '../components/subscriptions-panel';
import { SUBSCRIPTIONS_IN_MINIAPP } from '../utils/features';

const PAGE_LIMIT = 20;
/** Độ dài tối đa ô tìm: đủ cho mã đơn và tên sản phẩm dài nhất. */
const SEARCH_MAX_LENGTH = 60;

/**
 * Tab gốc "Đơn hàng" (spec 4a.1/4a.2): tab trạng thái (+ Định kỳ) → thẻ đơn có ảnh, số món, nút Mua lại → kệ Mua lại
 * (chỉ tab "Tất cả"). Trang gốc: không nút back, đệm đáy cho tab bar.
 */
export default function OrdersPage() {
  const navigate = useNavigate();
  const goSmart = useSmartNavigate();
  const location = useLocation();
  const phase = useAuthPhase();
  // Tab Định kỳ chỉ có khi khách đã có gói (đặt trên web): danh sách tab và tab mở sẵn theo ?tab= phải chờ biết điều đó.
  const { hasSubscription, isLoading: subsLoading } = useHasSubscription(phase === 'authenticated');
  // Huỷ gói cuối cùng ngay trong tab Định kỳ: giữ tab đến khi khách tự rời, nếu không màn nhảy về Tất cả mà không có lời xác nhận.
  const [keepSubsTab, setKeepSubsTab] = useState(false);
  useEffect(() => {
    if (hasSubscription) setKeepSubsTab(true);
  }, [hasSubscription]);
  const tabs = ordersTabs(hasSubscription || keepSubsTab);
  const [picked, setPicked] = useState<OrdersTabKey | null>(null);
  const tab = picked && tabs.some((t) => t.key === picked) ? picked : parseOrdersTab(location.search, tabs);
  // Khách rời tab Định kỳ đúng lúc danh sách gói còn đang làm mới (vẫn thấy gói cũ) thì lúc bấm chưa biết là hết gói; khi danh sách
  // về rỗng, gỡ tab ở đây thay vì chỉ ở lúc bấm.
  useEffect(() => {
    if (tab !== 'subscriptions' && !hasSubscription) setKeepSubsTab(false);
  }, [tab, hasSubscription]);
  const awaitingTabs = picked === null && subsLoading && new URLSearchParams(location.search).get('tab') === 'subscriptions';
  // State ổn định (không dựng target trong JSX) — ReorderSheet reset lựa chọn theo identity của target.
  const [reorderTarget, setReorderTarget] = useState<ReorderTarget | null>(null);
  const current = tabs.find((t) => t.key === tab) ?? tabs[0]!;
  const isSubscriptions = tab === 'subscriptions';
  // Danh sách gói không trả gói đã huỷ, nên gói cuối vừa huỷ làm danh sách rỗng. Màn rỗng của danh sách gói mời "Đặt định kỳ",
  // mà Mini không có lối đó: dùng màn riêng chỉ đưa khách về đơn hàng.
  const noMoreSubscriptions = isSubscriptions && !SUBSCRIPTIONS_IN_MINIAPP && !hasSubscription && keepSubsTab && !subsLoading;
  const pickTab = (key: OrdersTabKey) => {
    setPicked(key);
    // Ghi tab vào URL (replace, không thêm lịch sử): mở một đơn rồi lùi về vẫn đúng tab đang xem.
    const next = new URLSearchParams(location.search);
    next.set('tab', key);
    navigate(`${location.pathname}?${next.toString()}`, { replace: true, state: location.state });
    if (key !== 'subscriptions' && !hasSubscription) setKeepSubsTab(false);
  };

  // Ô tìm theo mã đơn hoặc tên sản phẩm: `draft` là chữ đang gõ, `query` là từ khoá đã gửi (Enter / nút Tìm của bàn phím). Từ khoá giữ
  // nguyên khi đổi tab trạng thái, như khối đơn ở Tài khoản trên web.
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const clearSearch = () => {
    setDraft('');
    setQuery('');
  };
  // Nút "Xoá tìm kiếm" ở màn không khớp biến mất ngay sau khi bấm: trả focus về ô như nút ✕ trong ô.
  const clearSearchAndFocus = () => {
    clearSearch();
    searchRef.current?.focus();
  };
  const listFilter = { ...(current.filter ?? {}), ...(query ? { q: query } : {}) };

  // Phân trang bằng useInfiniteQuery + "Xem thêm" (giữ fix cũ: >20 đơn vẫn xem được đơn cũ).
  // Key bắt đầu bằng ['orders'] để invalidateQueries({ queryKey: ['orders'] }) hiện có vẫn làm mới danh sách.
  const orders = useInfiniteQuery({
    queryKey: ['orders', 'list', tab, query],
    queryFn: ({ pageParam }) => (pageParam.cursor ? fetchOrders(listFilter, pageParam.page, PAGE_LIMIT, pageParam.cursor) : fetchOrders(listFilter, pageParam.page, PAGE_LIMIT)),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: nextPageParam,
    enabled: phase === 'authenticated' && !isSubscriptions && !awaitingTabs,
  });
  const list = uniqueById(orders.data?.pages.flatMap((pg) => pg.data) ?? []);

  // Chỉ nhắc mã chào mừng khi khách thật sự đang có mã (API trả kèm mã còn dùng được), số lấy từ chính mã đó: config có mệnh giá
  // không có nghĩa khách nhận được (chưa cấp, đã dùng, hết hạn, tài khoản vãng lai). Cùng khoá với khối "Quà khách mới" ở Trang chủ.
  const userId = useAuthStore((st) => st.user?.id);
  const showWelcomeHint = phase === 'authenticated' && tab === 'all' && !query && orders.isSuccess && list.length === 0;
  // Khách mới chưa có đơn nào thì ô tìm vô nghĩa: ẩn ở màn trống của tab Tất cả. Đang có từ khoá thì luôn hiện để xoá được.
  const showSearch = !isSubscriptions && !awaitingTabs && !(tab === 'all' && !query && orders.isSuccess && list.length === 0);
  const offerQ = useQuery({ queryKey: ['new-customer-offer', userId], queryFn: getNewCustomerOffer, enabled: showWelcomeHint, retry: false });
  const welcome = offerQ.data?.isNewCustomer ? offerQ.data.welcomeVoucher : null;
  const emptyBody =
    welcome && welcome.type === 'AMOUNT' && welcome.value > 0
      ? welcome.minOrder
        ? viOrders.emptyBody(formatVnd(welcome.minOrder), formatVnd(welcome.value))
        : viOrders.emptyBodyNoMin(formatVnd(welcome.value))
      : undefined;

  return (
    <Page style={{ background: 'var(--color-bg-canvas)', paddingBottom: 'calc(24px + var(--safe-bottom))' }}>
      <PageHeader title={viOrders.tabTitle} />

      <AuthGate>
        <div style={{ padding: '8px 12px' }}>
          <SegmentedTabs
            items={tabs.map((t) => ({ key: t.key, label: t.label }))}
            value={tab}
            onChange={(key) => {
              haptic('light');
              pickTab(key as OrdersTabKey);
            }}
            scroll
          />
        </div>

        {showSearch && (
          <div style={{ padding: '0 var(--space-inset-card) var(--space-stack-sm)' }}>
            <SearchField
              ref={searchRef}
              value={draft}
              // Xoá hết chữ bằng bàn phím cũng bỏ luôn bộ lọc: ô trống mà danh sách vẫn lọc thì khách không còn dấu hiệu nào (nút ✕ chỉ hiện khi ô có chữ).
              onChange={(v) => {
                setDraft(v);
                if (v === '') setQuery('');
              }}
              onSubmit={(v) => setQuery(normalizeOrderSearchInput(v))}
              onClear={clearSearch}
              label={viOrders.searchLabel}
              clearLabel={viOrders.searchClear}
              placeholder={viOrders.searchPlaceholder}
              maxLength={SEARCH_MAX_LENGTH}
            />
          </div>
        )}

        {awaitingTabs ? (
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <LineItemSkeleton />
            <LineItemSkeleton />
          </div>
        ) : noMoreSubscriptions ? (
          <EmptyState
            art="box"
            heading="Bạn không còn gói định kỳ nào"
            body="Các đơn đã đặt vẫn ở tab Tất cả."
            ctaLabel="Xem đơn hàng"
            onCta={() => pickTab('all')}
          />
        ) : isSubscriptions ? (
          <SubscriptionsPanel />
        ) : orders.isLoading ? (
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <LineItemSkeleton />
            <LineItemSkeleton />
            <LineItemSkeleton />
          </div>
        ) : orders.isError && list.length === 0 ? (
          <ErrorState message={getLoadErrorMessage(orders.error)} onRetry={() => orders.refetch()} />
        ) : list.length === 0 ? (
          query ? (
            // Có từ khoá: không nhầm với khách chưa từng đặt đơn. overflowWrap để từ khoá dài không tràn khung 375px.
            <div style={{ overflowWrap: 'anywhere' }}>
              <EmptyState
                variant="inline"
                art="search"
                heading={viOrders.searchNoMatch(query, tab !== 'all')}
                ctaLabel={viOrders.searchClear}
                onCta={clearSearchAndFocus}
              />
            </div>
          ) : tab === 'all' ? (
            <>
              <EmptyState
                art="box"
                heading={viOrders.emptyHeading}
                body={emptyBody}
                ctaLabel={viOrders.emptyCta}
                onCta={() => goSmart('/browse')}
              />
              <BestSellerRailQuery />
            </>
          ) : (
            <EmptyState variant="inline" art="box" heading={viOrders.emptyTabHeading} />
          )
        ) : (
          <>
            <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {list.map((o) => (
                <OrderCard
                  key={o.id}
                  order={o}
                  onOpen={() => navigate(`/order/${o.code}`)}
                  onReorder={() => setReorderTarget(orderReorderTarget(o))}
                  onPay={() => {
                    haptic('light');
                    navigate(`/bank-payment/${o.code}`);
                  }}
                  onReview={() => {
                    haptic('light');
                    navigate(withReviewFocus(`/order/${o.code}`));
                  }}
                />
              ))}
            </div>
            {orders.isFetchNextPageError && (
              <div role="alert" style={{ textAlign: 'center', paddingBottom: 8 }}>
                <Text variant="body-sm" tone="danger">
                  {loadMoreFailed('đơn hàng')}
                </Text>
              </div>
            )}
            {orders.hasNextPage && (
              <div style={{ display: 'flex', justifyContent: 'center', paddingBottom: 16 }}>
                <Button
                  variant="secondary"
                  loading={orders.isFetchingNextPage}
                  onPress={() => void orders.fetchNextPage()}
                  style={{ minWidth: 160 }}
                >
                  {viOrders.loadMore}
                </Button>
              </div>
            )}
          </>
        )}

        {/* Khách vào tab này chủ yếu để xem đơn đang giao: kệ Mua lại đứng sau danh sách, chỉ ở "Tất cả". */}
        {tab === 'all' && !query && !orders.isLoading && !orders.isError && <PurchasedRail source="orders_tab" />}
      </AuthGate>

      <ReorderSheet target={reorderTarget} source="order_card" navigateToCart onClose={() => setReorderTarget(null)} />
    </Page>
  );
}
