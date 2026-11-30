'use client';

import type { ProductCard } from '@tubutree/app-core/api/catalog';
import type { ClipCard } from '@tubutree/app-core/api/clips';
import { ProductGrid } from '@/components/mini';
import { trackContent } from '@/lib/content-tracker';
import { GRID_BRAND } from '@/lib/product-grid';
import { ClipPlayer } from './clip-player';

/** Trình phát của trang video kèm đo: xem đủ 3 giây và xem hết. */
export function ClipVideo({ clip, label }: { clip: Pick<ClipCard, 'id' | 'mp4Url' | 'posterUrl'>; label: string }) {
  return (
    <ClipPlayer
      clip={clip}
      label={label}
      onViewed={() => trackContent({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: clip.id })}
      onCompleted={() => trackContent({ kind: 'VIDEO_COMPLETE', contentType: 'VIDEO', contentId: clip.id })}
    />
  );
}

/** Lưới sản phẩm của video: mỗi lần mở một sản phẩm là một lượt PRODUCT_TAP của video đó. */
export function ClipProducts({ clipId, items }: { clipId: string; items: readonly ProductCard[] }) {
  return (
    <ProductGrid
      items={items}
      variant="grid"
      className={GRID_BRAND}
      shelf="clip.products"
      onOpen={(p) => trackContent({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: clipId, productId: p.id })}
    />
  );
}
