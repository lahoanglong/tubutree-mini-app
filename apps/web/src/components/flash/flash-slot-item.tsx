'use client';

// Nguồn: apps/miniapp/src/components/flash/flash-slot-item.tsx
import { useId, type CSSProperties } from 'react';
import type { FlashSlotItem as FlashSlotItemData, FlashSlotStatus } from '@tubutree/app-core/api/flash-sale';
import { productCardView } from '@tubutree/app-core/commerce/product-card-view';
import { slotBuyLabel, slotItemNote, slotItemNoteSpoken, slotRemindLabel } from '@tubutree/app-core/commerce/flash-slots';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { serverNow } from '@tubutree/app-core/server-clock';
import { flashCardProduct, soldPercent } from '@/lib/flash-display';
import { productHref } from '@/lib/product-href';
import { Button } from '@/components/mini/button';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { FlashSoldBar } from '@/components/mini/flash-sold-bar';
import { ProductTile } from '@/components/mini/product-tile';

/** Chỗ thanh đã bán dưới giá: 4 (cách giá) + 16 (thanh có chữ). */
const SOLD_FOOTER_HEIGHT = 20;
/** Nút ở cuối hàng: cao 44 (vùng chạm), rộng tối đa 96 để cột tên và giá còn đủ chỗ ở màn 375px; nhãn cỡ `label` cho "Đã đặt nhắc" vừa trong 96. */
const ACTION_STYLE: CSSProperties = { minWidth: 0, maxWidth: 96, padding: '0 8px', fontSize: 'var(--type-label-size)', whiteSpace: 'nowrap' };
/** Nút của món hết suất: mờ như ảnh (nút khoá bằng aria-disabled nên không tính tương phản chữ). */
const SOLD_OUT_ACTION_STYLE: CSSProperties = { ...ACTION_STYLE, opacity: 0.55 };
/** Dòng "Hết hàng" thay chỗ thanh đã bán ở khung sắp mở: chữ phụ nằm ngoài phần mờ nên giữ tương phản, cao đúng 16 như thanh. */
const OUT_OF_STOCK_STYLE: CSSProperties = { fontSize: 'var(--type-label-size)', lineHeight: '16px', color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' };

export interface FlashSlotItemProps {
  item: FlashSlotItemData;
  /** Khung của món: đang diễn ra thì có Mua ngay, sắp diễn ra thì có Nhắc tôi. */
  slotStatus: FlashSlotStatus;
  reminded: boolean;
  remindPending: boolean;
  /** "Mua ngay" của món này đang chạy (thêm giỏ rồi sang Thanh toán). */
  buyPending?: boolean;
  /** Một món KHÁC đang Mua ngay: nút này khoá để không thêm hai món cùng lúc. */
  buyLocked?: boolean;
  onBuy: () => void;
  onToggleRemind: () => void;
  /** Giới hạn mua trang đã nói ở đầu: có thì dòng không nhắc lại. */
  saidLimit?: number | null;
}

/**
 * Một dòng món của trang Giờ vàng: thẻ `line` chung + thanh đã bán có chữ ở cuối thân + một nút ở cuối hàng. Thanh đã bán chỉ vẽ khi khung đang diễn ra:
 * khung chưa mở thì chưa có suất nào bán, chữ "Vừa mở bán" của thanh sẽ nói ngược lại với dòng "Bắt đầu sau ..." ngay trên đó (chỗ thanh để trống đúng
 * chiều cao nên thẻ không nhảy khi khung mở). Món hết suất vẫn hiện nhưng ảnh và nút mờ, nút khoá (aria-disabled, không `disabled` thật để vẫn nằm trong
 * thứ tự Tab; lý do đọc qua thanh "Đã bán hết" ở khung đang diễn ra, còn khung sắp mở không có thanh nên dòng "Hết hàng" thay chỗ và nút trỏ aria-describedby tới nó); chữ giữ nguyên độ đậm vì chữ thông tin mờ đi thì tụt dưới tương phản 4,5:1. Chạm nút không mở sản phẩm.
 */
export function FlashSlotItem({ item, slotStatus, reminded, remindPending, buyPending = false, buyLocked = false, onBuy, onToggleRemind, saidLimit = null }: FlashSlotItemProps) {
  const view = productCardView({ product: flashCardProduct(item), flash: item, variant: 'line', now: serverNow() });
  const upcoming = slotStatus === 'UPCOMING';
  const outOfStockId = useId();
  const paused = useOrderingPaused();
  // Món hết hàng thật ở khung sắp mở: không đặt nhắc mới (tới giờ khách nhận thông báo cho món không mua được). Đã nhắc từ trước thì vẫn bỏ nhắc được.
  const remindLocked = item.soldOut && !reminded;
  const action = upcoming ? (
    <Button
      size="md"
      variant={reminded ? 'secondary' : 'primary'}
      loading={remindPending}
      aria-pressed={reminded}
      aria-label={slotRemindLabel(item.productName, reminded)}
      aria-disabled={remindLocked || remindPending || undefined}
      aria-describedby={remindLocked ? outOfStockId : undefined}
      style={remindLocked ? SOLD_OUT_ACTION_STYLE : ACTION_STYLE}
      onPress={() => {
        if (remindLocked || remindPending) return;
        onToggleRemind();
      }}
    >
      {fillCopy(reminded ? 'flash.reminded' : 'flash.remind')}
    </Button>
  ) : (
    paused ? <ConsultButton productId={item.productId} /> :
    <Button
      size="md"
      variant="flash"
      loading={buyPending}
      aria-label={slotBuyLabel(item.productName)}
      aria-disabled={item.soldOut || buyPending || buyLocked || undefined}
      style={item.soldOut ? SOLD_OUT_ACTION_STYLE : ACTION_STYLE}
      onPress={() => {
        if (item.soldOut || buyPending || buyLocked) return;
        onBuy();
      }}
    >
      {fillCopy('flash.buy')}
    </Button>
  );
  return (
    <ProductTile
      view={view}
      variant="line"
      // Sản phẩm nhiều phân loại thì Giờ vàng chỉ gắn vào MỘT phân loại: `?v=` mở trang chi tiết đúng phân loại đó (chỉ khi suất thật sự rẻ hơn), không ra giá thường.
      href={productHref(encodeURIComponent(item.productSlug), view.isFlash ? item.variationId : null)}
      note={slotItemNote(item, saidLimit)}
      noteSpoken={slotItemNoteSpoken(item, saidLimit)}
      dimMedia={item.soldOut}
      footerHeight={SOLD_FOOTER_HEIGHT}
      footer={
        <div style={{ height: SOLD_FOOTER_HEIGHT, paddingTop: 4, boxSizing: 'border-box' }}>
          {!upcoming && (item.soldCount > 0 || item.soldOut) && <FlashSoldBar soldPct={soldPercent(item.soldCount, item.quota)} soldOut={item.soldOut} left={item.stockLeft} />}
          {upcoming && item.soldOut && (
            <span id={outOfStockId} style={OUT_OF_STOCK_STYLE}>
              {fillCopy('flash.outOfStock')}
            </span>
          )}
        </div>
      }
      action={action}
    />
  );
}
