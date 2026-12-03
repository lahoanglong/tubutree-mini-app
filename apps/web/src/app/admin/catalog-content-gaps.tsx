'use client';

import { useMemo, useState } from 'react';
import type { CatalogAuditProductDto } from '@tubutree/shared-types';
import {
  CONTENT_GAP_KINDS,
  CONTENT_GAP_LABELS,
  buildContentGapsCsv,
  summarizeContentGaps,
  type ContentGapKind,
} from '@tubutree/app-core/commerce/catalog-content-gaps';
import { BTN_SECONDARY } from '@/components/admin/ui';
import { Count, FilterChip } from './catalog-filter-chip';
import { downloadCsvText } from './catalog-quality-api';

const SHOWN = 40;
const stamp = (d: Date): string => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

/**
 * Nội dung sản phẩm còn thiếu (tubu-w116): đếm theo loại, lọc, danh sách sản phẩm đang bán thiếu nhiều nhất trước, và xuất CSV cho chủ rà. CHỈ ĐỌC từ dữ liệu của lần
 * kiểm catalog vừa chạy; không sửa gì, không điền chữ. "Chưa thấy hướng dẫn dùng" và "Chưa thấy quy cách" là gợi ý theo chữ trong mô tả/tên (DB không có cột riêng).
 */
export function CatalogContentGaps({ products }: { products: readonly CatalogAuditProductDto[] }) {
  const [kind, setKind] = useState<ContentGapKind | 'any'>('any');
  const summary = useMemo(() => summarizeContentGaps(products), [products]);
  const rows = useMemo(() => (kind === 'any' ? summary.rows : summary.rows.filter((r) => r.gaps.includes(kind))), [summary, kind]);

  const exportCsv = () => downloadCsvText(buildContentGapsCsv(rows, window.location.origin), `tubutree-thieu-noi-dung-${stamp(new Date())}.csv`);

  return (
    <section aria-label="Nội dung còn thiếu" className="space-y-3 rounded-card border border-stone-200 bg-stone-0 p-4">
      <div>
        <h3 className="text-base font-semibold text-stone-900">Nội dung còn thiếu</h3>
        <p className="mt-0.5 text-sm text-stone-600">
          {summary.withGap === 0 ? (
            <>Mọi sản phẩm đang bán đã đủ ảnh, mô tả, thành phần, hướng dẫn dùng và quy cách.</>
          ) : (
            <>
              <span className="tabular-nums">{summary.withGap}</span> trên <span className="tabular-nums">{summary.total}</span> sản phẩm đang bán còn thiếu ít nhất một mục. &ldquo;Chưa thấy&rdquo; là gợi ý theo chữ trong mô tả và tên, bạn xem rồi quyết có thật thiếu không.
            </>
          )}
        </p>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Lọc theo mục thiếu">
        <FilterChip active={kind === 'any'} onPress={() => setKind('any')}>
          Mọi mục <Count n={summary.withGap} />
        </FilterChip>
        {CONTENT_GAP_KINDS.map((k) => (
          <FilterChip key={k} active={kind === k} onPress={() => setKind(k)}>
            {CONTENT_GAP_LABELS[k]} <Count n={summary.counts[k]} />
          </FilterChip>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={BTN_SECONDARY} disabled={rows.length === 0} onClick={exportCsv}>
          Xuất CSV cho chủ
        </button>
        <span className="text-sm text-stone-600">{rows.length === 0 ? 'Không có sản phẩm nào để xuất.' : `Sẽ xuất ${rows.length} sản phẩm theo bộ lọc đang chọn.`}</span>
      </div>
      {rows.length > 0 && (
        <div role="list" className="divide-y divide-stone-200" aria-label="Sản phẩm thiếu nội dung">
          {rows.slice(0, SHOWN).map((r) => (
            <div role="listitem" key={r.slug} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
              <span className="min-w-0 text-sm text-stone-900 [overflow-wrap:anywhere]">
                {r.name}
                {r.brand && <span className="text-stone-500"> · {r.brand}</span>}
              </span>
              <span className="text-xs text-stone-600">{r.gaps.map((g) => CONTENT_GAP_LABELS[g]).join(' · ')}</span>
            </div>
          ))}
        </div>
      )}
      {rows.length > SHOWN && <p className="text-xs text-stone-500">Hiện {SHOWN} sản phẩm đầu; CSV có đủ {rows.length}.</p>}
    </section>
  );
}
