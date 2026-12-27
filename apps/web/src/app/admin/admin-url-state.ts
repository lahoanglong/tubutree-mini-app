'use client';

import { readStoredSearch, urlSearchValue } from '@/lib/admin-url-filters';
import {
  ORDER_QUEUE_VALUES,
  type OrderGuestFilter,
  type RecyclingFilter,
  type PancakeFilter,
  type InvoiceFilter,
  type OrderQueue,
  type PaymentUnlinkedFilter,
} from '@/lib/admin-client';
import { TAB_KEYS, DEFAULT_TAB, type Tab } from './admin-tabs';
import { ORDER_STATUS_CHIPS } from './_tabs/order-status';

/**
 * Tab + bộ lọc đơn nằm trên URL (`/admin?tab=orders&recycling=attention`) để gửi link cho đồng nghiệp,
 * F5 không mất chỗ đang xem. Đọc window.location sau khi mount (không dùng useSearchParams — trang
 * client thuần, tránh bắt buộc Suspense boundary khi build).
 */
type OrdersUrlExtras = { status: string; invoice: InvoiceFilter | ''; queue: OrderQueue | ''; paymentUnlinked: PaymentUnlinkedFilter | ''; guest: OrderGuestFilter | ''; q: string; from: string; to: string };
export const NO_ORDERS_URL_EXTRAS: OrdersUrlExtras = { status: '', invoice: '', queue: '', paymentUnlinked: '', guest: '', q: '', from: '', to: '' };
const URL_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function readUrlState(userId?: string): { tab: Tab | null; recycling: RecyclingFilter | ''; pancake: PancakeFilter | ''; orders: OrdersUrlExtras } {
  if (typeof window === 'undefined') return { tab: null, recycling: '', pancake: '', orders: NO_ORDERS_URL_EXTRAS };
  const sp = new URLSearchParams(window.location.search);
  const t = sp.get('tab');
  const r = sp.get('recycling');
  const p = sp.get('pancake');
  const s = sp.get('status');
  const i = sp.get('invoice');
  const q = sp.get('queue');
  const pu = sp.get('paymentUnlinked');
  const g = sp.get('guest');
  const qText = ((sp.get('q') ?? '').trim() || readStoredSearch('orders', userId)).slice(0, 100);
  const fromDay = sp.get('from') ?? '';
  const toDay = sp.get('to') ?? '';
  return {
    tab: t && TAB_KEYS.has(t as Tab) ? (t as Tab) : null,
    recycling: r === 'attention' || r === 'all' ? r : '',
    pancake: p === 'attention' || p === 'unsynced' ? p : '',
    orders: {
      status: s && ORDER_STATUS_CHIPS.some((c) => c.k === s) ? s : '',
      invoice: i === 'pending' || i === 'issued' || i === 'all' ? i : '',
      queue: q && (ORDER_QUEUE_VALUES as readonly string[]).includes(q) ? (q as OrderQueue) : '',
      paymentUnlinked: pu === 'open' || pu === 'closed' ? pu : '',
      guest: g === 'web' ? g : '',
      q: qText,
      from: URL_DAY.test(fromDay) ? fromDay : '',
      to: URL_DAY.test(toDay) ? toDay : '',
    },
  };
}

/** Mục cũ đã gộp vào Báo cáo: "Tổng quan chỉ số", "Trung tâm tăng trưởng" (màn đó mở đầu bằng phễu) và "Theo dõi 72h sau launch". */
const LEGACY_REPORT_TABS = new Map<string | null, Tab>([
  ['dashboard', 'reports'],
  ['growth', 'reportFunnel'],
  ['launchWatch', 'reportFunnel'],
]);

/** Link cũ đổi sang tab mới trước khi đọc URL. Trả kỳ xem mà link đó vốn mở, null = kỳ mặc định. */
export function redirectLegacyReportLink(): '72h' | null {
  if (typeof window === 'undefined') return null;
  const sp = new URLSearchParams(window.location.search);
  const from = sp.get('tab');
  const to = LEGACY_REPORT_TABS.get(from);
  if (!to) return null;
  sp.set('tab', to);
  window.history.replaceState(null, '', `${window.location.pathname}?${sp.toString()}`);
  return from === 'launchWatch' ? '72h' : null;
}

export function writeUrlState(tab: Tab, recycling: RecyclingFilter | '', pancake: PancakeFilter | '' = '', orders: OrdersUrlExtras = NO_ORDERS_URL_EXTRAS) {
  if (typeof window === 'undefined') return;
  const sp = new URLSearchParams();
  if (tab !== DEFAULT_TAB) sp.set('tab', tab);
  if (tab === 'orders' && recycling) sp.set('recycling', recycling);
  if (tab === 'orders' && pancake) sp.set('pancake', pancake);
  if (tab === 'orders' && orders.status) sp.set('status', orders.status);
  if (tab === 'orders' && orders.invoice) sp.set('invoice', orders.invoice);
  if (tab === 'orders' && orders.queue) sp.set('queue', orders.queue);
  if (tab === 'orders' && orders.paymentUnlinked) sp.set('paymentUnlinked', orders.paymentUnlinked);
  if (tab === 'orders' && orders.guest) sp.set('guest', orders.guest);
  if (tab === 'orders' && urlSearchValue(orders.q)) sp.set('q', urlSearchValue(orders.q));
  if (tab === 'orders' && orders.from) sp.set('from', orders.from);
  if (tab === 'orders' && orders.to) sp.set('to', orders.to);
  const qs = sp.toString();
  // Bấm lại đúng mục đang mở: tab con của Sức khoẻ hệ thống (sau dấu #) vẫn đang hiện nên địa chỉ phải giữ nó.
  const hash = tab === 'opsHealth' && new URLSearchParams(window.location.search).get('tab') === tab ? window.location.hash : '';
  window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${hash}`);
}

/** Hàng đợi chờ tiền và chờ đóng gói xem cũ nhất trước; đơn đã tự huỷ xem mới nhất trước. */
export const queueSort = (q: OrderQueue): 'asc' | 'desc' => (q === 'bank_transfer_overdue_cancelled' ? 'desc' : 'asc');
const QUEUE_STATUS: Record<OrderQueue, string> = {
  bank_transfer_to_confirm: 'PENDING_PAYMENT',
  partner_transfer_to_confirm: 'PENDING_PAYMENT',
  dealer_transfer_to_confirm: 'PENDING_PAYMENT',
  bank_transfer_overdue_cancelled: 'CANCELLED',
  to_pack: 'CONFIRMED',
  // Đơn treo gồm cả đã xác nhận lẫn đã đóng gói nên không khoá vào một trạng thái.
  stuck: '',
};
/** Trạng thái đi kèm hàng đợi; '' = mọi trạng thái. */
export const queueStatus = (q: OrderQueue) => QUEUE_STATUS[q];
/** Thẻ hộp việc mở thẳng một hàng đợi đơn. */
export const INBOX_ORDER_QUEUE = {
  bankTransferToConfirm: 'bank_transfer_to_confirm',
  partnerTransferToConfirm: 'partner_transfer_to_confirm',
  dealerTransferToConfirm: 'dealer_transfer_to_confirm',
  ordersToPack: 'to_pack',
} as const satisfies Record<string, OrderQueue>;
