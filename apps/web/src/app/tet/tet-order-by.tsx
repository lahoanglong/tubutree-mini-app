'use client';

import { formatDate } from '@/lib/format-date';
import { TET_COPY } from '@/lib/tet-landing-copy';
import { usePast } from './use-past';

/** Hạn đặt để kịp nhận trước Tết (admin đặt). Qua hạn thì ẩn, không để lời hứa giao kịp nằm lại trên trang dựng sẵn. */
export function TetOrderBy({ orderBy }: { orderBy: string }) {
  if (usePast(orderBy)) return null;
  return (
    <p data-testid="tet-order-by" className="mt-2 text-sm font-semibold tabular-nums text-forest-800">
      {TET_COPY.orderBy(formatDate(orderBy))}
    </p>
  );
}
