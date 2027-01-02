'use client';

import React, { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Clock, PackageCheck, Truck } from 'lucide-react';
import {
  acceptFulfilOrder,
  cancelFulfilOrder,
  deliverFulfilOrder,
  failFulfilOrder,
  listFulfilOrders,
  packFulfilOrder,
  shipFulfilOrder,
  type FulfilOrder,
  type FulfilStatus,
  type SlaState,
} from '@/lib/merchant-client';
import { pageRange } from '@/lib/admin-client';
import { formatVnd } from '@/lib/shop-client';
import { formatDateTime } from '@/lib/format-date';
import { variationParen } from './variation-paren';
import { ORDER_STATUS_LABELS } from '@/lib/export-csv';
import {
  BTN_SMALL,
  BTN_XS_DANGER,
  BTN_XS_PRIMARY,
  BTN_XS_SECONDARY,
  FIELD_XS,
  LoadError,
  Notice,
  ToneBadge,
  TOUCH_H,
  chipClass,
} from '@/components/admin/ui';
import { actionErrorText } from '@/lib/error-text';
import { settleWithin } from '@/lib/settle-within';
import { isStaleWriteRejection, reloadWhenStale } from '@/lib/stale-write-rejection';
import { safeHttpUrl } from '@/lib/order-view';
import { FlowerProofPanel } from './flower-proof-panel';

const FILTERS: { k: FulfilStatus | ''; label: string }[] = [
  { k: 'CONFIRMED', label: 'Chờ xử lý' },
  { k: 'PACKED', label: 'Đã đóng gói' },
  { k: 'SHIPPING', label: 'Đang giao' },
  { k: 'DELIVERED', label: 'Đã giao' },
  { k: 'CANCELLED', label: 'Đã huỷ' },
  { k: '', label: 'Tất cả' },
];

const SLA_LABEL: Record<Exclude<SlaState, null>, string> = {
  CONFIRM_OVERDUE: 'Quá hạn xác nhận',
  SHIP_OVERDUE: 'Quá hạn gửi hàng',
  DELIVER_OVERDUE: 'Quá hạn giao',
};

/** Bước đối tác đang phải làm, để ghi hạn bên cạnh. */
function dueLabel(o: FulfilOrder): string | null {
  if (!o.sla.dueAt) return null;
  if (o.status === 'CONFIRMED' && !o.merchantAcceptedAt) return `Xác nhận trước ${formatDateTime(o.sla.dueAt)}`;
  if (o.status === 'CONFIRMED' || o.status === 'PACKED') return `Gửi hàng trước ${formatDateTime(o.sla.dueAt)}`;
  if (o.status === 'SHIPPING') return `Giao xong trước ${formatDateTime(o.sla.dueAt)}`;
  return null;
}

/** "Đơn cần giao": đơn khách đặt hàng do gian hàng tự giao (D4). Đối tác xác nhận, đóng gói, nhập vận đơn, báo đã giao. */
export function FulfilOrdersTab() {
  const [status, setStatusState] = useState<FulfilStatus | ''>('CONFIRMED');
  const [page, setPage] = useState(1);
  const setStatus = (s: FulfilStatus | '') => {
    setStatusState(s);
    setPage(1);
  };
  const q = useQuery({
    queryKey: ['merchant-fulfil-orders', status, page],
    queryFn: () => listFulfilOrders(status || undefined, page),
    placeholderData: keepPreviousData,
  });
  const orders = q.data?.data ?? [];
  const lastPage = q.data ? pageRange(q.data.meta, q.data.meta.total, orders.length).totalPages : 1;
  useEffect(() => {
    if (q.data && !q.isPlaceholderData && page > lastPage) setPage(lastPage);
  }, [q.data, q.isPlaceholderData, page, lastPage]);
  const sla = q.data?.slaConfig;
  const counts = q.data?.counts ?? {};
  // Đơn bị từ chối vì đã đổi trạng thái sẽ rời khỏi bộ lọc sau khi tải lại: lời giải thích đứng ở đây, ngoài thẻ bị gỡ.
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display font-semibold text-stone-900">Đơn cần giao</h2>
        {sla && (
          <p className="text-xs text-stone-500">
            Hạn: xác nhận trong {sla.confirmHours} giờ, gửi hàng trong {sla.shipHours} giờ, đều kể từ lúc đơn vào danh sách này.
          </p>
        )}
      </div>
      <Notice>
        Đây là đơn của sản phẩm bạn tự giao. Tubu Tree đã thu tiền khách (trừ đơn COD, bạn thu khi giao). Bạn đóng gói, gửi qua
        đơn vị vận chuyển và nhập mã vận đơn để khách theo dõi. Tiền hàng được đối soát ở tab Đối soát sau khi đơn giao xong.
      </Notice>

      <div role="group" aria-label="Lọc đơn theo trạng thái" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => {
          const n = f.k ? counts[f.k] : undefined;
          return (
            <button key={f.k || 'all'} type="button" onClick={() => setStatus(f.k)} aria-pressed={status === f.k} className={chipClass(status === f.k)}>
              {f.label}
              {n ? ` (${n})` : ''}
            </button>
          );
        })}
      </div>

      {notice && (
        <p role="alert" className="text-sm text-danger-fg">
          {notice}
        </p>
      )}
      {q.isLoading && <p className="text-sm text-stone-500">Đang tải đơn cần giao…</p>}
      {q.isError && <LoadError message="Không tải được đơn cần giao." onRetry={() => q.refetch()} retrying={q.isFetching} />}
      {q.data && orders.length === 0 && (
        <p className="rounded-card border border-stone-200 bg-stone-0 p-6 text-center text-sm text-stone-500">
          {status ? 'Không có đơn nào ở trạng thái này.' : 'Gian hàng chưa có đơn tự giao nào.'}
        </p>
      )}
      <div className="space-y-3">
        {orders.map((o) => (
          <FulfilOrderCard key={o.id} order={o} onNotice={setNotice} flowerProof={q.data?.flowerProof === true} />
        ))}
      </div>

      {q.data && lastPage > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs text-stone-500">
          <button type="button" onClick={() => setPage(page - 1)} disabled={page <= 1 || q.isPlaceholderData} className={BTN_SMALL}>
            ← Trang trước
          </button>
          <span>
            Trang {page}/{lastPage}
          </span>
          <button type="button" onClick={() => setPage(page + 1)} disabled={page >= lastPage || q.isPlaceholderData} className={BTN_SMALL}>
            Trang sau →
          </button>
        </div>
      )}
    </div>
  );
}

type Panel = 'ship' | 'cancel' | 'fail' | null;

/** Nút đang chạy báo bận bằng aria-disabled thay `disabled` DOM: Chromium thả focus về body khi nút đang giữ focus bị disabled. */
const BUSY_CLASS = 'aria-disabled:opacity-50';

export function FulfilOrderCard({ order: o, onNotice, flowerProof = false }: { order: FulfilOrder; onNotice?: (text: string | null) => void; flowerProof?: boolean }) {
  const qc = useQueryClient();
  const [panel, setPanel] = useState<Panel>(null);
  const [carrier, setCarrier] = useState('');
  const [trackingCode, setTrackingCode] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ['merchant-fulfil-orders'] });
  // Một việc mỗi thẻ, giữ tới khi danh sách làm mới về (tối đa 4 giây): nhả sớm thì thẻ còn nút của bước vừa xong và bấm lại ra lỗi "đơn không còn ở trạng thái này".
  // Khoá bằng ref vì `isPending` chỉ đúng sau lần vẽ kế: hai cú chạm sát nhau (kể cả nút mở form khác) vẫn đều thấy thẻ rảnh.
  const acting = useRef(false);
  const exclusive = (run: () => void) => {
    if (acting.current) return;
    acting.current = true;
    run();
  };
  // `hasInput`: lệnh có ô người dùng nhập (mã vận đơn, lý do): 400 là lỗi nhập liệu nên hiện dưới form của thẻ, không tải lại; chỉ 404/409 là đơn đã đổi.
  const mut = useMutation({
    mutationFn: (cmd: { run: () => Promise<unknown>; hasInput: boolean }) => cmd.run(),
    onMutate: () => {
      setError(null);
      onNotice?.(null);
    },
    onSuccess: () => {
      setPanel(null);
      return settleWithin(refresh());
    },
    onError: (e: unknown, cmd) => {
      const text = actionErrorText(e);
      if (isStaleWriteRejection(e, cmd.hasInput) && onNotice) onNotice(`${text} Danh sách đã được làm mới.`);
      else setError(text);
      return reloadWhenStale(e, refresh, cmd.hasInput);
    },
    onSettled: () => {
      acting.current = false;
    },
  });
  const busy = mut.isPending;
  const busyAttrs = { 'aria-busy': busy || undefined, 'aria-disabled': busy || undefined };
  const open = (p: Panel) => {
    if (acting.current) return;
    setError(null);
    setPanel(panel === p ? null : p);
  };

  const a = o.shippingAddress;
  const address = a ? [a.street, a.ward, a.district, a.province].filter(Boolean).join(', ') : '';
  const due = dueLabel(o);
  const canCancel = o.status === 'CONFIRMED' || o.status === 'PACKED';

  return (
    <article className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card" aria-label={`Đơn ${o.code}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-stone-900">{o.code}</h3>
        <ToneBadge tone={o.status === 'CANCELLED' || o.status === 'RETURNED' ? 'danger' : o.status === 'DELIVERED' ? 'success' : 'info'}>
          {o.status === 'CONFIRMED' && !o.merchantAcceptedAt ? 'Chờ bạn xác nhận' : (ORDER_STATUS_LABELS[o.status] ?? o.status)}
        </ToneBadge>
        {o.sla.state && (
          <ToneBadge tone="danger">
            <AlertCircle className="h-3 w-3" aria-hidden="true" />
            {SLA_LABEL[o.sla.state]}
          </ToneBadge>
        )}
        <span className="ml-auto text-xs text-stone-500">Đặt lúc {formatDateTime(o.createdAt)}</span>
      </div>
      {due && !o.sla.state && (
        <p className="mt-1 flex items-center gap-1 text-xs text-stone-600">
          <Clock className="h-3 w-3" aria-hidden="true" />
          {due}
        </p>
      )}

      <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <p className="text-xs font-medium text-stone-500">Người nhận</p>
          <p className="font-medium text-stone-900">
            {[a?.recipient, a?.phone].filter(Boolean).join(' · ') || 'Khách mua'}
          </p>
          {address && <p className="text-xs text-stone-600">{address}</p>}
          {o.note && <p className="mt-1 text-xs text-stone-600">Ghi chú của khách: {o.note}</p>}
        </div>
        <div>
          <p className="text-xs font-medium text-stone-500">Hàng cần gửi</p>
          <ul className="space-y-0.5">
            {o.items.map((it) => (
              <li key={it.id} className="text-xs text-stone-700">
                {it.productName}
                {variationParen(it.variationName, true, it.productName)}{' '}
                <span className="font-semibold">x{it.quantity}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-stone-700">
            {o.paymentMethod === 'COD' ? (
              <>
                Thu hộ khi giao: <span className="font-semibold text-stone-900">{formatVnd(o.total)}</span>
              </>
            ) : (
              <>Khách đã thanh toán qua Tubu Tree, không thu thêm.</>
            )}
          </p>
        </div>
      </div>

      {o.shippingCode && (
        <p className="mt-2 flex flex-wrap items-center gap-1 text-xs text-stone-600">
          <Truck className="h-3 w-3" aria-hidden="true" />
          {o.shippingPartner} · {o.shippingCode}
          {/* Link do đối tác vận chuyển trả về: chỉ mở http(s), `javascript:`/`data:` thì không dựng liên kết. */}
          {safeHttpUrl(o.trackingLink) && (
            <a href={safeHttpUrl(o.trackingLink)!} target="_blank" rel="noreferrer" className="font-medium text-forest-700 underline">
              Tra cứu
            </a>
          )}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {o.status === 'CONFIRMED' && !o.merchantAcceptedAt && (
          <button type="button" {...busyAttrs} onClick={() => exclusive(() => mut.mutate({ run: () => acceptFulfilOrder(o.id), hasInput: false }))} className={`${BTN_XS_PRIMARY} ${BUSY_CLASS}`}>
            Xác nhận đơn
          </button>
        )}
        {o.status === 'CONFIRMED' && o.merchantAcceptedAt && (
          <button type="button" {...busyAttrs} onClick={() => exclusive(() => mut.mutate({ run: () => packFulfilOrder(o.id), hasInput: false }))} className={`${BTN_XS_SECONDARY} ${BUSY_CLASS}`}>
            <PackageCheck className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            Đã đóng gói
          </button>
        )}
        {canCancel && (
          <button type="button" {...busyAttrs} onClick={() => open('ship')} aria-expanded={panel === 'ship'} className={`${BTN_XS_PRIMARY} ${BUSY_CLASS}`}>
            Nhập mã vận đơn
          </button>
        )}
        {o.status === 'SHIPPING' && (
          <>
            <button type="button" {...busyAttrs} onClick={() => exclusive(() => mut.mutate({ run: () => deliverFulfilOrder(o.id), hasInput: false }))} className={`${BTN_XS_PRIMARY} ${BUSY_CLASS}`}>
              Khách đã nhận hàng
            </button>
            <button type="button" {...busyAttrs} onClick={() => open('fail')} aria-expanded={panel === 'fail'} className={`${BTN_XS_DANGER} ${BUSY_CLASS}`}>
              Giao không thành công
            </button>
          </>
        )}
        {canCancel && (
          <button type="button" {...busyAttrs} onClick={() => open('cancel')} aria-expanded={panel === 'cancel'} className={`${BTN_XS_DANGER} ${BUSY_CLASS}`}>
            Huỷ đơn
          </button>
        )}
      </div>

      {panel === 'ship' && (
        <form
          className="mt-3 grid gap-2 rounded-control border border-stone-200 bg-stone-50 p-3 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            exclusive(() =>
              mut.mutate({
                run: () =>
                  shipFulfilOrder(o.id, {
                    carrier: carrier.trim(),
                    trackingCode: trackingCode.trim(),
                    trackingUrl: trackingUrl.trim() || undefined,
                  }),
                hasInput: true,
              }),
            );
          }}
        >
          <label className="text-xs font-medium text-stone-700">
            Đơn vị vận chuyển
            <input value={carrier} onChange={(e) => setCarrier(e.target.value)} required maxLength={60} placeholder="GHN, GHTK, Viettel Post…" className={`mt-1 w-full ${FIELD_XS}`} />
          </label>
          <label className="text-xs font-medium text-stone-700">
            Mã vận đơn
            <input value={trackingCode} onChange={(e) => setTrackingCode(e.target.value)} required maxLength={60} className={`mt-1 w-full ${FIELD_XS}`} />
          </label>
          <label className="text-xs font-medium text-stone-700">
            Link tra cứu (không bắt buộc)
            <input value={trackingUrl} onChange={(e) => setTrackingUrl(e.target.value)} type="text" inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="ghn.vn/…" className={`mt-1 w-full ${FIELD_XS}`} />
          </label>
          <div className="sm:col-span-3">
            <button type="submit" {...busyAttrs} className={`${BTN_XS_PRIMARY} ${BUSY_CLASS}`}>
              {busy ? 'Đang lưu…' : 'Xác nhận đã gửi hàng'}
            </button>
          </div>
        </form>
      )}

      {(panel === 'cancel' || panel === 'fail') && (
        <form
          className="mt-3 space-y-2 rounded-control border border-stone-200 bg-stone-50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const r = reason.trim();
            if (!r) return;
            exclusive(() => mut.mutate({ run: () => (panel === 'fail' ? failFulfilOrder(o.id, r) : cancelFulfilOrder(o.id, r)), hasInput: true }));
          }}
        >
          <label className="block text-xs font-medium text-stone-700">
            {panel === 'fail' ? 'Vì sao giao không thành công? (khách sẽ nhận được lý do này)' : 'Lý do huỷ (khách sẽ nhận được lý do này)'}
            <input value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={300} className={`mt-1 w-full ${FIELD_XS}`} />
          </label>
          <p className="text-xs text-stone-500">Đơn huỷ được hoàn kho; tiền khách đã trả trước được Tubu Tree hoàn theo chính sách.</p>
          <button type="submit" disabled={!reason.trim()} {...busyAttrs} className={`${TOUCH_H} rounded-control bg-danger-fg px-3 py-1 text-xs font-medium text-stone-0 hover:brightness-90 disabled:opacity-50 ${BUSY_CLASS}`}>
            {busy ? 'Đang huỷ…' : panel === 'fail' ? 'Xác nhận giao không thành công' : 'Xác nhận huỷ đơn'}
          </button>
        </form>
      )}

      {flowerProof && o.status !== 'CANCELLED' && o.status !== 'RETURNED' && <FlowerProofPanel orderId={o.id} canUpload={canCancel} />}

      {error && (
        <p role="alert" className="mt-2 text-xs text-danger-fg">
          {error}
        </p>
      )}
    </article>
  );
}
