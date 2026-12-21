'use client';

// Nguồn: apps/miniapp/src/components/ui/freeship-addon-rail.tsx (cùng props, cùng test-id).
import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { AOV_ADDON_MAX, type AovStage } from '@tubutree/app-core/cart/aov-upsell';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { AddOnRow } from './add-on-row';
import { SectionTitle } from './section-title';

export interface FreeshipAddonItem {
  slug: string;
  name: string;
  thumbnail: string | null;
  /** Giá khách trả (đúng số thẻ đang hiện). */
  price: number;
  /** Giá gạch của thẻ; chỉ `PriceTag` vẽ. */
  compareAt?: number | null;
  /** Phân loại sẽ vào giỏ khi bấm "+ Thêm". */
  variationId: string;
}

export interface FreeshipAddonRailProps {
  items: readonly FreeshipAddonItem[];
  /** Tiêu đề dải; không truyền thì "Gợi ý mua thêm cho đủ Miễn phí giao hàng". Giỏ truyền `aovUpsellGoal().headline` (mốc quà có số còn thiếu, số đều `tabular-nums`). */
  title?: string;
  /** Mốc dải đang nhắm (`AovStage`): ghi ra `data-stage` để kiểm và đo, không đổi cách vẽ. */
  stage?: AovStage;
  /** Món đang được thêm: nút khoá và báo bận để bấm liên tiếp không tạo hai lệnh. Web cho nhiều món bay cùng lúc nên nhận cả danh sách. */
  busySlug?: string | readonly string[] | null;
  onAdd: (item: FreeshipAddonItem) => void;
  /**
   * Giỏ (w47-01): dải gập sẵn sau một dòng "Gợi ý thêm để được Miễn phí giao hàng ▾" (mốc quà thì dòng là tiêu đề có số còn thiếu); chạm mới mở thẻ.
   * Không truyền thì dải mở sẵn có tiêu đề như cũ.
   */
  collapsible?: boolean;
}

/**
 * Gợi ý món bù đơn dưới thanh tiến độ của Giỏ: một hàng tối đa 3 ô (`AddOnRow`, cùng hàng "Mua kèm" của trang chi tiết), không cuộn ngang, như Mini App.
 * Mỗi ô có nút "+" ở góc thêm một sản phẩm chỉ một chạm. Rỗng thì không vẽ gì (chọn món là việc của `pickAovAddons`; dải chỉ cắt thêm ở
 * `AOV_ADDON_MAX` cho chắc).
 */
export function FreeshipAddonRail({
  items,
  title: titleProp,
  stage,
  busySlug = null,
  onAdd,
  collapsible = false,
}: FreeshipAddonRailProps) {
  const [open, setOpen] = useState(!collapsible);
  const listId = useId();
  if (items.length === 0) return null;
  const title = titleProp ?? fillCopy('freeship.addonsTitle');
  const busySlugs = typeof busySlug === 'string' ? [busySlug] : (busySlug ?? []);
  // Mốc giao hàng của Tubu: thanh tiến độ ngay trên đã nói số còn thiếu nên dòng gập không lặp số. Mốc quà, mốc kiện khu: chỉ dải này nói số đó.
  const toggleLabel =
    stage === 'gift' || stage === 'zone' ? title : fillCopy('freeship.boosterToggle');
  return (
    <section
      data-testid="freeship-addons"
      data-stage={stage}
      aria-label={title}
      aria-busy={busySlugs.length > 0 || undefined}
      className="tubu-addon"
    >
      {collapsible ? (
        // Mẫu accordion: tiêu đề bọc nút, trình đọc màn hình vẫn nhảy theo tiêu đề tới dải.
        <h3 className="tubu-addon-heading">
          <button
            type="button"
            data-testid="freeship-addons-toggle"
            aria-expanded={open}
            aria-controls={listId}
            className="tubu-addon-toggle tubu-press"
            onClick={() => setOpen((o) => !o)}
          >
            <span className="tubu-addon-toggle-text">{toggleLabel}</span>
            <ChevronDown size={16} aria-hidden="true" className="tubu-addon-chevron" />
          </button>
        </h3>
      ) : (
        <div className="tubu-addon-head">
          <SectionTitle block>{title}</SectionTitle>
        </div>
      )}
      <AddOnRow
        id={listId}
        hidden={!open}
        items={items.slice(0, AOV_ADDON_MAX)}
        busySlug={busySlug}
        onAdd={onAdd}
        tileTestId="freeship-addon"
        addTestId="freeship-add"
      />
    </section>
  );
}
