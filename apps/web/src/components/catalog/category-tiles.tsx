'use client';

import type { CSSProperties, ReactNode } from 'react';
import { HUB_CATEGORY_MAX, HUB_TILE_HEIGHT, hubPlaceholderTiles }from '@tubutree/app-core/browse/hub';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { CategoryEntry } from '@/lib/browse-categories';
import { fallBackToOriginal, sizedImage } from '@/lib/image-src';
import { Icon, Section, SectionHeader, Skeleton, Text } from '@/components/mini';

const GRID: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 'var(--space-stack-sm)' };
const MEDIA = 40;

export interface CategoryTilesProps {
  entries: CategoryEntry[];
  isLoading: boolean;
  /** Số ô của lần tải trước (khung chờ tự chặn ở `HUB_CATEGORY_MAX`); biết trước số ô thật thì khung chờ khớp hàng thật. */
  placeholderCount: number;
  onSelect: (entry: CategoryEntry) => void;
  onSelectAll: () => void;
}

const TILE_STYLE: CSSProperties = {
  minHeight: HUB_TILE_HEIGHT,
  minWidth: 0,
  padding: '8px 2px',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'flex-start',
  gap: 6,
  fontFamily: 'inherit',
  background: 'transparent',
  border: 'none',
  cursor: 'pointer',
};

function Tile({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <button type="button" className="tubu-press" aria-label={label} onClick={onPress} style={TILE_STYLE}>
      <span
        aria-hidden="true"
        style={{ width: MEDIA, height: MEDIA, flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--radius-control)', background: 'var(--color-bg-media)', overflow: 'hidden' }}
      >
        {children}
      </span>
      <Text
        variant="caption"
        data-tile-label=""
        style={{ fontWeight: 600, textAlign: 'center', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere', maxWidth: '100%' }}
      >
        {label}
      </Text>
    </button>
  );
}

/**
 * Ô danh mục ở hub (nguồn: apps/miniapp/src/components/catalog/category-tiles.tsx): lưới 4 cột để thấy đủ nhóm, tối đa `HUB_CATEGORY_MAX` ô.
 * Lối mở danh sách không lọc là "Xem tất cả" ở tiêu đề, luôn hiện. Là `<button>` thật; tên truy cập là nhãn
 * (ảnh/icon trang trí). Chưa có cây danh mục thì `entries` là 4 phân khúc dự phòng, hub vẫn đủ lối vào.
 */
export function CategoryTiles({ entries, isLoading, placeholderCount, onSelect, onSelectAll }: CategoryTilesProps) {
  const title = fillCopy('browse.categories');
  return (
    <Section id="browse-categories" label={title}>
      <SectionHeader title={title} action={{ onPress: onSelectAll }} />
      {isLoading ? (
        <div data-testid="category-grid-loading" aria-hidden="true" style={GRID}>
          {Array.from({ length: hubPlaceholderTiles(placeholderCount) }, (_, i) => (
            <Skeleton key={i} height={HUB_TILE_HEIGHT} radius="var(--radius-control)" />
          ))}
        </div>
      ) : (
        <div data-testid="category-grid" style={GRID}>
          {entries.slice(0, HUB_CATEGORY_MAX).map((e) => (
            <Tile key={`${e.kind}:${e.key}`} label={e.label} onPress={() => onSelect(e)}>
              {e.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={sizedImage(e.image, MEDIA).src} onError={fallBackToOriginal(e.image)} alt="" width={MEDIA} height={MEDIA} loading="lazy" style={{ width: MEDIA, height: MEDIA, objectFit: 'cover' }} />
              ) : (
                <Icon icon={e.icon} size="md" tone="brand" />
              )}
            </Tile>
          ))}
        </div>
      )}
    </Section>
  );
}
