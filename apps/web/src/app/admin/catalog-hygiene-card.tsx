'use client';

import { useState } from 'react';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import {
  CATALOG_HYGIENE_KIND_LABELS,
  CATALOG_HYGIENE_KINDS,
  CATALOG_HYGIENE_ZONE_LABELS,
  CATALOG_HYGIENE_ZONES,
  type CatalogHygieneKind,
  type CatalogHygieneResponse,
  type CatalogHygieneZone,
} from '@tubutree/shared-types';
import { BTN_SECONDARY, ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';
import { loadErrorText } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import type { Tone } from '@/lib/recycling';
import { LoadMoreButton } from './_tabs/shared';
import { Count, FilterChip } from './catalog-filter-chip';
import { getCatalogHygiene, postCatalogHygieneScan } from './catalog-quality-api';

export const HYGIENE_KIND_TONE: Record<CatalogHygieneKind, Tone> = {
  zero_price: 'danger',
  no_variation: 'danger',
  broken_image: 'warning',
  short_description: 'neutral',
};

/** Đang có lượt quét chạy thì hỏi lại mỗi 5 giây tới khi xong. */
export const HYGIENE_POLL_MS = 5_000;

function scanLine(d: CatalogHygieneResponse): string {
  if (d.running) return 'Đang quét toàn bộ sản phẩm, mất vài phút. Có thể rời trang.';
  const s = d.lastScan;
  if (!s) return 'Chưa quét lần nào. Bấm Quét ngay để quét mọi sản phẩm đang bán.';
  const when = formatDateTime(s.finishedAt ?? s.startedAt);
  if (s.status === 'failed') return `Lượt quét lúc ${when} bị lỗi giữa chừng. Danh sách dưới đây là của lượt trước.`;
  const skipped = s.imagesSkipped > 0 ? ` ${s.imagesSkipped} link ảnh chưa tải thử vì quá trần một lượt.` : '';
  return `Quét lúc ${when}: ${s.productsScanned.toLocaleString('vi-VN')} sản phẩm, ${s.issuesFound.toLocaleString('vi-VN')} lỗi.${skipped}`;
}

/**
 * Kết quả quét dữ liệu toàn bộ sản phẩm (Tubu Tree, Thực phẩm, Hoa, đối tác): ảnh vỡ, giá 0đ, thiếu phân loại, mô tả ngắn.
 * Máy chủ quét mỗi đêm (cờ `catalog.hygiene_scan_enabled`) hoặc khi bấm Quét ngay; thẻ chỉ đọc kết quả đã lưu nên mở ra là có ngay.
 */
export function CatalogHygieneCard() {
  const [zone, setZone] = useState<CatalogHygieneZone | null>(null);
  const [kind, setKind] = useState<CatalogHygieneKind | null>(null);
  const [busyNotice, setBusyNotice] = useState(false);

  const q = useInfiniteQuery({
    queryKey: ['admin-catalog-hygiene', zone, kind],
    queryFn: ({ pageParam }) => getCatalogHygiene({ zone: zone ?? undefined, kind: kind ?? undefined, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: (query) => (query.state.data?.pages[0]?.running ? HYGIENE_POLL_MS : false),
  });
  const scan = useMutation({
    mutationFn: postCatalogHygieneScan,
    onSuccess: (r) => {
      setBusyNotice(!r.started);
      void q.refetch();
    },
  });

  const first = q.data?.pages[0];
  const issues = q.data?.pages.flatMap((p) => p.issues) ?? [];
  const running = !!first?.running;
  const zones = CATALOG_HYGIENE_ZONES.filter((z) => z !== 'partner' || (first?.counts.byZone.partner ?? 0) > 0 || zone === 'partner');

  return (
    <section aria-labelledby="catalog-hygiene-title" className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="catalog-hygiene-title" className="m-0 font-display text-lg font-semibold text-stone-900">
          Quét dữ liệu toàn bộ sản phẩm
        </h2>
        <button
          type="button"
          className={`${BTN_SECONDARY} aria-disabled:opacity-50`}
          aria-disabled={running || scan.isPending || undefined}
          aria-busy={scan.isPending || undefined}
          onClick={() => {
            if (!running && !scan.isPending) scan.mutate();
          }}
        >
          {running ? 'Đang quét' : 'Quét ngay'}
        </button>
      </div>
      <div className="mt-2 space-y-3" aria-busy={q.isFetching || undefined}>
        {scan.isError && (
          <Notice tone="danger" role="alert">
            {`Không mở được lượt quét. ${loadErrorText(scan.error)}`}
          </Notice>
        )}
        {busyNotice && !running && (
          <Notice tone="info" role="status">
            Đang có lượt quét khác chạy. Kết quả sẽ hiện khi lượt đó xong.
          </Notice>
        )}
        {q.isLoading ? (
          <ListSkeleton label="Đang tải kết quả quét" rows={3} className="h-12" />
        ) : q.isError || !first ? (
          <LoadError onRetry={() => q.refetch()} retrying={q.isFetching}>
            {`Không tải được kết quả quét. ${loadErrorText(q.error)}`}
          </LoadError>
        ) : (
          <>
            <p role="status" className="text-sm text-stone-700">
              {scanLine(first)}
            </p>
            {first.counts.total > 0 && (
              <>
                <div role="group" aria-label="Lọc theo khu" className="flex flex-wrap gap-2">
                  <FilterChip active={zone === null} onPress={() => setZone(null)}>
                    Mọi khu <Count n={first.counts.total} />
                  </FilterChip>
                  {zones.map((z) => (
                    <FilterChip key={z} active={zone === z} onPress={() => setZone(z)}>
                      {CATALOG_HYGIENE_ZONE_LABELS[z]} <Count n={first.counts.byZone[z]} />
                    </FilterChip>
                  ))}
                </div>
                <div role="group" aria-label="Lọc theo loại lỗi" className="flex flex-wrap gap-2">
                  <FilterChip active={kind === null} onPress={() => setKind(null)}>
                    Mọi lỗi
                  </FilterChip>
                  {CATALOG_HYGIENE_KINDS.map((k) => (
                    <FilterChip key={k} active={kind === k} onPress={() => setKind(k)}>
                      {CATALOG_HYGIENE_KIND_LABELS[k]} <Count n={first.counts.byKind[k]} />
                    </FilterChip>
                  ))}
                </div>
              </>
            )}
            {issues.length === 0 ? (
              first.lastScan && <p className="text-sm text-stone-500">{first.counts.total === 0 ? 'Không có lỗi nào.' : 'Không có lỗi nào thuộc bộ lọc này.'}</p>
            ) : (
              <ul aria-label="Sản phẩm có lỗi dữ liệu" className="divide-y divide-stone-200 rounded-control border border-stone-200">
                {issues.map((i) => (
                  <li key={i.id} className="px-3 py-2 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <a
                        href={`/san-pham/${encodeURIComponent(i.productSlug)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-w-0 break-words font-medium text-stone-900 underline-offset-2 hover:underline"
                      >
                        {i.productName}
                      </a>
                      <ToneBadge tone={HYGIENE_KIND_TONE[i.kind]}>{CATALOG_HYGIENE_KIND_LABELS[i.kind]}</ToneBadge>
                    </div>
                    <p className="mt-0.5 break-words text-xs text-stone-600">
                      {zone === null && `${CATALOG_HYGIENE_ZONE_LABELS[i.zone]} · `}
                      {i.detail}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <LoadMoreButton hasMore={!!q.hasNextPage} loading={q.isFetchingNextPage} error={q.isFetchNextPageError} onClick={() => q.fetchNextPage()} />
          </>
        )}
      </div>
    </section>
  );
}
