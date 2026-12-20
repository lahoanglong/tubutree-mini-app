import { Leaf } from 'lucide-react';
import type { EcoSwapView } from '@tubutree/app-core/commerce/eco-swap';
import '../../css/declutter.css';

export interface EcoSwapCardProps {
  /** Dòng của phân loại đang chọn (`pickEcoSwap`) trong `ProductDetail.ecoSwap` API tính sẵn: mọi chữ đã điền. */
  view: EcoSwapView;
}

/**
 * Thẻ "Đổi xanh" ở trang sản phẩm Sống xanh / Refill: lượng nhựa bớt được, số chai tương đương, mốc so sánh kèm nguồn, rồi tối đa hai thành phần chính.
 * Thẻ chỉ đọc, không có nút: mua vẫn ở thanh dưới, danh sách thành phần đủ ở dòng gập Thành phần. Nguồn ghi bằng chữ tên miền vì webview Zalo
 * không mở link ngoài. Dải, chữ, chip và danh sách mượn lớp `.tubu-highlights*` của Điểm nổi bật ngay trên: Zalo cân tổng dung lượng thô của gói
 * Mini, thẻ chỉ thêm khung viền `.tubu-eco-swap`.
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
          {view.lead} · {view.sourceLabel}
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
