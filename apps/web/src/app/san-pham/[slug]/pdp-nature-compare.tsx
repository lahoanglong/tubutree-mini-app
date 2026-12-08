import { NATURE_COMPARE_COPY } from '@tubutree/app-core/commerce/pdp-nature-compare';
import { pdpBand, pdpSectionTitle } from './pdp-ui';

/**
 * Bảng "Enzyme tự nhiên so với hoá chất tổng hợp" (cờ `catalog.pdp_nature_compare_enabled`, mặc định tắt, chữ chờ duyệt). Khối server tĩnh: không JS thêm,
 * không gọi API, nằm trong HTML dựng sẵn. Trang quyết định có dựng hay không bằng `natureCompareShown`.
 */
export function PdpNatureCompare() {
  const c = NATURE_COMPARE_COPY;
  return (
    <section data-pdp-block="nature-compare" aria-labelledby="pdp-nature-compare-title" className={pdpBand}>
      <h2 id="pdp-nature-compare-title" className={pdpSectionTitle}>
        {c.title}
      </h2>
      <table className="mt-3 w-full table-fixed border-collapse text-sm text-[var(--color-text-primary)]">
        <thead>
          <tr className="border-b border-[var(--color-border-subtle)]">
            <td className="w-1/5 px-1.5 py-2" />
            <th scope="col" className="px-1.5 py-2 text-left text-xs font-semibold text-[var(--color-text-brand)] [overflow-wrap:anywhere]">
              {c.thisCol}
            </th>
            <th scope="col" className="px-1.5 py-2 text-left text-xs font-semibold text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
              {c.otherCol}
            </th>
          </tr>
        </thead>
        <tbody>
          {c.rows.map((r) => (
            <tr key={r.key} className="border-b border-[var(--color-border-subtle)] last:border-0">
              <th scope="row" className="px-1.5 py-2 text-left align-top text-xs font-semibold text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
                {r.label}
              </th>
              <td className="px-1.5 py-2 align-top [overflow-wrap:anywhere]">{r.nature}</td>
              <td className="px-1.5 py-2 align-top text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">{r.synthetic}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-[var(--color-text-secondary)]">{c.footnote}</p>
    </section>
  );
}
