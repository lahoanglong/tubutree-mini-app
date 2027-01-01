'use client';

// Nguồn: apps/miniapp/src/components/ui/add-on-row.tsx (cùng props, cùng test-id).
import { Check, Plus } from 'lucide-react';
import { vnd } from '@tubutree/app-core/commerce/money';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { PriceTag } from './price-tag';
import { ProductThumb } from './product-thumb';

/** Số ô tối đa của hàng: ba ô vừa một hàng ở khổ 320–375 mà không cuộn ngang. */
export const ADD_ON_ROW_MAX = 3;

export interface AddOnRowItem {
  /** Có thì nút lúc tạm ngưng đặt hàng là "Chọn nơi mua" của đúng món này. */
  productId?: string;
  slug: string;
  variationId: string;
  name: string;
  thumbnail: string | null;
  /** Giá khách trả (đúng số ô ghi). */
  price: number;
  /** Giá gạch; chỉ `PriceTag` vẽ. */
  compareAt?: number | null;
}

export interface AddOnRowProps<T extends AddOnRowItem> {
  items: readonly T[];
  onAdd: (item: T) => void;
  /** Slug của món đang được thêm: nút của ô đó khoá và báo bận, ô khác vẫn bấm được. Web cho nhiều món bay cùng lúc nên nhận cả danh sách. */
  busySlug?: string | readonly string[] | null;
  /** Nơi dùng một khoá thêm chung (trang chi tiết): đang thêm thì mọi ô báo khoá. Giỏ khoá theo từng món nên để mặc định. */
  busyLocksRow?: boolean;
  /** Slug của các món đã thêm trong lượt xem này: nút thành dấu ✓ và khoá, để ô không nhảy khỏi hàng dưới ngón tay. */
  addedSlugs?: ReadonlySet<string>;
  /** test-id của mỗi ô và của nút "+" (giữ test-id cũ của từng nơi dùng). */
  tileTestId: string;
  addTestId: string;
  id?: string;
  hidden?: boolean;
}

/**
 * Một hàng tối đa `ADD_ON_ROW_MAX` ô món kèm nhỏ, không cuộn ngang: ảnh 64 có nút "+" ở góc (vùng chạm 44), tên tối đa ba dòng, giá.
 * Một chạm thêm đúng một đơn vị của phân loại trong ô. Trang chi tiết ("Mua kèm") và Giỏ (dải mua thêm cho đủ mốc) dùng chung để hai nơi nhìn như nhau.
 * Chọn món, giá và luật cùng kiện là việc của app-core; hàng chỉ vẽ.
 */
export function AddOnRow<T extends AddOnRowItem>({
  items,
  onAdd,
  busySlug = null,
  busyLocksRow = false,
  addedSlugs,
  tileTestId,
  addTestId,
  id,
  hidden,
}: AddOnRowProps<T>) {
  const paused = useOrderingPaused();
  if (items.length === 0) return null;
  const busySlugs = typeof busySlug === 'string' ? [busySlug] : (busySlug ?? []);
  return (
    <ul id={id} hidden={hidden} className="tubu-addon-row">
      {items.slice(0, ADD_ON_ROW_MAX).map((item) => {
        const busy = busySlugs.includes(item.slug);
        const added = addedSlugs?.has(item.slug) ?? false;
        // aria-disabled thay `disabled` để nút vừa thêm giữ tiêu điểm bàn phím.
        const locked = (busyLocksRow ? busySlugs.length > 0 : busy) || added;
        const deal = item.compareAt != null && item.compareAt > item.price;
        return (
          <li
            key={item.slug}
            data-testid={tileTestId}
            data-slug={item.slug}
            data-variation-id={item.variationId}
            className="tubu-addon-tile"
          >
            <div className="tubu-addon-media">
              <ProductThumb src={item.thumbnail} alt="" size={64} />
              {paused ? (
                <span className="tubu-addon-plus">
                  <ConsultButton variant="icon" productId={item.productId} />
                </span>
              ) : (
              <button
                type="button"
                data-testid={addTestId}
                data-added={added || undefined}
                aria-label={fillCopy(added ? 'fbt.addedAria' : 'fbt.addAria', {
                  name: item.name,
                  price: vnd(item.price),
                })}
                aria-busy={busy || undefined}
                aria-disabled={locked || undefined}
                className="tubu-press tubu-hit-44-square tubu-addon-plus"
                onClick={() => {
                  if (locked) return;
                  onAdd(item);
                }}
              >
                {added ? <Check size={16} strokeWidth={2.5} aria-hidden /> : <Plus size={16} strokeWidth={2.5} aria-hidden />}
              </button>
              )}
            </div>
            <span className="tubu-addon-tile-name">{item.name}</span>
            <PriceTag value={item.price} compareAt={item.compareAt} size="sm" tone={deal ? 'deal' : 'default'} />
          </li>
        );
      })}
    </ul>
  );
}
