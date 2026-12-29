'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import type { RepurchaseCallRow } from '@tubutree/shared-types';
import { BTN_PRIMARY, BTN_SECONDARY, ListSkeleton, LoadError, Notice } from '@/components/admin/ui';
import { getRepurchaseCalls, revealRepurchasePhone } from '@/lib/admin-client';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { variationLabel } from '@/lib/variation-label';

function Phone({ row }: { row: RepurchaseCallRow }) {
  // Xem số không đổi dữ liệu quản trị nào: bỏ lần làm mới chung, vì nó tải lại cả quyền của nhân viên và lỗi mạng lúc đó sẽ che mất số vừa mở.
  const reveal = useMutation({ mutationFn: () => revealRepurchasePhone(row.orderId), meta: { skipAdminInvalidate: true } });
  if (reveal.data)
    return (
      <a href={`tel:${reveal.data.phone}`} className={`${BTN_PRIMARY} inline-flex items-center tabular-nums`}>
        Gọi {reveal.data.phone}
      </a>
    );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm tabular-nums text-stone-700">{row.phoneMasked}</span>
        <button
          type="button"
          onClick={() => {
            if (!reveal.isPending) reveal.mutate();
          }}
          aria-disabled={reveal.isPending || undefined}
          aria-label={`Xem số của ${row.customerName}, đơn ${row.orderCode}`}
          className={`${BTN_SECONDARY} aria-disabled:opacity-60`}
        >
          Xem số
        </button>
      </div>
      {reveal.isError && (
        <Notice tone="danger" role="alert">
          {reveal.error.message}
        </Notice>
      )}
    </div>
  );
}

function Row({ row }: { row: RepurchaseCallRow }) {
  return (
    <li className="space-y-2 rounded-card border border-stone-200 bg-stone-0 p-3">
      <div>
        <h2 className="break-words text-sm font-semibold text-stone-900">{row.customerName}</h2>
        <p className="text-xs text-stone-600">
          Đơn {row.orderCode}, giao {formatDate(row.deliveredAt)}
          {row.guest && '. Khách không đăng nhập'}
        </p>
      </div>
      <ul className="space-y-0.5 text-sm text-stone-800">
        {row.items.map((i, n) => (
          <li key={n} className="break-words">
            {i.quantity} × {i.name}
            {variationLabel(i.variationName, 1, i.name) && ` (${variationLabel(i.variationName, 1, i.name)})`}
          </li>
        ))}
      </ul>
      <p className="text-xs text-stone-600">Dự kiến dùng hết {formatDate(row.runsOutAt)}</p>
      {row.lastView && (
        <p className="text-xs text-stone-600">
          {row.lastView.by} xem số lúc {formatDateTime(row.lastView.at)}
        </p>
      )}
      <Phone row={row} />
    </li>
  );
}

export function RepurchaseCallList() {
  // Tự tải lại khi quay về từ màn gọi điện sẽ đổi thứ tự danh sách ngay lúc đang gọi dở.
  const q = useQuery({ queryKey: ['admin', 'repurchase-calls'], queryFn: getRepurchaseCalls, refetchOnWindowFocus: false });
  if (q.isError) return <LoadError message="Chưa tải được danh sách khách." onRetry={() => q.refetch()} retrying={q.isFetching} />;
  if (!q.data) return <ListSkeleton label="Đang tải danh sách khách" rows={4} className="h-32" />;
  const { rows, total } = q.data;
  if (rows.length === 0) return <Notice>Chưa có khách nào tới lúc mua lại.</Notice>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-stone-700">{total > rows.length ? `Đang hiện ${rows.length} trong ${total} khách` : `${total} khách`}</p>
        <button
          type="button"
          onClick={() => {
            if (!q.isFetching) void q.refetch();
          }}
          aria-disabled={q.isFetching || undefined}
          className={`${BTN_SECONDARY} aria-disabled:opacity-60`}
        >
          Tải lại
        </button>
      </div>
      <ul className="grid gap-3 md:grid-cols-2">
        {rows.map((r) => (
          <Row key={r.orderId} row={r} />
        ))}
      </ul>
    </div>
  );
}
