'use client';

// Nguồn: apps/miniapp/src/components/ui/combo-card.tsx
import { Fragment, type CSSProperties } from 'react';
import { comboItemPrices } from '@tubutree/app-core/commerce/combo-item-prices';
import type { ProductCardView } from '@tubutree/app-core/commerce/product-card-view';
import { vnd } from '@tubutree/app-core/commerce/money';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Button } from './button';
import { Card } from './card';
import { PriceTag } from './price-tag';
import { ProductThumb } from './product-thumb';

/** `ProductCardView` chưa mang ảnh (P4 có thể thêm); ảnh nhận riêng để hai bên không chờ nhau, giao nhau vẫn đúng khi P4 thêm trường. */
export type ComboCardItem = ProductCardView & { thumbnail?: string | null };

export interface ComboCardProps {
  title: string;
  items: ComboCardItem[];
  /** % giảm của cả bộ, từ API (đã kẹp `storefront.max_combo_pct`). */
  pct: number;
  /** Tổng giá lẻ của các món. */
  total: number;
  /** Tổng sau giảm do API tính; ComboCard chỉ trừ hai số này để ra "Tiết kiệm", không tự tính khoản giảm. */
  comboTotal: number;
  onAddAll: () => void;
  busy?: boolean;
  /** Có thì hiện nút phụ "Xem từng món". */
  onSeeItems?: () => void;
  /**
   * Mỗi dòng món kèm giá: giá trong bộ cạnh giá lẻ gạch (`comboItemPrices`), hay chỉ giá lẻ khi máy chủ kẹp mức giảm. Bật ở trang sản phẩm và
   * Bộ quà tặng, nơi khách so từng món trước khi mua cả bộ; Trang chủ và gian hàng giữ danh sách tên. Bộ tạm hết hay không giảm thì như tắt.
   */
  itemPrices?: boolean;
}

/** Tối đa 3 ảnh trong dải; món thứ 4 trở đi gộp thành một ô "+n" (critique-store 3.1b). */
const MAX_THUMBS = 3;
/** Số tên món tối đa trong danh sách đọc (không hiện ra mắt) khi không có giá từng món. */
const MAX_LISTED = 3;
const PLUS: CSSProperties = {
  color: 'var(--color-text-tertiary)',
  fontWeight: 600,
  fontSize: 'var(--type-body-md-size)',
  lineHeight: 1,
};
const THUMB = 56;
/** Nút "Combo tạm hết": nhìn như nút khoá nhưng vẫn là `aria-disabled` (Tab tới được, đọc được tên) thay vì `disabled`. */
const SOLD_OUT_BUTTON: CSSProperties = {
  background: 'var(--color-action-primary-bg-disabled)',
  color: 'var(--color-text-secondary)',
  cursor: 'default',
};
const ITEM_LINE: CSSProperties = {
  fontSize: 'var(--type-caption-size)',
  lineHeight: 'var(--type-caption-lh)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};
/** Dòng món có giá: tên co lại (cắt "…"), giá không co; cỡ giá sm cao đúng bằng dòng caption nên thẻ không cao thêm. */
const PRICED_LINE: CSSProperties = {
  display: 'flex',
  alignItems: 'baseline',
  gap: 'var(--space-inline-sm)',
};
/** Chỉ cho trình đọc màn hình: tên món nằm trong DOM nhưng không chiếm chỗ (thẻ chỉ có ảnh, tiêu đề, giá, một nút). */
const SR_ONLY: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
};
const TITLE: CSSProperties = {
  margin: 0,
  minWidth: 0,
  fontFamily: 'var(--font-ui)',
  fontSize: 'var(--type-body-md-size)',
  lineHeight: 'var(--type-body-md-lh)',
  fontWeight: 700,
  color: 'var(--color-text-primary)',
  overflow: 'hidden',
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 2,
  overflowWrap: 'anywhere',
};
const SAVE_BADGE: CSSProperties = {
  alignSelf: 'flex-start',
  padding: '2px 8px',
  borderRadius: 'var(--radius-pill)',
  background: 'var(--color-bg-chip)',
  color: 'var(--color-text-price-deal)',
  fontSize: 'var(--type-caption-size)',
  lineHeight: 'var(--type-caption-lh)',
  fontWeight: 700,
  fontVariantNumeric: 'tabular-nums',
};

/**
 * Khối "mua cả bộ" (Shopee/GrabMart): nhãn "Tiết kiệm …" một chỗ, dải ảnh nối bằng dấu "+", tiêu đề tối đa 2 dòng, một dòng giá combo
 * kèm giá lẻ gạch, một nút "Thêm cả combo". Tên món vẫn có trong DOM cho trình đọc màn hình (danh sách ẩn), hoặc hiện kèm giá từng
 * món khi `itemPrices`. Có `onSeeItems` thì cả dải ảnh là nút "Xem từng món" (không thêm nút thứ hai).
 * Không dùng `ProductTile`: món trong combo không phải thẻ để bấm vào từng cái. Giá combo ≥ tổng lẻ thì không có nhãn tiết kiệm
 * (không bao giờ "0đ" hay số âm). Có món `stock==='out'` thì không thể thêm cả bộ (API từ chối cả lô): nút thành "Combo tạm hết",
 * bỏ nhãn tiết kiệm (khoản tiết kiệm không mua được); dải ảnh vẫn bấm được để khách chọn món còn hàng.
 */
export function ComboCard({
  title,
  items,
  pct,
  total,
  comboTotal,
  onAddAll,
  busy = false,
  onSeeItems,
  itemPrices = false,
}: ComboCardProps) {
  if (items.length === 0) return null;
  const shown = items.slice(0, MAX_THUMBS);
  const extra = items.length - shown.length;
  const saving =
    Number.isFinite(total) && Number.isFinite(comboTotal) && total > comboTotal
      ? total - comboTotal
      : 0;
  const soldOut = items.some((it) => it.stock === 'out');
  const prices =
    itemPrices && saving > 0 && !soldOut
      ? comboItemPrices(
          items.map((it) => it.price),
          pct,
          total,
          comboTotal,
        )
      : null;
  const listed = prices ? items.length : MAX_LISTED;
  const strip = (
    <div aria-hidden="true" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      {shown.map((it, i) => (
        <Fragment key={it.id}>
          {i > 0 && <span style={PLUS}>+</span>}
          <span
            data-testid="combo-thumb"
            style={{ opacity: it.stock === 'out' ? 0.5 : 1, display: 'inline-flex' }}
          >
            <ProductThumb src={it.thumbnail} alt="" size={THUMB} />
          </span>
        </Fragment>
      ))}
      {extra > 0 && (
        <>
          <span style={PLUS}>+</span>
          <span
            data-testid="combo-more"
            style={{
              flex: '0 0 auto',
              width: THUMB,
              height: THUMB,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 'var(--radius-media)',
              background: 'var(--color-bg-chip)',
              color: 'var(--color-text-secondary)',
              fontWeight: 700,
              fontSize: 'var(--type-body-md-size)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {fillCopy('combo.more', { n: extra })}
          </span>
        </>
      )}
    </div>
  );
  return (
    <Card variant="outline" padding={12}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {saving > 0 && !soldOut && (
          <span data-testid="combo-save" style={SAVE_BADGE}>
            {fillCopy('combo.save', { save: vnd(saving) })}
          </span>
        )}

        {onSeeItems ? (
          <button
            type="button"
            className="tubu-press"
            aria-label={fillCopy('combo.seeItems')}
            onClick={onSeeItems}
            style={{
              display: 'block',
              minHeight: 44,
              padding: 0,
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            {strip}
          </button>
        ) : (
          strip
        )}

        <h3 style={TITLE}>{title}</h3>

        <ul
          aria-label={fillCopy('combo.itemsLabel', { n: items.length })}
          style={
            prices
              ? {
                  listStyle: 'none',
                  margin: 0,
                  padding: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }
              : { ...SR_ONLY, listStyle: 'none' }
          }
        >
          {items.slice(0, listed).map((it, i) => {
            const name = it.stockText ? `${it.name} · ${it.stockText}` : it.name;
            const color =
              it.stock === 'out' ? 'var(--color-text-tertiary)' : 'var(--color-text-secondary)';
            const row = prices?.[i];
            if (!row) {
              return (
                <li key={it.id} style={{ ...ITEM_LINE, color }}>
                  {name}
                </li>
              );
            }
            return (
              <li key={it.id} data-testid="combo-item-price" style={{ ...PRICED_LINE, color }}>
                <span style={{ ...ITEM_LINE, flex: '1 1 auto', minWidth: 0 }}>{name}</span>
                <PriceTag
                  value={row.comboPrice ?? row.price}
                  compareAt={row.comboPrice === null ? undefined : row.price}
                  size="sm"
                  tone={row.comboPrice === null ? 'default' : 'deal'}
                  style={{ flex: '0 0 auto' }}
                />
              </li>
            );
          })}
        </ul>

        {/* Tạm hết: khoản tiết kiệm không mua được nên không gạch giá cũ và không tô màu giảm. */}
        <div>
          <PriceTag
            value={comboTotal}
            compareAt={soldOut ? undefined : total}
            size="md"
            tone={saving > 0 && !soldOut ? 'deal' : 'default'}
          />
        </div>

        {soldOut ? (
          // Tên nút kèm tên combo: hai combo cùng hết hàng trên một trang không trùng tên.
          <Button
            fullWidth
            aria-disabled
            aria-label={fillCopy('combo.soldOutSpoken', { title })}
            style={{ ...SOLD_OUT_BUTTON, borderRadius: 'var(--radius-pill)' }}
          >
            {fillCopy('combo.soldOut')}
          </Button>
        ) : (
          <Button
            fullWidth
            loading={busy}
            aria-label={fillCopy('combo.addSpoken', {
              title,
              n: items.length,
              price: vnd(comboTotal),
            })}
            onPress={onAddAll}
            style={{ borderRadius: 'var(--radius-pill)' }}
          >
            {fillCopy('combo.add')}
          </Button>
        )}
      </div>
    </Card>
  );
}
