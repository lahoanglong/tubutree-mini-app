import { Fragment, useId } from 'react';
import { Star } from 'lucide-react';
import { orderCardItems } from '@tubutree/app-core/order-card-items';
import { orderReviewCta } from '@tubutree/app-core/order-review-cta';
import { vi } from '../../i18n/vi';
import { viOrders } from '../../i18n/vi-orders';
import type { OrderView } from '../../services/shop-api';
import { formatDate, formatDateTime } from '../../utils/format';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { canPayOrderNow, showsPaymentDeadline } from '../../utils/refund-rules';
import { STATUS_TONE, buyerStatusLabel, isReorderable, orderUnitCount } from '../../utils/order-status';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { ConsultButton } from '../consult/consult-button';
import { useOrderingPaused } from '../consult/ordering-paused';
import { PriceTag } from '../ui/price-tag';
import { STRETCHED_LINK_CLASS, STRETCHED_LINK_RESET, stretchedLinkHit44 } from '../ui/stretched-link';
import { Text } from '../ui/text';
import { ProductThumb } from '../ui/product-thumb';

export interface OrderCardProps {
  /** `pendingReviewCount` khai tại đây (không ở `shop-api.ts`): chỉ thẻ đơn đọc trường này của danh sách đơn. */
  order: OrderView & { pendingReviewCount?: number };
  onOpen: () => void;
  /** Có = hiện nút "Mua lại" cho đơn đã xong. */
  onReorder?: () => void;
  /** Có = hiện nút "Xác nhận" (+ hạn) cho đơn COD đang chờ khách xác nhận; mở lại Checkout SDK của Zalo. */
  onPay?: () => void;
  /** Có = hiện nút "Đánh giá (n SP)" ở đơn đã nhận còn sản phẩm chờ đánh giá (`orderReviewCta`). */
  onReview?: () => void;
}

/** Thẻ đơn trong tab Đơn hàng (spec 4a.2): ảnh SP đầu (join theo variationId), từng món (`orderCardItems`), số món, tổng tiền,
 * trạng thái, nút Mua lại (A2-05), nút Xác nhận + hạn ở đơn COD chờ xác nhận trong Zalo.
 *
 * Vỏ thẻ KHÔNG tương tác: nút mở đơn là nút mã đơn (`.tubu-tile-link`, `::after` phủ cả thẻ — cùng cách
 * ProductTile), "Mua lại" là anh em của nó nổi lên bằng z-index. Trước đây vỏ là `role="button"` chứa nút
 * "Mua lại" nên trình đọc màn hình không tới được nút con (axe nested-interactive). */
export function OrderCard({ order: o, onOpen, onReorder, onPay, onReview }: OrderCardProps) {
  const paused = useOrderingPaused();
  const { lines, more } = orderCardItems(o.items);
  const canReorder = onReorder !== undefined && isReorderable(o.status);
  const review = onReview !== undefined ? orderReviewCta(o) : null;
  const canPay = onPay !== undefined && canPayOrderNow(o);
  const codWait = o.paymentMethod === 'COD';
  // Tên truy cập = "Đơn <mã>"; món, ngày và tổng tiền là mô tả truy cập của nút.
  const summaryId = useId();
  return (
    <div
      data-testid="order-card"
      className="tubu-press-card"
      style={{
        position: 'relative',
        isolation: 'isolate',
        background: 'var(--color-bg-surface)',
        borderRadius: 'var(--radius-card)',
        boxShadow: 'var(--elevation-1)',
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          className={STRETCHED_LINK_CLASS}
          aria-label={`Đơn ${o.code}`}
          aria-describedby={summaryId}
          onClick={onOpen}
          style={{ ...STRETCHED_LINK_RESET, ...stretchedLinkHit44(16) }}
        >
          {/* block: hộp dòng của nút không còn dùng chiều cao chữ của chính nút, nên hộp nút đúng 44px. */}
          <Text variant="label" as="span" style={{ display: 'block', letterSpacing: 0.4 }}>
            {o.code}
          </Text>
        </button>
        <Badge tone={STATUS_TONE[o.status] ?? 'neutral'}>{buyerStatusLabel(o)}</Badge>
      </div>
      <div id={summaryId} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <ProductThumb src={o.items[0]?.thumbnail} alt="" size={56} />
        <div style={{ flex: 1, minWidth: 0 }}>
          {lines.map((l, i) => (
            <Fragment key={i}>
              <div data-testid="order-card-item" style={{ display: 'flex', gap: 'var(--space-stack-xs)' }}>
                <Text variant="body-sm" as="span" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {l.name}
                </Text>{' '}
                <Text variant="body-sm" as="span" numeric style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                  {l.note && `${l.note} `}×{l.quantity}
                </Text>
              </div>
              {l.detail && (
                <Text variant="caption" tone="tertiary" as="div" data-testid="order-card-detail">
                  {l.detail}
                </Text>
              )}
            </Fragment>
          ))}
          {more && (
            <Text variant="caption" tone="tertiary" as="div" numeric data-testid="order-card-more">
              {more}
            </Text>
          )}
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--space-inline-sm)', fontVariantNumeric: 'tabular-nums' }}>
            <Text variant="caption" tone="tertiary" as="span">
              {viOrders.itemCount(orderUnitCount(o.items))} · {formatDate(o.createdAt)}
            </Text>
            <PriceTag value={o.total} size="sm" />
          </div>
        </div>
      </div>
      {canPay && (
        <div data-testid="order-card-actions" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          {showsPaymentDeadline(o) ? (
            <Text variant="caption" tone="tertiary" as="span" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {codWait ? fillCopy('order.confirmBy', { at: formatDateTime(o.paymentDeadline) }) : viOrders.payBy(formatDateTime(o.paymentDeadline))}
            </Text>
          ) : (
            <span />
          )}
          {/* Như "Mua lại": nổi trên lớp phủ của nút mở đơn, vùng trống cạnh nút vẫn mở chi tiết đơn. */}
          <div style={{ position: 'relative', zIndex: 1 }}>
            <Button size="md" onPress={onPay} style={{ minWidth: 0 }}>
              {codWait ? homeCopy.todo.codNow : viOrders.payNow}
            </Button>
          </div>
        </div>
      )}
      {(canReorder || review) && (
        <div data-testid="order-card-actions" style={{ display: 'flex', alignItems: 'center', justifyContent: review ? 'space-between' : 'flex-end', gap: 'var(--space-inline-sm)' }}>
          {/* Nút nhẹ cùng hàng với "Mua lại", không thêm hàng mới vào thẻ. Mở chi tiết đơn: từng món ở đó có lối "Viết đánh giá". */}
          {review && (
            <div data-testid="order-card-review" style={{ position: 'relative', zIndex: 1 }}>
              <Button size="md" variant="ghost" icon={Star} aria-label={review.ariaLabel} onPress={onReview} style={{ minWidth: 0 }}>
                {review.label}
              </Button>
            </div>
          )}
          {/* Nổi trên lớp phủ của nút mở đơn; chỉ bọc đúng nút nên vùng trống cạnh nút vẫn mở chi tiết đơn. */}
          {canReorder && (
            <div style={{ position: 'relative', zIndex: 1 }}>
              {paused ? (
                <ConsultButton size="md" variant="secondary" style={{ minWidth: 0 }} />
              ) : (
                <Button size="md" variant="secondary" onPress={onReorder} style={{ minWidth: 0 }}>
                  {vi.reorder.cardCta}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
