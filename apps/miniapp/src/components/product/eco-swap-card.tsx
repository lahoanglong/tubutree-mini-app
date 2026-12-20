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
 * không mở link ngoài. Zalo cân tổng dung lượng thô của gói Mini nên thẻ ít nút nhất có thể: mượn lớp `.tubu-highlights*` của Điểm nổi bật ngay trên
 * (cả cột dọc `.tubu-highlights-list`), chỉ thêm khung viền `.tubu-eco-swap`.
 */
export function EcoSwapCard({ view }: EcoSwapCardProps) {
  return (
    <section data-pdp-block="eco-swap" aria-label={view.label} className="tubu-highlights">
      <div className="tubu-highlights-list tubu-eco-swap">
        <div className="tubu-highlights-certs">
          <Leaf size={16} aria-hidden="true" className="tubu-highlights-icon" />
          <strong className="tubu-highlights-text">{view.saved}</strong>
          {view.bottles && <span className="tubu-highlights-cert">{view.bottles}</span>}
        </div>
        <p className="tubu-highlights-source">
          {view.lead} · {view.sourceLabel}
        </p>
        {view.ingredientsLabel && <p className="tubu-highlights-source">{view.ingredientsLabel}</p>}
        {view.ingredients.map((i) => (
          <p key={i.name} className="tubu-highlights-text">
            <strong>{i.name}</strong>
            {i.note && ` · ${i.note}`}
          </p>
        ))}
      </div>
    </section>
  );
}
