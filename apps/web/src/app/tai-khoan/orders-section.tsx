'use client';

import { LineItemSkeleton } from '@/components/ui/skeleton';
import { loadMoreFailed } from '@tubutree/app-core/client-copy';
import { orderCopy } from '@tubutree/app-core/account-copy';
import { orderReviewCta, withReviewFocus } from '@tubutree/app-core/order-review-cta';
import { normalizeOrderSearchInput } from '@tubutree/app-core/phone-input';
import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Search, Star } from 'lucide-react';
import { FIRST_PAGE, nextPageParam, uniqueByKey } from '@/lib/keyset-paging';
import type { OrderView } from '@tubutree/app-core/api/orders';
import { fetchOrdersPage, formatVnd, type OrderDTO } from '@/lib/shop-client';
import {
  ORDER_TABS,
  buyerOrderStatusLabel,
  orderDetailHref,
  bankPaymentHref,
  isReorderable,
  orderStatusTone,
  type OrderTabKey,
} from '@/lib/order-view';
import { reorderText } from '@/lib/home-text';
import { ReorderSheet } from '@/components/reorder/reorder-sheet';
import { useShallowTab } from '@/lib/use-shallow-tab';
import { orderReorderTarget, type ReorderTarget } from '@/components/reorder/reorder-types';
import { ui } from '@/lib/guest-ui';
import { usePressLock } from '@/lib/use-press-lock';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { canPayNow, showsPaymentDeadline } from '@/components/orders/order-rules';
import { formatCount } from '@/lib/checkout-points';
import { ProductThumb } from '@/components/mini';
import { useScrollHints } from '@/components/mini/use-scroll-hints';
import { variationLabel } from '@/lib/variation-label';

/** Số sản phẩm đầu mỗi đơn hiện tên + ảnh; phần còn lại gộp thành "và N sản phẩm khác". */
const PREVIEW_ITEMS = 2;
const ORDER_TAB_KEYS: readonly OrderTabKey[] = ORDER_TABS.map((t) => t.key);

function OrderItemsPreview({ items }: { items: OrderDTO['items'] }) {
  const shown = items.slice(0, PREVIEW_ITEMS);
  const more = items.length - shown.length;
  return (
    <div className="mt-2 space-y-1.5">
      {shown.map((it, i) => {
        const lineVariation = variationLabel(it.variationName);
        return (
          <div key={`${it.productName}-${it.variationName}-${i}`} className="flex items-center gap-2.5">
            <ProductThumb src={it.thumbnail} alt="" size={40} />
            <div className="min-w-0 flex-1 text-sm text-[color:var(--color-text-primary)]">
              <span className="line-clamp-2 break-words">{it.productName}</span>
              {lineVariation ? <span className="block text-xs text-[color:var(--color-text-secondary)]">{lineVariation}</span> : null}
            </div>
            {it.quantity > 1 && <span className="flex-none text-xs text-[color:var(--color-text-secondary)]">×{it.quantity}</span>}
          </div>
        );
      })}
      {more > 0 && <div className="text-xs text-[color:var(--color-text-secondary)]">và {formatCount(more)} sản phẩm khác</div>}
    </div>
  );
}

/** Danh sách đơn có lọc theo trạng thái, ô tìm theo mã/tên sản phẩm, tải thêm từng trang 20 đơn và hiện tổng số đơn. */
export function OrdersSection() {
  // `orders`, không phải `tab`: mục này nằm trong trang Cá nhân. Ghi vào URL để mở một đơn rồi lùi về vẫn đúng tab.
  const [tab, setTab] = useShallowTab<OrderTabKey>(ORDER_TAB_KEYS, 'all', 'orders');
  const tabHints = useScrollHints<HTMLDivElement>();
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  // State ổn định (không dựng target trong JSX): ReorderSheet khởi tạo lại lựa chọn theo danh tính của target, như trang Đơn hàng và chi tiết đơn.
  const [reorderTarget, setReorderTarget] = useState<ReorderTarget | null>(null);
  // Khối này chỉ có ở desktop và ít khi bấm Mua lại: dựng sheet (useRouter, tải giỏ) từ lần bấm đầu rồi giữ nguyên cây đó cho các lần mở sau.
  const [sheetUsed, setSheetUsed] = useState(false);
  const reorder = (o: OrderView) => {
    setSheetUsed(true);
    setReorderTarget(orderReorderTarget(o));
  };
  const current = ORDER_TABS.find((t) => t.key === tab) ?? ORDER_TABS[0];
  const filter = { ...current.filter, ...(query ? { q: query } : {}) };
  // ['orders', …]: các trang khác (chi tiết đơn) làm mới theo tiền tố ['orders'].
  const ordersQ = useInfiniteQuery({
    queryKey: ['orders', tab, query],
    queryFn: ({ pageParam }) => (pageParam.cursor ? fetchOrdersPage(pageParam.page, filter, pageParam.cursor) : fetchOrdersPage(pageParam.page, filter)),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: nextPageParam,
  });
  const orders = uniqueByKey(ordersQ.data?.pages.flatMap((p) => p.data) ?? [], (o) => o.code);
  const retry = usePressLock(() => ordersQ.refetch());
  // `isFetchingNextPage` chỉ đúng sau lần vẽ kế: chạm đúp cùng khung hình sẽ gọi hai lần và lần sau huỷ lần đầu. Khoá ở usePressLock, guard `isFetchingNextPage` ở trong.
  const loadMore = usePressLock(() => (ordersQ.isFetchingNextPage ? undefined : ordersQ.fetchNextPage()));
  const total = ordersQ.data?.pages[0]?.meta.total ?? 0;

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setQuery(normalizeOrderSearchInput(draft));
  };
  const clearSearch = () => {
    setDraft('');
    setQuery('');
  };

  return (
    <section className="mt-6" aria-labelledby="orders-title">
      <h2 id="orders-title" className={ui.sectionTitle}>
        Đơn hàng của tôi{ordersQ.data && total > 0 ? ` (${total})` : ''}
      </h2>

      <form role="search" onSubmit={submitSearch} className="mt-3 flex gap-2">
        <label htmlFor="orders-search" className="sr-only">
          {orderCopy.searchLabel}
        </label>
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--color-text-tertiary)]" aria-hidden="true" />
          <input
            id="orders-search"
            type="search"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={100}
            placeholder={orderCopy.searchPlaceholder}
            className={`${ui.field} pl-9`}
          />
        </div>
        <button type="submit" className={ui.btnSecondary}>
          Tìm
        </button>
      </form>
      {query && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-[color:var(--color-text-primary)]">
          <span role="status">Kết quả cho “{query}”</span>
          <button type="button" onClick={clearSearch} className={`${ui.btnText} text-[color:var(--color-action-secondary-fg)]`}>
            {orderCopy.searchClear}
          </button>
        </div>
      )}

      <div {...tabHints} role="group" aria-label="Lọc đơn hàng theo trạng thái" className="tubu-scroll-fade -mx-1 mt-2 flex gap-2 overflow-x-auto px-1 pb-1">
        {ORDER_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={t.key === tab}
            onClick={() => setTab(t.key)}
            className={`inline-flex min-h-11 flex-none items-center whitespace-nowrap rounded-full px-4 text-sm font-semibold transition ${
              t.key === tab
                ? 'bg-[var(--color-action-primary-bg)] text-[color:var(--color-text-inverse)] shadow-card'
                : 'border border-[color:var(--color-border-default)] bg-[var(--color-bg-surface)] text-[color:var(--color-text-primary)] hover:border-[color:var(--color-border-strong)] hover:bg-[var(--color-bg-canvas)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {ordersQ.isLoading ? (
        <div role="status" aria-busy="true" className="mt-3 grid gap-3 xl:grid-cols-2">
          <span className="sr-only">Đang tải…</span>
          <LineItemSkeleton />
          <LineItemSkeleton />
        </div>
      ) : ordersQ.isError && orders.length === 0 ? (
        <div className={`mt-3 p-6 text-center ${ui.card}`}>
          <p className={ui.error}>Không tải được danh sách đơn hàng.</p>
          <button type="button" onClick={retry.press} aria-busy={retry.busy || undefined} aria-disabled={retry.busy || undefined} className={`${ui.btnText} mt-1 text-[color:var(--color-action-secondary-fg)]`}>
            Thử lại
          </button>
        </div>
      ) : orders.length > 0 ? (
        <>
          {/* Từ xl hai cột: một cột thẻ đơn kéo ngang gần 900px ở máy tính thì thưa và khó dò; nút "Xem chi tiết" dồn đáy để hai thẻ cùng hàng thẳng nút. */}
          <ul className="mt-3 grid gap-3 xl:grid-cols-2">
            {orders.map((o) => (
              <li key={o.code} className={`flex flex-col p-4 ${ui.card}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 break-all font-medium text-[color:var(--color-text-primary)]">#{o.code}</span>
                  <span className={`flex-none rounded-full px-2.5 py-0.5 text-xs font-medium ${orderStatusTone(o.status)}`}>
                    {buyerOrderStatusLabel(o)}
                  </span>
                </div>
                <div className="mt-1 text-xs text-[color:var(--color-text-secondary)]">
                  {o.items.length} sản phẩm · {formatDate(o.createdAt)}
                </div>
                <OrderItemsPreview items={o.items} />
                <div className="mt-1 font-semibold text-[color:var(--color-text-primary)]">{formatVnd(o.total)}</div>
                {/* Đơn chuyển khoản còn chờ tiền: lối riêng "Thanh toán" vì đó là việc khách còn phải làm. */}
                {canPayNow(o) && (
                  <div className="mt-2 flex items-center justify-between gap-2">
                    {showsPaymentDeadline(o) ? <span className="text-xs text-[color:var(--color-text-secondary)]">Hạn {formatDateTime(o.paymentDeadline)}</span> : <span />}
                    <Link href={bankPaymentHref(o.code)} aria-label={`Thanh toán đơn ${o.code}`} className={ui.btnPrimary}>
                      {orderCopy.payNow}
                    </Link>
                  </div>
                )}
                <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                  <Link href={orderDetailHref(o.code)} aria-label={`Xem chi tiết đơn ${o.code}`} className={`${ui.btnText} -ml-2 text-[color:var(--color-action-secondary-fg)]`}>
                    Xem chi tiết
                  </Link>
                  {/* Như thẻ đơn của Mini App: đơn đã nhận còn món chờ đánh giá có lối "Đánh giá (n SP)" ngay ở danh sách (mở chi tiết đơn, cuộn tới món đầu tiên còn chờ). */}
                  {(() => {
                    const review = orderReviewCta(o);
                    return review ? (
                      <Link
                        href={withReviewFocus(orderDetailHref(o.code))}
                        aria-label={review.ariaLabel}
                        data-testid="order-review"
                        className={`${ui.btnText} inline-flex items-center gap-1 text-[color:var(--color-action-secondary-fg)]`}
                      >
                        <Star className="h-4 w-4" aria-hidden="true" />
                        {review.label}
                      </Link>
                    ) : null;
                  })()}
                  {/* Như thẻ đơn của Mini App: đơn đã xong mua lại ngay ở danh sách, sheet chọn dòng + số lượng rồi sang giỏ như ở chi tiết đơn. */}
                  {isReorderable(o.status) && (
                    <button
                      type="button"
                      aria-label={`Mua lại đơn ${o.code}`}
                      onClick={() => reorder(o)}
                      className={ui.btnSecondary}
                    >
                      {reorderText.cardCta}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <p role="status" className="mt-3 text-center text-xs text-[color:var(--color-text-secondary)]">
            Đang hiển thị {orders.length.toLocaleString('vi-VN')} / {total.toLocaleString('vi-VN')} đơn
          </p>
          {ordersQ.hasNextPage && (
            <div className="mt-2 text-center">
              <button
                type="button"
                onClick={loadMore.press}
                aria-busy={ordersQ.isFetchingNextPage || loadMore.busy || undefined}
                aria-disabled={ordersQ.isFetchingNextPage || loadMore.busy || undefined}
                className={ui.btnSecondary}
              >
                {ordersQ.isFetchingNextPage ? 'Đang tải…' : 'Xem thêm đơn cũ hơn'}
              </button>
              {ordersQ.isFetchNextPageError && (
                <p role="alert" className={`mt-2 ${ui.error}`}>
                  {loadMoreFailed('đơn hàng')}
                </p>
              )}
            </div>
          )}
        </>
      ) : (
        <div className={`mt-3 p-6 text-center text-sm text-[color:var(--color-text-secondary)] ${ui.card}`}>
          <p>
            {query
              ? `${orderCopy.searchNoMatch(query, tab !== 'all')}.`
              : tab === 'all'
                ? 'Bạn chưa có đơn hàng nào.'
                : 'Không có đơn hàng nào ở trạng thái này.'}
          </p>
          {/* Chưa có đơn nào: đưa khách đi tiếp (cùng lối "Bắt đầu mua" của trang Đơn hàng), không để khối trống cụt. */}
          {!query && tab === 'all' && (
            <Link href="/san-pham" className={`${ui.btnPrimary} mt-3 inline-flex`}>
              Bắt đầu mua
            </Link>
          )}
        </div>
      )}

      {sheetUsed && <ReorderSheet target={reorderTarget} navigateToCart onClose={() => setReorderTarget(null)} />}
    </section>
  );
}
