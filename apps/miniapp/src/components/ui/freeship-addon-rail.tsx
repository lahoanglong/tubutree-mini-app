import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { AOV_ADDON_MAX, type AovStage } from '@tubutree/app-core/cart/aov-upsell';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { AddOnRow } from './add-on-row';
import { SectionTitle } from './section-title';
import '../../css/freeship.css';
import '../../css/declutter.css';

export interface FreeshipAddonItem {
  slug: string;
  name: string;
  thumbnail: string | null;
  price: number;
  compareAt?: number | null;
  variationId: string;
}

export interface FreeshipAddonRailProps {
  items: readonly FreeshipAddonItem[];
  /** Tiêu đề dải; không truyền thì "Gợi ý mua thêm cho đủ Miễn phí giao hàng". Giỏ truyền `aovUpsellGoal().headline` (mốc quà có số còn thiếu, số đều `tabular-nums`). */
  title?: string;
  /** Mốc dải đang nhắm (`AovStage`): ghi ra `data-stage` để kiểm và đo, không đổi cách vẽ. */
  stage?: AovStage;
  /** Món đang được thêm: nút của thẻ này khoá và báo bận, các thẻ khác vẫn bấm được. */
  busySlug?: string | null;
  onAdd: (item: FreeshipAddonItem) => void;
  /**
   * Giỏ (w47-01): dải gập sẵn sau một dòng "Gợi ý thêm để được Miễn phí giao hàng ▾" (mốc quà thì dòng là tiêu đề có số còn thiếu); chạm mới mở thẻ.
   * Không truyền thì dải mở sẵn có tiêu đề như cũ.
   */
  collapsible?: boolean;
}

/**
 * Gợi ý món bù đơn dưới thanh tiến độ của Giỏ: một hàng tối đa 3 ô (`AddOnRow`, cùng hàng "Mua kèm" của trang chi tiết), không cuộn ngang. Mỗi ô ảnh 64
 * có nút "+" ở góc đưa món vào giỏ một chạm (đúng phân loại đại diện của thẻ), tên hai dòng và giá. Không có món thì không vẽ gì; chọn món là việc của
 * `pickAovAddons` (Giỏ) ở app-core, dải chỉ cắt thêm ở `AOV_ADDON_MAX` cho chắc.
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
  // Mốc giao hàng của Tubu: thanh tiến độ ngay trên đã nói số còn thiếu nên dòng gập không lặp số. Mốc quà, mốc kiện khu: chỉ dải này nói số đó.
  const toggleLabel =
    stage === 'gift' || stage === 'zone' ? title : fillCopy('freeship.boosterToggle');
  return (
    <section
      data-testid="freeship-addons"
      data-stage={stage}
      aria-label={title}
      aria-busy={busySlug !== null || undefined}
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
        <div className="tubu-addon-title">
          <SectionTitle>{title}</SectionTitle>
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
