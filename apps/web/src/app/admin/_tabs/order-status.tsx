'use client';

import { ORDER_STATUS_LABELS } from '@/lib/export-csv';

export function OrderStatusBadge({ status }: { status: string }) {
  const label = ORDER_STATUS_LABELS[status] ?? status;
  let color = 'bg-stone-100 text-stone-700';
  if (status === 'PENDING_PAYMENT') color = 'bg-warning-bg text-warning-fg';
  else if (status === 'CONFIRMED') color = 'bg-info-bg text-info-fg';
  else if (status === 'PACKED') color = 'bg-sage-100 text-sage-700';
  else if (status === 'SHIPPING') color = 'bg-forest-100 text-forest-800';
  else if (status === 'DELIVERED') color = 'bg-success-bg text-success-fg font-semibold';
  else if (status === 'CANCELLED') color = 'bg-danger-bg text-danger-fg';
  else if (status === 'RETURNED') color = 'bg-promo-bg text-promo-fg';

  return <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs ${color}`}>{label}</span>;
}

/** Thẻ tổng quan dùng đúng tên trạng thái của bảng đơn (một bảng tên chung), chỉ hạ chữ hoa đầu để đứng sau con số. */
export const statusChipText = (k: string) => (ORDER_STATUS_LABELS[k] ?? k).toLocaleLowerCase('vi');

export const ORDER_STATUS_CHIPS: { k: string; label: string }[] = [
  { k: '', label: 'Tất cả' },
  { k: 'PENDING_PAYMENT', label: 'Chờ thanh toán' },
  { k: 'CONFIRMED', label: 'Đã xác nhận' },
  { k: 'PACKED', label: 'Đã đóng gói' },
  { k: 'SHIPPING', label: 'Đang vận chuyển' },
  { k: 'DELIVERED', label: 'Đã giao hàng' },
  { k: 'CANCELLED', label: 'Đã huỷ' },
  { k: 'RETURNED', label: 'Đã trả hàng' },
];
