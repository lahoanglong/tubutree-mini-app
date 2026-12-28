'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchOrdersPage } from '@/lib/shop-client';
import { OrderCard } from '@/components/orders/order-card';
import { ReorderSheet } from '@/components/reorder/reorder-sheet';
import { orderReorderTarget, type ReorderTarget } from '@/components/reorder/reorder-types';
import { ui } from '@/lib/guest-ui';
import { usePressLock } from '@/lib/use-press-lock';

const RECENT = 2;

/** Hai đơn mới nhất dưới hàng trạng thái ở Tổng quan, cùng thẻ với trang Đơn hàng; tìm, lọc và xem hết nằm ở trang đó. */
export function RecentOrders() {
  // ['orders', …]: chi tiết đơn làm mới theo tiền tố ['orders'].
  const q = useQuery({ queryKey: ['orders', 'recent'], queryFn: () => fetchOrdersPage(1, {}) });
  const retry = usePressLock(() => q.refetch());
  const [reorderTarget, setReorderTarget] = useState<ReorderTarget | null>(null);
  // Ít khi bấm Mua lại: dựng tấm chọn từ lần bấm đầu rồi giữ nguyên cho các lần sau.
  const [sheetUsed, setSheetUsed] = useState(false);
  const orders = q.data?.data.slice(0, RECENT) ?? [];

  return (
    <>
      {q.isError && !q.data ? (
        <div role="alert" className="mt-2 flex items-center justify-between gap-2">
          <span className={ui.error}>Không tải được đơn gần đây.</span>
          <button type="button" onClick={retry.press} aria-busy={retry.busy || undefined} aria-disabled={retry.busy || undefined} className={`${ui.btnText} min-h-11 text-[color:var(--color-action-secondary-fg)]`}>
            Thử lại
          </button>
        </div>
      ) : orders.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-2.5">
          {orders.map((o) => (
            <OrderCard
              key={o.code}
              order={o}
              onReorder={() => {
                setSheetUsed(true);
                setReorderTarget(orderReorderTarget(o));
              }}
            />
          ))}
        </ul>
      ) : null}
      {sheetUsed && <ReorderSheet target={reorderTarget} navigateToCart onClose={() => setReorderTarget(null)} />}
    </>
  );
}
