'use client';

import { Fragment } from 'react';
import { useQuery } from '@tanstack/react-query';
import { wasteRulesLines } from '@tubutree/app-core/waste-rules-lines';
import { wasteRulesQuery } from '@tubutree/app-core/queries/waste';
import { friendlyError as errText, isAuthError } from '@/lib/friendly-error';
import { coreHttp } from '@/lib/core-http';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { WastePointAddresses } from './waste-point-addresses';

/**
 * Thể lệ do admin soạn (100% công khai khớp `route-map.json` `private: false`).
 * `initialText` là bản server đã đọc lúc dựng trang (ISR): có thì hiện ngay, không gọi API; `undefined`
 * là server không đọc được, trình duyệt tự tải để trang không bị kẹt ở bản rỗng vì lỗi tạm.
 */
export function RecycleRulesView({ initialText }: { initialText?: string | null }) {
  const q = useQuery({
    ...wasteRulesQuery(coreHttp),
    ...(initialText !== undefined ? { initialData: { text: initialText } } : {}),
    staleTime: 5 * 60_000,
  });

  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-6 pb-12">
      <PageHeader title="Thể lệ Đổi rác lấy quà" backHref="/doi-rac" backLabel="Đổi rác lấy quà" />
      {q.isPending ? (
        <div className="space-y-2">
          <Skeleton height={16} />
          <Skeleton height={16} />
          <Skeleton height={16} width="70%" />
        </div>
      ) : q.isError ? (
        <ErrorState message={errText(q.error)} onRetry={isAuthError(q.error) ? undefined : () => q.refetch()} />
      ) : (
        <div className="whitespace-pre-line text-base text-stone-900 max-md:text-[length:var(--type-body-md-size)] max-md:leading-[var(--type-body-md-lh)]">
          {wasteRulesLines(q.data.text ?? 'Thể lệ đang được cập nhật').map((line, i) => (
            <Fragment key={i}>
              {i > 0 && '\n'}
              {line.heading ? <strong className="font-semibold">{line.text}</strong> : line.text}
            </Fragment>
          ))}
        </div>
      )}
      {q.isSuccess && <WastePointAddresses />}
    </main>
  );
}
