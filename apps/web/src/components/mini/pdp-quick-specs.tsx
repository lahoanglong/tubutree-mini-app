import type { PdpQuickSpecsView } from '@tubutree/app-core/commerce/pdp-quick-specs';

/**
 * Khối "Thông số nhanh" (`pdpQuickSpecsView` của app-core) cho Thực phẩm Chợ Deli và Hoa La Vie Est Belle: lưới hai cột, nhãn nhỏ trên, giá trị dưới;
 * giá trị dài chiếm cả hàng. Mở sẵn, không nút. Bản web của `apps/miniapp/src/components/product/pdp-quick-specs.tsx`: cùng tên, cùng props, cùng luật
 * `.tubu-specs*` trong `mini.css`. Không hook nên vẽ được ở component máy chủ.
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
