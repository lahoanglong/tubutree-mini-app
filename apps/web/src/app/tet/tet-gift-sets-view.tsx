'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { GIFT_AI_RECIPIENTS, giftAiCopy, type GiftAiRecipient } from '@tubutree/app-core/commerce/gift-ai-combo';
import { tetGiftGroups, tetGiftSetsQuery, type TetGiftSets } from '@tubutree/app-core/commerce/tet-gift-sets';
import { vnd } from '@tubutree/app-core/commerce/money';
import { serverNow } from '@tubutree/app-core/server-clock';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyState } from '@/components/empty-state';
import { Chip, ComboCard, Skeleton } from '@/components/mini';
import { ErrorState } from '@/components/ui/error-state';
import { coreHttp } from '@/lib/core-http';
import { loadErrorText } from '@/lib/error-text';
import { TET_GIFT_COPY } from '@/lib/tet-landing-copy';
import { comboBundleLines, useBundleAdd } from '@/lib/use-bundle-add';
import { useHydrated } from '@/lib/use-hydrated';

// `items-start`: `ComboCard` cao 100% ô, nếu ô bị kéo giãn theo hàng thì thẻ đè lên dòng "Xem từng món" ngay dưới nó.
const GRID = 'mt-3 grid grid-cols-1 items-start gap-3 md:grid-cols-2 md:gap-4 lg:grid-cols-3';
const titleOf = (r: GiftAiRecipient) => TET_GIFT_COPY.setTitle[r];

/** Bộ quà Tết theo mức tiền, lọc theo người nhận. HTML máy chủ vẽ đủ mọi bộ; tồn kho đổi giữa chừng thì lệnh thêm bị từ chối sẽ tải lại danh sách. */
export function TetGiftSetsView({ initial, initialFetchedAt }: { initial?: TetGiftSets; initialFetchedAt: number }) {
  const query = tetGiftSetsQuery(coreHttp);
  const q = useQuery({ ...query, ...(initial ? { initialData: initial, initialDataUpdatedAt: initialFetchedAt } : {}) });
  const { add, busyId, result } = useBundleAdd([query.queryKey]);
  const [recipient, setRecipient] = useState<GiftAiRecipient | null>(null);
  const hydrated = useHydrated();
  const sets = q.data?.enabled ? q.data.sets : [];
  const recipients = GIFT_AI_RECIPIENTS.filter((r) => sets.some((s) => s.recipient === r));
  // Người đang chọn có thể hết bộ sau khi tải lại: quay về mọi người thay vì để trang trống.
  const active = recipient && recipients.includes(recipient) ? recipient : null;
  const groups = tetGiftGroups(q.data, active, hydrated ? serverNow() : initialFetchedAt, titleOf);
  // Món vừa hết thì danh sách tải lại và thẻ vừa bấm có thể biến mất cùng câu báo của nó: khi đó câu báo hiện ở đầu khối. Thẻ chỉ bị lọc đi thì không tính.
  const orphan = result && !sets.some((s) => s.id === result.id) ? result : null;

  if (q.isLoading) {
    return (
      <div className={GRID} aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} height={176} radius="var(--radius-card)" />
        ))}
      </div>
    );
  }
  if (q.isError && !q.data) return <ErrorState message={loadErrorText(q.error)} onRetry={() => void q.refetch()} />;

  return (
    <div data-testid="tet-gift-sets">
      {recipients.length > 1 && (
        <div role="group" aria-label={TET_GIFT_COPY.recipientLabel} className="flex flex-wrap gap-2 py-1">
          <Chip variant="choice" selected={active === null} onPress={() => setRecipient(null)}>
            {TET_GIFT_COPY.all}
          </Chip>
          {recipients.map((r) => (
            <Chip key={r} variant="choice" selected={active === r} onPress={() => setRecipient(r)}>
              {giftAiCopy(`recipient.${r}`)}
            </Chip>
          ))}
        </div>
      )}
      <div role="status" className={orphan ? 'mt-3 text-sm' : 'sr-only'}>
        {orphan && <p className={orphan.ok ? 'text-success-fg' : 'text-danger-fg'}>{orphan.text}</p>}
      </div>
      {groups.length === 0 && q.data?.enabled !== false && <EmptyState title={TET_GIFT_COPY.empty} actionHref="/san-pham" actionLabel={fillCopy('flash.emptyCta')} />}
      {groups.map((g) => (
        <section key={g.budget} aria-labelledby={`tet-gift-${g.budget}`} className="mt-5 tabular-nums">
          <h2 id={`tet-gift-${g.budget}`} className="text-lg font-semibold text-forest-800">
            {giftAiCopy(`budget.${g.budget}`)}
          </h2>
          <div className={GRID}>
            {g.sets.map((s) => {
              const mine = result?.id === s.id ? result : null;
              return (
                <div key={s.id} data-testid="tet-gift-set">
                  <ComboCard
                    title={s.title}
                    items={s.items}
                    pct={0}
                    total={s.total}
                    comboTotal={s.total}
                    busy={busyId === s.id}
                    onAddAll={() => add({ id: s.id, lines: comboBundleLines(s), errorKey: 'shop.comboError', successText: TET_GIFT_COPY.added })}
                  />
                  <div role="status" className={mine ? 'flex items-center gap-3 pt-1 text-sm' : undefined}>
                    {mine && <p className={mine.ok ? 'text-success-fg' : 'text-danger-fg'}>{mine.text}</p>}
                    {mine?.ok && (
                      <Link href="/gio-hang" className="inline-flex min-h-11 items-center font-semibold text-forest-800 underline">
                        {TET_GIFT_COPY.viewCart}
                      </Link>
                    )}
                  </div>
                  <details className="text-sm">
                    <summary className="flex min-h-11 cursor-pointer items-center text-forest-800 underline">{TET_GIFT_COPY.details}</summary>
                    <ul>
                      {s.items.map((it, i) => (
                        <li key={it.id}>
                          <Link href={`/san-pham/${encodeURIComponent(it.slug)}`} className="flex min-h-11 items-center justify-between gap-3 text-stone-700">
                            <span className="min-w-0">{it.name}</span>
                            <span className="shrink-0">{vnd(it.price * s.lines[i]!.quantity)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
