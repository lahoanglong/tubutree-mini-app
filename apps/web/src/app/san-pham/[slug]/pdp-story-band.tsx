'use client';

import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import type { ProductDetail as CoreProductDetail } from '@tubutree/app-core/api/catalog';
import type { ProductStoryConfig } from '@tubutree/shared-types';
import { ecoFactLines } from '@tubutree/app-core/eco/fact-lines';
import { pdpShownEcoKinds } from '@tubutree/app-core/commerce/pdp-highlights';
import { resolveStoryV2 } from '@tubutree/app-core/commerce/story-v2';
import { usePdpSelection } from '@/components/pdp-selection';
import type { ProductDetail } from '@/lib/api';
import { pdpBand } from './pdp-sections';

// Mỗi món thường chỉ có một trong hai loại nên tải riêng. HTML vẫn dựng ở máy chủ.
const ProductStoryShowcase = dynamic(() => import('@/components/mini/product-story-showcase').then((m) => m.ProductStoryShowcase));
const StoryScenesV2 = dynamic(() => import('@/components/mini/story-scenes-v2').then((m) => m.StoryScenesV2));

/**
 * Thân của `PdpStory` (điều kiện vẽ và câu chuyện để vẽ quyết ở đó).
 * Khung toàn màn không mở từ đây: khối đã kể đủ 5 phần ngay trên trang, nút mua nằm ở khối mua; khung toàn màn chỉ còn cho Reel ở Trang chủ.
 */
export function PdpStoryBand({ product, config, storyV2, highlightBenefit }: { product: ProductDetail; config: ProductStoryConfig | null; storyV2: boolean; highlightBenefit: string | null }) {
  const selection = usePdpSelection();
  // Kiểu của web chưa khai `attributes` của phân loại và `storyConfig` (máy chủ vẫn trả); khối câu chuyện không đọc `attributes`, chỉ cần khớp hợp đồng chung với Mini.
  const full = useMemo<CoreProductDetail>(() => ({ ...product, variations: product.variations.map((v) => ({ attributes: {}, ...v })) }), [product]);

  // Cờ tắt: `resolveStoryV2` trả null và không đọc gì thêm, nên cây dựng ra y như trước khi có v2.
  const shownEcoKinds = useMemo(
    () => (storyV2 ? pdpShownEcoKinds({ benefit: highlightBenefit, certifications: full.certifications, eco: ecoFactLines((full as { ecoFacts?: unknown }).ecoFacts, selection?.selectedId ?? null) }) : []),
    [storyV2, highlightBenefit, full, selection?.selectedId],
  );
  const v2 = useMemo(
    () => (storyV2 ? resolveStoryV2({ config: full.storyConfig, ecoFacts: (full as { ecoFacts?: unknown }).ecoFacts, brand: null, variationId: selection?.selectedId, flagOn: true, shownEcoKinds }) : null),
    [storyV2, full, selection?.selectedId, shownEcoKinds],
  );

  const [brokenConfig, setBrokenConfig] = useState<ProductStoryConfig | null>(null);
  const shown = config === brokenConfig ? null : config;

  if (!shown && !v2) return null;
  return (
    <section
      data-testid="pdp-story"
      data-section="pdp-story"
      data-pdp-block="story"
      className={`${pdpBand} min-w-0 md:rounded-card md:bg-[var(--color-bg-surface)] md:p-6`}
    >
      {shown ? <ProductStoryShowcase product={full} config={shown} onPhotoError={() => setBrokenConfig(shown)} /> : null}
      {v2 ? <StoryScenesV2 view={v2} /> : null}
    </section>
  );
}
