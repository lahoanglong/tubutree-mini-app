'use client';

import { useQuery } from '@tanstack/react-query';
import { countInvoicePending, type InvoiceFilter } from '@/lib/admin-client';
import { FilterSelect } from './order-extra-filters';

export const INVOICE_FILTER_LABELS: Record<InvoiceFilter, string> = {
  pending: 'Hoá đơn chờ xuất',
  issued: 'Hoá đơn đã xuất',
  all: 'Có yêu cầu hoá đơn',
};

/** Ô lọc đơn yêu cầu hoá đơn VAT cho tab Đơn hàng (số đơn chờ xuất lấy từ meta.total, không tải danh sách). */
export function InvoiceFilterSelect({ value, onChange }: { value: InvoiceFilter | ''; onChange: (v: InvoiceFilter | '') => void }) {
  const pending = useQuery({ queryKey: ['admin-invoice-pending-count'], queryFn: countInvoicePending });
  return (
    <FilterSelect
      label="Hoá đơn VAT"
      ariaLabel="Lọc đơn yêu cầu hoá đơn VAT"
      value={value}
      options={[
        { k: '', label: 'Mọi đơn' },
        { k: 'pending', label: `${INVOICE_FILTER_LABELS.pending}${pending.data ? ` (${pending.data})` : ''}` },
        { k: 'issued', label: INVOICE_FILTER_LABELS.issued },
        { k: 'all', label: INVOICE_FILTER_LABELS.all },
      ]}
      onChange={onChange}
    />
  );
}
