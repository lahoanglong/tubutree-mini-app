import { Leaf } from 'lucide-react';
import { ecoSwapCopy, type EcoSwapView } from '@tubutree/app-core/commerce/eco-swap';
import '../../css/declutter.css';

export interface EcoSwapCardProps {
  /** Thẻ do `ecoSwapShown` (app-core) dựng từ sự thật Giảm nhựa đã duyệt và thành phần admin nhập. */
  view: EcoSwapView;
}

/**
 * Thẻ "Đổi xanh" ở trang sản phẩm Sống xanh / Refill: lượng nhựa bớt được, số chai tương đương, mốc so sánh kèm nguồn, rồi tối đa hai thành phần chính.
 * Thẻ chỉ đọc, không có nút: mua vẫn ở thanh dưới, danh sách thành phần đủ ở dòng gập Thành phần. Nguồn ghi bằng chữ tên miền vì webview Zalo
 * không mở link ngoài.
 */
export function EcoSwapCard({ view }: EcoSwapCardProps) {
  const meta = [view.baseline, ecoSwapCopy('estimate'), ecoSwapCopy('sourceOf', { host: view.sourceHost })].filter(Boolean).join(' · ');
  return (
    <section data-pdp-block="eco-swap" data-testid="eco-swap" aria-label={ecoSwapCopy('label')} className="tubu-eco-swap">
      <div className="tubu-eco-swap-card">
        <div className="tubu-eco-swap-head">
          <Leaf size={16} aria-hidden="true" className="tubu-eco-swap-icon" />
          <p className="tubu-eco-swap-saved">{view.saved}</p>
          {view.bottles && <span className="tubu-eco-swap-bottles">{view.bottles}</span>}
        </div>
        <p className="tubu-eco-swap-meta">{meta}</p>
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
