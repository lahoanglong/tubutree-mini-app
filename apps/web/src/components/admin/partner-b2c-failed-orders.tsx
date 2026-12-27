'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ackPartnerB2cOrder,
  getPartnerB2cFailedOrders,
  invalidateInbox,
  retryPartnerB2cOrder,
  type PartnerB2cFailedOrder,
} from '@/lib/admin-client';
import { actionErrorText } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import { useConfirm } from './confirm-dialog';
import { BTN_XS_SECONDARY, LoadError, Notice, ToneBadge } from './ui';

const KEY = ['admin', 'partner-b2c-failed-orders'] as const;

const KIND_LABEL: Record<PartnerB2cFailedOrder['kind'], string> = {
  tao: 'Gửi đơn',
  huy: 'Huỷ đơn',
  chua_ro: 'Chưa rõ',
};

/** Mã lỗi ngắn của đầu gửi/ERP → câu dễ hiểu. Mã lạ giữ nguyên để người kiểm ERP tra. */
function reasonText(reason: string): string {
  if (reason === 'chua_ro') return 'ERP chưa xác nhận đã nhận đơn hay chưa';
  if (reason === 'timeout') return 'ERP không trả lời kịp';
  if (reason === 'network') return 'Không nối được ERP';
  if (reason === 'db') return 'Lỗi ghi dữ liệu bên Tubu';
  if (reason === 'cancel_manual')
    return 'Khách đã huỷ: từ chối nháp đơn này trên ERP rồi bấm Đã kiểm tay';
  if (reason.startsWith('400_validation'))
    return 'ERP báo thiếu hoặc sai ngày giao, người nhận, địa chỉ';
  if (reason === 'short_code') return 'Có món chưa mang mã ERP đầy đủ: đổi mã món rồi thử lại';
  if (reason.startsWith('409_item_unavailable')) return 'Có món không còn trong bảng giá ERP';
  if (reason.startsWith('409_payload_mismatch')) return 'ERP đã có đơn này nhưng nội dung khác';
  if (reason.startsWith('404')) return 'ERP không có chi nhánh hoặc sai đường dẫn';
  if (/^5\d\d/.test(reason)) return `ERP lỗi tạm (${reason})`;
  return `ERP từ chối (${reason})`;
}

/**
 * Đơn Chợ Deli ERP "Đối tác B2C" gửi hỏng hoặc chưa rõ kết quả (cờ PARTNER_B2C_ORDER_WEBHOOK_ENABLED). Admin xem lý do, bấm "Thử lại" (xếp lại job hỏng)
 * hoặc "Đã kiểm tay" (đã tự xử lý bên ERP: bộ quét thôi nhặt và báo đơn này).
 */
export function PartnerB2cFailedOrdersCard({ focus = false }: { focus?: boolean }) {
  const qc = useQueryClient();
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focus) sectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [focus]);
  const { confirm, dialog } = useConfirm();
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const q = useQuery({
    queryKey: KEY,
    queryFn: getPartnerB2cFailedOrders,
    refetchInterval: 60_000,
  });
  const done = (text: string) => {
    setMsg({ tone: 'success', text });
    void qc.invalidateQueries({ queryKey: KEY });
    void invalidateInbox(qc);
  };
  const fail = (err: unknown) => setMsg({ tone: 'danger', text: actionErrorText(err) });
  const retry = useMutation({
    mutationFn: retryPartnerB2cOrder,
    onSuccess: () => done('Đã xếp lại để gửi.'),
    onError: fail,
  });
  const ack = useMutation({
    mutationFn: ackPartnerB2cOrder,
    onSuccess: () => done('Đã ghi nhận kiểm tay.'),
    onError: fail,
  });
  const busy = retry.isPending || ack.isPending;
  const askAck = async (o: PartnerB2cFailedOrder) => {
    const ok = await confirm({
      title: `Đã kiểm tay đơn ${o.externalRef}?`,
      message:
        'Chỉ bấm khi đã xem bên ERP và tự xử lý xong. Hệ thống sẽ thôi nhặt lại và báo đơn này, và không gửi gì sang ERP.',
      confirmLabel: 'Đã kiểm tay',
    });
    if (ok) ack.mutate({ code: o.externalRef, kind: o.kind });
  };
  const orders = q.data?.orders ?? [];
  return (
    <section
      ref={sectionRef}
      aria-label="Đơn ERP bị từ chối"
      className="scroll-mt-20 rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card"
    >
      {dialog}
      <h3 className="font-display text-sm font-semibold text-stone-900">Đơn ERP bị từ chối</h3>
      <p className="mt-1 text-xs text-stone-600">
        Đơn Thực phẩm và Mua hộ gửi sang ERP Chợ Deli bị lỗi hoặc chưa rõ kết quả.
      </p>
      {msg && (
        <div className="mt-2">
          <Notice tone={msg.tone} role="status">
            {msg.text}
          </Notice>
        </div>
      )}
      {q.isError ? (
        <div className="mt-2">
          <LoadError
            message="Không tải được danh sách."
            onRetry={() => q.refetch()}
            retrying={q.isFetching}
          />
        </div>
      ) : q.isLoading ? (
        <p className="mt-2 text-xs text-stone-500">Đang tải…</p>
      ) : orders.length === 0 ? (
        <p className="mt-2 text-xs text-stone-600">Không có đơn nào cần xử lý.</p>
      ) : (
        <ul className="mt-2 divide-y divide-stone-100">
          {orders.map((o) => (
            <li
              key={`${o.kind}-${o.externalRef}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-medium text-stone-900">
                    {o.externalRef}
                  </span>
                  <ToneBadge tone={o.kind === 'chua_ro' ? 'warning' : 'danger'}>
                    {KIND_LABEL[o.kind]}
                  </ToneBadge>
                </div>
                <p className="mt-0.5 break-words text-xs text-stone-600">
                  {reasonText(o.reason)}
                  {o.attempts > 0 ? ` · ${o.attempts} lần thử` : ''}
                  {o.failedAt ? ` · ${formatDateTime(o.failedAt)}` : ''}
                </p>
              </div>
              <div className="flex gap-2">
                {o.kind !== 'chua_ro' && o.reason !== 'cancel_manual' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => retry.mutate(o.externalRef)}
                    className={BTN_XS_SECONDARY}
                  >
                    Thử lại
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void askAck(o)}
                  className={BTN_XS_SECONDARY}
                >
                  Đã kiểm tay
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
