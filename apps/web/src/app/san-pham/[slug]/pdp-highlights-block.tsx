'use client';

import { ecoFactLines } from '@tubutree/app-core/eco/fact-lines';
import { pickEcoSwap } from '@tubutree/app-core/commerce/eco-swap';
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
  ecoSwap: ecoSwapRows,
}: {
  benefit: string | null;
  certifications: readonly string[];
  ecoFacts: unknown;
  productSlug: string;
  /** `ProductDetail.ecoSwap`: API tính sẵn và chỉ gửi khi cờ `catalog.pdp_eco_swap_enabled` bật; thiếu = không có thẻ. */
  ecoSwap?: unknown;
}) {
  const variationId = usePdpSelection()?.selectedId ?? null;
  const ecoSwap = pickEcoSwap(ecoSwapRows, variationId);
  // Có `ecoSwap` thì API đã bỏ sự thật Giảm nhựa khỏi `ecoFacts`: thẻ là chỗ duy nhất nói con số đó.
  const rows = pdpHighlights({ benefit, certifications, eco: ecoFactLines(ecoFacts, variationId) });
  return (
    <>
      <PdpHighlights rows={rows} productSlug={productSlug} />
      {ecoSwap && <EcoSwapCard view={ecoSwap} />}
    </>
  );
}
