'use client';

import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { listDealerPriceHistory, nextPageParam, type DealerPriceChange } from '@/lib/admin-client';
import { formatDateTime } from '@/lib/format-date';
import { formatVnd } from '@/lib/shop-client';
import { joinVariationLine, variationLabel } from '@/lib/variation-label';
import { useDebounced } from './search-picker';
import { BTN_SECONDARY, FIELD_XS, LoadError } from './ui';

/** Sổ đổi giá đại lý theo bậc (mới nhất trước): giá cũ → mới, ai đổi, lúc nào. Ghi ở mỗi lần nhập bảng giá đại lý. */
export function DealerPriceHistoryTab() {
  const [typed, setTyped] = useState('');
  const sku = useDebounced(typed.trim(), 300);
  const q = useInfiniteQuery({
    queryKey: ['admin-dealer-price-history', sku],
    queryFn: ({ pageParam }) => listDealerPriceHistory(sku || undefined, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const rows = q.data?.pages.flatMap((p) => p.data) ?? [];
  const total = q.data?.pages[0]?.meta.total;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <input
          type="search"
          aria-label="Tìm theo SKU"
          placeholder="Tìm theo SKU"
          maxLength={64}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className={`${FIELD_XS} flex-1 sm:max-w-72`}
        />
        {total !== undefined && total > 0 && <span className="shrink-0 text-xs text-stone-500">{total} lần đổi giá</span>}
      </div>
      {q.isLoading && <p className="text-sm text-stone-500">Đang tải…</p>}
      {q.isError && <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được lịch sử giá.</LoadError>}
      {q.isSuccess && rows.length === 0 && (
        <p className="text-sm text-stone-500">{sku ? `Không có lần đổi giá nào cho SKU "${sku}".` : 'Chưa có lần đổi giá đại lý nào.'}</p>
      )}
      <ul className="space-y-2">
        {rows.map((h) => <PriceRow key={h.id} item={h} />)}
      </ul>
      {q.hasNextPage && (
        <div className="text-center">
          <button type="button" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage} className={BTN_SECONDARY}>
            {q.isFetchingNextPage ? 'Đang tải…' : 'Tải thêm'}
          </button>
        </div>
      )}
    </div>
  );
}

function PriceRow({ item: h }: { item: DealerPriceChange }) {
  const name = h.productName ? joinVariationLine(h.productName, variationLabel(h.variationName, 1, h.productName)) : (variationLabel(h.variationName) ?? '');
  const up = h.oldPrice !== null && h.newPrice > h.oldPrice;
  return (
    <li data-price-history className="rounded-card border border-stone-200 bg-stone-0 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 break-words font-medium text-stone-900">{name || h.sku}</span>
        <span className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
          {h.oldPrice === null ? (
            <span className="text-xs text-stone-500">Chưa có giá riêng</span>
          ) : (
            <span className="text-stone-500 line-through decoration-stone-400">{formatVnd(h.oldPrice)}</span>
          )}
          <span aria-hidden="true" className="text-stone-400">→</span>
          <span className={`font-semibold ${up ? 'text-warning-fg' : 'text-forest-700'}`}>{formatVnd(h.newPrice)}</span>
        </span>
      </div>
      <div className="mt-0.5 break-words text-xs text-stone-500">
        {name && <span className="break-all font-mono">{h.sku} · </span>}
        Bậc {h.tierName ?? h.tierId} · {h.changedByName ?? 'Không rõ tên người đổi'} · <span className="whitespace-nowrap">{formatDateTime(h.createdAt)}</span>
      </div>
    </li>
  );
}
