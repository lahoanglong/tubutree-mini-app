import { Leaf } from 'lucide-react';
import { ecoSwapCopy, type EcoSwapView } from '@tubutree/app-core/commerce/eco-swap';
import { fillEcoWebCopy } from '@tubutree/app-core/eco/web-copy';

export interface EcoSwapCardProps {
  /** Thẻ do `ecoSwapShown` (app-core) dựng từ sự thật Giảm nhựa đã duyệt và thành phần admin nhập. */
  view: EcoSwapView;
}

/**
 * Thẻ "Đổi xanh", bản web của `apps/miniapp/src/components/product/eco-swap-card.tsx` (cùng lớp `.tubu-eco-swap*`): lượng nhựa bớt được, số chai tương
 * đương, mốc so sánh kèm nguồn, rồi tối đa hai thành phần chính. Thẻ chỉ đọc; web mở được trang ngoài nên nguồn là link mở tab mới.
 */
export function EcoSwapCard({ view }: EcoSwapCardProps) {
  const lead = [view.baseline, ecoSwapCopy('estimate')].filter(Boolean).join(' · ');
  return (
    <section data-pdp-block="eco-swap" data-testid="eco-swap" aria-label={ecoSwapCopy('label')} className="tubu-eco-swap">
      <div className="tubu-eco-swap-card">
        <div className="tubu-eco-swap-head">
          <Leaf size={16} aria-hidden="true" className="tubu-eco-swap-icon" />
          <p className="tubu-eco-swap-saved">{view.saved}</p>
          {view.bottles && <span className="tubu-eco-swap-bottles">{view.bottles}</span>}
        </div>
        <p className="tubu-eco-swap-meta">
          {lead}
          {' · '}
          <a href={view.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="tubu-hit-44 text-[var(--color-text-link)] underline underline-offset-2">
            {ecoSwapCopy('sourceOf', { host: view.sourceHost })}
            <span className="sr-only">, {fillEcoWebCopy('newTab')}</span>
          </a>
        </p>
        {view.ingredients.length > 0 && (
          <>
            <p className="tubu-eco-swap-meta">
              {ecoSwapCopy('ingredients')}
              {view.moreIngredients > 0 && ` ${ecoSwapCopy('more', { n: view.moreIngredients })}`}
            </p>
            {/* role="list": Safari VoiceOver bỏ ngữ nghĩa danh sách khi `list-style: none`. */}
            <ul role="list" className="tubu-eco-swap-list">
              {view.ingredients.map((i) => (
                <li key={i.name} className="tubu-eco-swap-item">
                  <span className="tubu-eco-swap-name">{i.name}</span>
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
