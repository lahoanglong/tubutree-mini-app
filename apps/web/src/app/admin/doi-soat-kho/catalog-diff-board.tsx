'use client';

import { useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { BTN_SECONDARY, ListSkeleton, LoadError, Notice, ToneBadge, chipClass } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import { formatVnd } from '@/lib/shop-client';
import { variationLabel } from '@/lib/variation-label';
import type { Tone } from '@/lib/recycling';
import { CATALOG_DIFF_FLAGS, downloadCatalogDiffCsv, getCatalogDiff, type CatalogDiffFlag, type CatalogDiffRow } from './catalog-diff-api';

const FLAG_META: Record<CatalogDiffFlag, { label: string; tone: Tone; hint: string }> = {
  REMOVED_ON_PANCAKE: { label: 'Pancake đã xoá, web còn bán', tone: 'danger', hint: 'Khách vẫn mua được món mà Pancake đã xoá.' },
  MISSING_ON_PANCAKE: { label: 'Web còn bán, không thấy trên Pancake', tone: 'danger', hint: 'Mã Pancake của biến thể không còn trong danh mục.' },
  PRICE_DIFF: { label: 'Lệch giá', tone: 'warning', hint: 'Giá lẻ hoặc giá khuyến mãi khác nhau giữa web và Pancake.' },
  OFF_ON_WEB: { label: 'Pancake còn bán, web đang tắt', tone: 'warning', hint: 'Món còn bán ở Pancake nhưng khách không thấy trên web.' },
  MISSING_ON_WEB: { label: 'Có trên Pancake, chưa có trên web', tone: 'info', hint: 'Món Pancake chưa lên web.' },
  STOCK_DIFF: { label: 'Lệch tồn', tone: 'warning', hint: 'Tồn web khác (Pancake − đang giữ chỗ) quá ngưỡng.' },
  HIDDEN_ON_PANCAKE: { label: 'Ẩn trên StoreCake', tone: 'neutral', hint: 'Chỉ để biết: web không dùng cờ ẩn của Pancake.' },
};

const price = (n: number | null) => (n === null ? '—' : formatVnd(n));

function PriceLine({ r }: { r: CatalogDiffRow }) {
  const diff = r.flags.includes('PRICE_DIFF');
  return (
    <dl className="mt-1 flex flex-wrap gap-x-3 text-xs text-stone-700">
      <div className="flex gap-1">
        <dt>Giá web</dt>
        <dd className={`font-semibold ${diff ? 'text-warning-fg' : ''}`}>
          {price(r.webRetail)}
          {r.webSale !== null ? ` (KM ${price(r.webSale)})` : ''}
        </dd>
      </div>
      <div className="flex gap-1">
        <dt>Giá Pancake</dt>
        <dd className={`font-semibold ${diff ? 'text-warning-fg' : ''}`}>
          {price(r.pancakeRetail)}
          {r.pancakeSale !== null ? ` (KM ${price(r.pancakeSale)})` : ''}
        </dd>
      </div>
      <div className="flex gap-1">
        <dt>Tồn web</dt>
        <dd className="font-semibold">{r.webStock ?? '—'}</dd>
      </div>
      <div className="flex gap-1">
        <dt>Tồn Pancake</dt>
        <dd className="font-semibold">{r.pancakeStock ?? '—'}</dd>
      </div>
    </dl>
  );
}

/**
 * Đối soát Pancake ↔ web (chỉ ADMIN, chỉ đọc): giá, bán/ẩn, có/không có, tồn. API đọc danh mục Pancake trực tiếp lúc mở bảng (giữ 5 phút), không ghi gì.
 * Sửa ở Pancake rồi chạy "Đồng bộ danh mục Pancake"; giá sửa tay ở web sẽ bị lượt đồng bộ ghi đè.
 */
export function CatalogDiffBoard() {
  const [flag, setFlag] = useState<CatalogDiffFlag | null>(null);
  // "Đọc lại" đặt cờ rồi tải lại: lượt đó hỏi Pancake thật (API vẫn chặn quá một lần mỗi 30 giây), các lượt khác (đổi chip) đọc bộ nhớ đệm của API.
  const fresh = useRef(false);
  const q = useQuery({
    queryKey: ['admin-pancake-catalog-diff', flag],
    queryFn: () => {
      const f = fresh.current;
      fresh.current = false;
      return getCatalogDiff(flag, f);
    }, placeholderData: keepPreviousData, staleTime: 60_000, retry: false });
  const csv = useMutation({ mutationFn: () => downloadCatalogDiffCsv(flag) });
  const report = q.data;
  const hidden = report ? (flag ? report.counts[flag] : report.counts.withIssues) - report.rows.length : 0;
  return (
    <section className="space-y-3" aria-label="Đối soát Pancake và web">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => csv.mutate()} disabled={csv.isPending || !report} className={`${BTN_SECONDARY} inline-flex min-h-[44px] items-center gap-1`}>
          <Download className="h-4 w-4" aria-hidden="true" />
          {csv.isPending ? 'Đang tải…' : 'Tải tệp'}
        </button>
        <button type="button" onClick={() => {
            fresh.current = true;
            void q.refetch();
          }}
          disabled={q.isFetching} className={`${BTN_SECONDARY} min-h-[44px]`}>
          {q.isFetching ? 'Đang đọc Pancake…' : 'Đọc lại'}
        </button>
      </div>
      {csv.isError && <Notice tone="danger" role="alert">{actionErrorText(csv.error)}</Notice>}
      {q.isLoading && <ListSkeleton label="Đang đọc danh mục Pancake" rows={4} className="h-16" />}
      {q.isError && <LoadError message={actionErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />}
      {report && (
        <>
          <p className="text-sm text-stone-700" data-catalog-summary>
            Pancake có {report.pancakeVariations} biến thể, web đã gắn {report.webLinked} biến thể hàng kho Tubu; {report.counts.withIssues} dòng cần xem. Pancake đọc lúc {formatDateTime(report.generatedAt)} (giữ tối đa 5 phút, bấm «Đọc lại» để đọc mới).
          </p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Lọc theo loại lệch">
            <button type="button" aria-pressed={flag === null} onClick={() => setFlag(null)} className={chipClass(flag === null)}>
              Tất cả ({report.counts.withIssues})
            </button>
            {CATALOG_DIFF_FLAGS.filter((f) => report.counts[f] > 0 || flag === f).map((f) => (
              <button key={f} type="button" aria-pressed={flag === f} onClick={() => setFlag(flag === f ? null : f)} className={chipClass(flag === f)}>
                {FLAG_META[f].label} ({report.counts[f]})
              </button>
            ))}
          </div>
          {hidden > 0 && (
            <Notice tone="warning" role="status">
              Còn {hidden} dòng chưa hiện: bảng chỉ có {report.rows.length} dòng nặng nhất. Bấm «Tải tệp» để có đủ.
            </Notice>
          )}
          {report.rows.length === 0 ? (
            <p className="rounded-card border border-stone-200 bg-stone-0 px-3 py-6 text-center text-sm text-stone-600">Không có dòng lệch. Web khớp Pancake.</p>
          ) : (
            <ul className={`divide-y divide-stone-200 rounded-card border border-stone-200 bg-stone-0 ${q.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={q.isPlaceholderData || undefined} data-catalog-rows>
              {report.rows.map((r) => (
                <li key={`${r.pancakeId}-${r.sku}`} className="px-3 py-2" data-sku={r.sku}>
                  <p className="break-words text-sm font-medium text-stone-900">
                    {r.productName}
                    {variationLabel(r.variationName, 1, r.productName) ? <span className="font-normal text-stone-600"> · {variationLabel(r.variationName, 1, r.productName)}</span> : null}
                  </p>
                  <p className="text-xs text-stone-500">
                    SKU {r.sku || '—'}
                    {r.webActive === false && ` · web đang tắt${r.webHold ? ` (${r.webHold})` : ''}`}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {r.flags.map((f) => (
                      <span key={f} title={FLAG_META[f].hint}>
                        <ToneBadge tone={FLAG_META[f].tone}>{FLAG_META[f].label}</ToneBadge>
                      </span>
                    ))}
                  </div>
                  <PriceLine r={r} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
