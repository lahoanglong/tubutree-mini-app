'use client';

import { ecoFactLines } from '@tubutree/app-core/eco/fact-lines';
import { ecoLinesBesideSwap, ecoSwapShown, type EcoSwapInput } from '@tubutree/app-core/commerce/eco-swap';
import { pdpHighlights } from '@tubutree/app-core/commerce/pdp-highlights';
import { EcoSwapCard } from '@/components/mini/eco-swap-card';
import { PdpHighlights } from '@/components/mini/pdp-highlights';
import { usePdpSelection } from '@/components/pdp-selection';

/**
 * Khối "Điểm nổi bật" của trang sản phẩm web: Điểm cộng xanh đọc theo phân loại đang chọn (`ecoFactLines`) nên chọn dòng ở trình duyệt, cùng luật
 * `pdpHighlights` với Mini App (tối đa 3 dòng gộp mô tả ngắn, Điểm cộng xanh, chứng nhận).
 */
export function PdpHighlightsBlock({
  benefit,
  certifications,
  ecoFacts,
  productSlug,
  ecoSwapEnabled,
  ingredients,
}: {
  benefit: string | null;
  certifications: readonly string[];
  ecoFacts: unknown;
  productSlug: string;
  /** `PublicConfig.pdpEcoSwapEnabled`; thiếu = tắt. */
  ecoSwapEnabled?: boolean;
  ingredients?: EcoSwapInput['ingredients'];
}) {
  const variationId = usePdpSelection()?.selectedId ?? null;
  const ecoSwap = ecoSwapShown(ecoSwapEnabled, { ecoFacts, variationId, ingredients });
  const rows = pdpHighlights({ benefit, certifications, eco: ecoLinesBesideSwap(ecoFactLines(ecoFacts, variationId), ecoSwap) });
  return (
    <>
      <PdpHighlights rows={rows} productSlug={productSlug} />
      {ecoSwap && <EcoSwapCard view={ecoSwap} />}
    </>
  );
}
