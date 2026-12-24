'use client';

import { useEffect, useRef } from 'react';
import type { CategoryNode } from '@tubutree/app-core/browse/category-tree';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Chip } from '@/components/mini/chip';

export interface CategoryChipRowProps {
  parent: CategoryNode;
  chips: CategoryNode[];
  /** Danh mục đang xem: chính `parent` hoặc một trong `chips`. */
  activeId: string;
  onSelect: (id: string) => void;
}

/**
 * Chip danh mục tầng 2 (chỉ khi danh mục có con): "Tất cả" quay về cha, mỗi con một chip. Chạm chip đang chọn không làm gì.
 * Đệm dọc 6px để vùng chạm 44px của Chip không bị `.scroll-x` cắt; hàng tràn ra mép màn hình điện thoại như Mini App (`maxWidth: 'none'` vì `.scroll-x` có max-width 100% sẽ chặn lề âm). Từ lg cột lọc
 * bên trái đã có cây danh mục nên hàng chip ẩn đi.
 */
export function CategoryChipRow({ parent, chips, activeId, onSelect }: CategoryChipRowProps) {
  const pick = (id: string) => {
    if (id !== activeId) onSelect(id);
  };
  const rowRef = useRef<HTMLDivElement>(null);
  // Đổi danh mục là sang trang khác nên hàng chip dựng lại từ đầu. Trượt riêng hàng này: scrollIntoView kéo cả trang khi khách bấm Quay lại.
  useEffect(() => {
    const row = rowRef.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && chip) row.scrollLeft = Math.max(0, chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2);
  }, [activeId]);
  return (
    <div
      ref={rowRef}
      role="group"
      aria-label={fillCopy('browse.chipsLabel')}
      className="scroll-x tubu-bleed px-4 md:px-0 lg:hidden"
      style={{ gap: 8, paddingTop: 6, paddingBottom: 6 }}
    >
      <Chip selected={activeId === parent.id} onPress={() => pick(parent.id)}>
        {fillCopy('browse.all')}
      </Chip>
      {chips.map((c) => (
        <Chip key={c.id} selected={activeId === c.id} onPress={() => pick(c.id)}>
          {c.name}
        </Chip>
      ))}
    </div>
  );
}
