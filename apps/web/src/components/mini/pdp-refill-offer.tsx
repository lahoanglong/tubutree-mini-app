'use client';

// Nguồn: apps/miniapp/src/components/product/pdp-refill-offer.tsx (cùng props trừ `onOpen`, cùng test-id).
import { useEffect } from 'react';
import Link from 'next/link';
import type { PdpRefillOfferView } from '@tubutree/app-core/refill/refill-saving';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { trackWebEvent } from '@/lib/analytics';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { Button } from './button';
import { ThumbLine } from './product-thumb';

export interface PdpRefillOfferProps {
  /** Thẻ do `pdpRefillOffer` (app-core) dựng: tiêu đề có số tiết kiệm khi so được, dòng phụ số chai thay và giá gói. */
  view: PdpRefillOfferView;
  /** Lệnh "+ Thêm" của thẻ này đang chạy. */
  busy: boolean;
  /** Một lệnh ghi giỏ khác đang chạy: báo bằng aria-disabled, không `disabled`, để nút đang giữ focus không rớt focus. */
  blocked?: boolean;
  onAdd: (view: PdpRefillOfferView) => void;
  /**
   * Nơi đặt thẻ (`refill_swap_shown.surface`): `pdp` (mặc định) và `order` ghi một lần hiện mỗi thẻ; `landing` (trang Tiết kiệm với Refill, nhiều thẻ)
   * không ghi ở thẻ, trang ghi một lần cho cả danh sách.
   */
  surface?: 'pdp' | 'landing' | 'order';
  /** false: nơi đặt tự ghi lần hiện (trang sản phẩm ghi khi dải chọn cách mua có nút Refill, thẻ chỉ hiện khi khách chọn chế độ đó). Mặc định true. */
  trackShown?: boolean;
  /**
   * Hàng gọn của trang Tiết kiệm với Refill (cờ `catalog.refill_variant_ui_enabled`): chữ thường (không liên kết, không dòng phụ) và nút "+ Thêm".
   * Tên gói kèm dung tích, một câu rẻ hơn và giá gói (giá không bao giờ bị cắt) để khách thêm không mù;
   * số chai thay và lối mở trang gói nằm ở trang chi tiết chai. Không đặt thì thẻ đầy đủ như trước.
   */
  compactLine?: { title: string; saving: string | null; price: string };
  /** Trang Tiết kiệm với Refill: ảnh chai bên trái, nút xuống hàng dưới để tên chiếm hết bề ngang. Không truyền (trang sản phẩm) thì thẻ không ảnh. */
  thumbnail?: string | null;
}

/**
 * Thẻ gói Refill ở trang chi tiết chai đã ghép cặp (tubu-w13-01), thay cho liên kết "Đổi sang túi Refill" cũ dưới dòng Mua lại: MỘT khối, cho mọi khách.
 * Trái: "Chọn túi Refill 10L tiết kiệm 470.000đ (~34%)" và "Thay thế 20 chai nhựa · 890.000đ" (liên kết thật tới trang gói). Phải: "+ Thêm" 44px thêm gói
 * vào giỏ một chạm. Số đo dưới md cùng Mini App (mini.css).
 */
export function PdpRefillOffer({ view, busy, blocked, onAdd, surface = 'pdp', trackShown = true, compactLine, thumbnail }: PdpRefillOfferProps) {
  const paused = useOrderingPaused();
  const id = view.productId;
  useEffect(() => {
    if (trackShown && surface !== 'landing') trackWebEvent('refill_swap_shown', { surface });
  }, [id, surface, trackShown]);
  const pictured = thumbnail !== undefined;
  // Giá và câu rẻ hơn xếp chồng trong chiều cao nút "+ Thêm", nên câu đó không làm thẻ cao thêm.
  const price = compactLine && (
    <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <span className="tubu-refill-offer-price" data-testid="pdp-refill-line-price">{compactLine.price}</span>
      {compactLine.saving ? <span className="tubu-refill-offer-meta" data-testid="pdp-refill-line-saving">{compactLine.saving}</span> : null}
    </span>
  );
  const main = compactLine !== undefined ? (
    <p data-testid="pdp-refill-line" className="tubu-refill-offer-main tubu-hit-44" style={{ margin: 0 }}>
      <span className="tubu-refill-offer-title" data-testid="pdp-refill-line-title">{compactLine.title}</span>
      {!pictured && price}
    </p>
  ) : (
    <Link href={`/san-pham/${encodeURIComponent(view.slug)}`} data-testid="pdp-refill-open" className="tubu-refill-offer-main tubu-hit-44">
      <span className="tubu-refill-offer-title">{view.title}</span>
      <span className="tubu-refill-offer-meta">{view.meta}</span>
      {view.note ? (
        <span className="tubu-refill-offer-meta" data-testid="pdp-refill-note" id={`pdp-refill-note-${view.variationId}`}>
          {view.note}
        </span>
      ) : null}
    </Link>
  );
  const add = paused ? <ConsultButton variant="icon" productId={view.productId} /> : (
    <Button
      variant="secondary"
      className="tubu-refill-offer-add"
      data-testid="pdp-refill-add"
      aria-label={view.addAria}
      aria-describedby={view.note && compactLine === undefined ? `pdp-refill-note-${view.variationId}` : undefined}
      aria-disabled={blocked || undefined}
      loading={busy}
      onPress={() => onAdd(view)}
    >
      {fillCopy('freeship.add')}
    </Button>
  );
  return (
    <div data-testid="pdp-refill" className="tubu-refill-offer">
      <div className={`tubu-refill-offer-card${compactLine ? ' tubu-refill-offer-card--line' : ''}`}>
        {pictured ? (
          <ThumbLine src={thumbnail} size={compactLine ? 56 : undefined} className="tubu-refill-offer-body">
            {main}
            <div className="tubu-refill-offer-foot">
              {price}
              {add}
            </div>
          </ThumbLine>
        ) : (
          <>
            {main}
            {add}
          </>
        )}
      </div>
    </div>
  );
}
