import { Leaf } from 'lucide-react';
import type { EcoSwapView } from '@tubutree/app-core/commerce/eco-swap';
import { fillEcoWebCopy } from '@tubutree/app-core/eco/web-copy';

export interface EcoSwapCardProps {
  /** Dòng của phân loại đang chọn (`pickEcoSwap`) trong `ProductDetail.ecoSwap` API tính sẵn: mọi chữ đã điền. */
  view: EcoSwapView;
}

/**
 * Thẻ "Đổi xanh", bản web của `apps/miniapp/src/components/product/eco-swap-card.tsx` (cùng lớp: `.tubu-highlights*` của Điểm nổi bật cộng khung
 * `.tubu-eco-swap`): lượng nhựa bớt được, số chai tương đương, mốc so sánh kèm nguồn, rồi tối đa hai thành phần chính. Thẻ chỉ đọc; web mở được
 * trang ngoài nên nguồn là link mở tab mới.
 */
export function EcoSwapCard({ view }: EcoSwapCardProps) {
  return (
    <section data-pdp-block="eco-swap" data-testid="eco-swap" aria-label={view.label} className="tubu-highlights">
      <div className="tubu-eco-swap">
        <div className="tubu-highlights-certs">
          <Leaf size={16} aria-hidden="true" className="tubu-highlights-icon" />
          <p className="tubu-highlights-text">
            <strong>{view.saved}</strong>
          </p>
          {view.bottles && <span className="tubu-highlights-cert">{view.bottles}</span>}
        </div>
        <p className="tubu-highlights-source">
          {view.lead}
          {' · '}
          <a href={view.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="tubu-hit-44 text-[var(--color-text-link)] underline underline-offset-2">
            {view.sourceLabel}
            <span className="sr-only">, {fillEcoWebCopy('newTab')}</span>
          </a>
        </p>
        {view.ingredientsLabel && (
          <>
            <p className="tubu-highlights-source">{view.ingredientsLabel}</p>
            {/* role="list": Safari VoiceOver bỏ ngữ nghĩa danh sách khi `list-style: none`. */}
            <ul role="list" className="tubu-highlights-list">
              {view.ingredients.map((i) => (
                <li key={i.name} className="tubu-highlights-text">
                  <strong>{i.name}</strong>
                  {i.note && ` · ${i.note}`}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
