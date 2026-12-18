'use client';

import dynamic from 'next/dynamic';
import { useCallback, useMemo } from 'react';
import type { ProductDetail as CoreProductDetail } from '@tubutree/app-core/api/catalog';
import { storyProductWithoutLead } from '@tubutree/app-core/commerce/pdp-info';
import { hasOwnStory, resolveStoryConfig } from '@tubutree/app-core/commerce/product-story';
import { ecoFactLines } from '@tubutree/app-core/eco/fact-lines';
import { pdpShownEcoKinds } from '@tubutree/app-core/commerce/pdp-highlights';
import { resolveStoryV2 } from '@tubutree/app-core/commerce/story-v2';
import { ecoKindsShownBySwap, ecoLinesBesideSwap, ecoSwapShown } from '@tubutree/app-core/commerce/eco-swap';
import { usePdpSelection } from '@/components/pdp-selection';
import type { ProductDetail } from '@/lib/api';
import { pdpBand } from './pdp-sections';

// Dải câu chuyện nằm dưới trang và chỉ có ở món có câu chuyện riêng: hai khối nặng này tải ở chunk riêng (vẫn dựng ở máy chủ, nên HTML và SEO giữ nguyên) để không tính vào JS tải lần đầu của trang chi tiết.
const ProductStoryShowcase = dynamic(() => import('@/components/mini/product-story-showcase').then((m) => m.ProductStoryShowcase));
const StoryScenesV2 = dynamic(() => import('@/components/mini/story-scenes-v2').then((m) => m.StoryScenesV2));

/**
 * Dải câu chuyện sản phẩm trên trang chi tiết: MỘT bản ở phần dưới trang (sau Thành phần), mọi khổ. Chỉ vẽ khi sản phẩm có câu chuyện riêng đang bật
 * (`hasOwnStory`: đã lưu, hoặc viết tay theo slug); kịch bản tự sinh từ thành phần hay cấp nhãn chỉ lặp lại khối Thành phần nên không vẽ. Khung ảnh của dải không lặp ảnh đầu thư viện
 * ngay phía trên (`storyProductWithoutLead`). Phân loại dùng chung với giá và nút mua qua `PdpSelectionProvider`.
 * Khung toàn màn không mở từ đây: dải đã kể đủ các chương ngay trên trang, nút mua nằm ở khối mua; khung toàn màn chỉ còn cho Reel ở Trang chủ.
 */
export function PdpStory({ product, storyV2 = false, highlightBenefit = null, ecoSwapEnabled = false }: { product: ProductDetail; /** Cờ `catalog.pdp_eco_swap_enabled`, cùng giá trị truyền cho `PdpHighlightsBlock`. */ ecoSwapEnabled?: boolean; /** Mô tả ngắn đang đưa vào Điểm nổi bật (cùng đầu vào với `PdpHighlightsBlock`). */ highlightBenefit?: string | null; /** Cờ `product_story.v2_enabled` (cấu hình công khai). Tắt: trang y như cũ. */ storyV2?: boolean }) {
  const selection = usePdpSelection();
  const pick = useCallback(
    (id: string) => {
      if (!selection) return;
      selection.userPicked.current = true;
      selection.setSelectedId(id);
    },
    [selection],
  );
  // Kiểu của web chưa khai `attributes` của phân loại và `storyConfig` (máy chủ vẫn trả); dải câu chuyện không đọc `attributes`, chỉ cần khớp hợp đồng chung với Mini.
  const full = useMemo<CoreProductDetail>(() => ({ ...product, variations: product.variations.map((v) => ({ attributes: {}, ...v })) }), [product]);
  const core = useMemo<CoreProductDetail | null>(() => {
    const config = hasOwnStory(full) ? resolveStoryConfig(full) : null;
    return config ? storyProductWithoutLead(full, config) : null;
  }, [full]);

  // Cờ tắt: `resolveStoryV2` trả null và không đọc gì thêm, nên cây dựng ra y như trước khi có v2.
  // Cùng đầu vào với `PdpHighlightsBlock`: thẻ Đổi xanh hiện thì dòng Giảm nhựa rời Điểm nổi bật và thẻ tính là đã nói loại đó, dải câu chuyện không nhắc lại.
  const shownEcoKinds = useMemo(() => {
    if (!storyV2) return [];
    const ecoFacts = (full as { ecoFacts?: unknown }).ecoFacts;
    const variationId = selection?.selectedId ?? null;
    const swap = ecoSwapShown(ecoSwapEnabled, { ecoFacts, variationId, ingredients: full.ingredients });
    return [...pdpShownEcoKinds({ benefit: highlightBenefit, certifications: full.certifications, eco: ecoLinesBesideSwap(ecoFactLines(ecoFacts, variationId), swap) }), ...ecoKindsShownBySwap(swap)];
  }, [storyV2, highlightBenefit, full, selection?.selectedId, ecoSwapEnabled]);
  const v2 = useMemo(
    () => (storyV2 ? resolveStoryV2({ config: full.storyConfig, ecoFacts: (full as { ecoFacts?: unknown }).ecoFacts, brand: null, variationId: selection?.selectedId, flagOn: true, shownEcoKinds }) : null),
    [storyV2, full, selection?.selectedId, shownEcoKinds],
  );

  if (!core && !v2) return null;
  return (
    <section
      data-testid="pdp-story"
      data-section="pdp-story"
      data-pdp-block="story"
      className={`${pdpBand} min-w-0 md:rounded-card md:bg-[var(--color-bg-surface)] md:p-6`}
    >
      {core ? <ProductStoryShowcase product={core} selectedVariationId={selection?.selectedId} onSelectVariation={selection ? pick : undefined} /> : null}
      {v2 ? <StoryScenesV2 view={v2} /> : null}
    </section>
  );
}
