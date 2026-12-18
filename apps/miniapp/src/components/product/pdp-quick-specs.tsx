import type { PdpQuickSpecsView } from '@tubutree/app-core/commerce/pdp-quick-specs';
import '../../css/declutter.css';

/**
 * Khối "Thông số nhanh" (`pdpQuickSpecsView` của app-core) cho Thực phẩm Chợ Deli và Hoa La Vie Est Belle: lưới hai cột, nhãn nhỏ trên, giá trị dưới;
 * giá trị dài chiếm cả hàng. Mở sẵn, không nút: khối chỉ để đọc lướt. Web vẽ cùng tên, cùng props (`apps/web/src/components/mini/pdp-quick-specs.tsx`).
 */
export interface PdpQuickSpecsProps {
  view: PdpQuickSpecsView | null;
}

export function PdpQuickSpecs({ view }: PdpQuickSpecsProps) {
  if (!view) return null;
  return (
    <section
      data-pdp-block="specs"
      data-testid="pdp-quick-specs"
      data-kind={view.kind}
      aria-label={view.title}
      className="tubu-specs"
    >
      <h2 className="tubu-specs-title">
        {view.title}
      </h2>
      <dl className="tubu-specs-grid">
        {view.rows.map((r) => (
          <div
            key={r.key}
            data-key={r.key}
            data-wide={r.wide ? '' : undefined}
            className="tubu-specs-cell"
          >
            <dt className="tubu-specs-label">{r.label}</dt>
            <dd className="tubu-specs-value">{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
