'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { OrderDeleteButton, useOrderDelete } from '@/components/admin/order-delete';
import { rememberSearch } from '@/lib/admin-url-filters';
import { formatVnd } from '@/lib/shop-client';
import { variationLabel } from '@/lib/variation-label';
import {
  listOrders,
  getOrderStatusCounts,
  getOrderOpsCounts,
  countRecyclingAttention,
  countPancakeAttention,
  type RecyclingFilter,
  type PancakeFilter,
  type InvoiceFilter,
  type OrderListExtra,
  orderExtraFilters,
  downloadOrdersCsv,
  type InboxKey,
  type AdminOrder,
} from '@/lib/admin-client';
import { SUBSCRIPTION_ORDER_NOTE } from '@tubutree/app-core/api/orders';
import { RecyclingBadge, RecyclingPanel } from '@/components/admin/recycling-panel';
import { PANCAKE_ATTENTION_COUNT_KEY, PancakeAttentionBadge, PancakeAttentionPanel } from '@/components/admin/pancake-attention';
import { PancakeSyncBadge, PancakeSyncPanel } from '@/components/admin/pancake-sync';
import { PaymentUnlinkedBadge, PaymentUnlinkedPanel } from '@/components/admin/payment-unlinked-panel';
import { DealerPaymentPanel } from '@/components/admin/dealer-payment-panel';
import { DealerCreditPanel } from '@/components/admin/dealer-credit-panel';
import { OrderStatusActions } from '@/components/admin/order-status-actions';
import { INVOICE_FILTER_LABELS, InvoiceFilterSelect } from '@/components/admin/invoice-filter-select';
import { VnDateInput, datePresets } from '@/components/admin/vn-date-input';
import { FilterSelect, OrderExtraFilters, orderFilterTags, withoutExtra } from '@/components/admin/order-extra-filters';
import { searchEmptyHint } from '@/components/admin/search-empty-hint';
import { OrderZaloMessages } from '@/components/admin/order-zalo-messages';
import { OrderInvoiceBreakdown, OrderInvoicePanel, OrderMoneySummary, OrderReferralPanel, OrderShippingAddress, OrderStatusHistory } from '@/components/admin/order-detail-extras';
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SMALL,
  chipClass,
  FIELD_CLASS,
  ListSkeleton,
  LoadError,
  STICKY_FIRST_TD,
  STICKY_FIRST_TH,
  STICKY_TH,
  TableSkeleton,
  ScrollRegion,
  TOUCH_H,
  ToneBadge,
} from '@/components/admin/ui';
import { AdminPagination } from '@/components/admin/admin-pagination';
import { OrderBulkBar, OrderSelectBox, useOrderBulkSelection } from '@/components/admin/order-bulk-bar';
import { usePickListFilter } from '@/components/admin/order-pick-list';
import type { BulkStatusTarget } from '@/lib/admin-bulk-ops-client';
import { useOpsInbox } from '@/components/admin/use-ops-inbox';
import { UserDetailDrawer } from '@/components/admin/user-detail-drawer';
import { OrderStaffNotePanel } from '@/components/admin/order-staff-note';
import { SideDrawer, useNarrowScreen } from '@/components/admin/side-drawer';
import { PAYMENT_METHOD_LABELS } from '@/lib/export-csv';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { isRefundInProgress, orderPaymentStatusShort, shippingStatusLabel } from '@/lib/order-view';
import { OrderPaymentSummary } from '@/components/admin/order-payment-summary';
import {
  labelWithCount,
  OrderCancellationLine,
  OrderGuestBadge,
  OrderPaymentDeadline,
  OrderStatusSelect,
  OrderStuckLine,
  orderCustomerPhone,
  parseOrderStatusValue,
} from '@/components/admin/order-ops';
import { RowMenu, type RowMenuItem } from '@/app/merchant/row-menu';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { writeUrlState, queueStatus, queueSort } from '../admin-url-state';
import { ORDER_STATUS_CHIPS, OrderStatusBadge } from './order-status';

/** Danh sách đơn trống: nói rõ vì sao và làm gì tiếp (tìm theo chữ thì kèm gợi ý cách gõ, đang lọc thì bảo bỏ bớt bộ lọc). */
const ordersEmptyText = (search: string, filtered: boolean): string => {
  if (search) return `Không có đơn nào khớp "${search}". ${searchEmptyHint(search, { phoneMasked: false }) ?? ''}`.trim();
  return filtered ? 'Không có đơn nào ở bộ lọc này. Bỏ bớt bộ lọc hoặc chọn "Mọi đơn" ở ô trạng thái để xem thêm.' : 'Chưa có đơn nào.';
};

const RECYCLING_LABELS: Record<RecyclingFilter, string> = { all: 'Có thu gom', attention: 'Cần xử lý thu gom' };
const RECYCLING_HINTS: Partial<Record<RecyclingFilter, string>> = {
  attention: 'Vận đơn Gomdon tạo lỗi, cần kiểm tra hoặc chưa cấu hình; Gomdon báo huỷ, hoàn, thất bại khi đơn còn mở; đơn huỷ mà huỷ vận đơn không được.',
};
const PANCAKE_LABELS: Record<PancakeFilter, string> = { attention: 'Cần xử lý Pancake', unsynced: 'Chưa lên Pancake' };
const PANCAKE_HINTS: Record<PancakeFilter, string> = {
  attention: 'Pancake báo trạng thái hệ thống không tự áp được: đơn bị xoá, đang hoàn hoặc hoàn một phần, đã nhận tiền khi đơn đã huỷ, báo đã giao khi đơn đang do Gomdon giao…',
  unsynced: 'Đơn còn trong kho mà kho Pancake chưa có: đẩy lỗi, quá hạn tự đẩy, Pancake chưa cấu hình, hoặc chưa đẩy sau 15 phút.',
};

/** Các mục của dòng "Đang lọc" không có ô trong ngăn "Lọc thêm" (hoặc không bớt đơn nào) nên không đếm vào nút. */
const NOT_DRAWER_FILTERS: ReadonlySet<string> = new Set(['queue', 'status', 'paymentUnlinked', 'userId', 'order']);
const presetOf = (from: string, to: string) => datePresets().find((d) => d.from === from && d.to === to)?.key;

export function OrdersTab({
  recycling,
  onRecyclingChange,
  pancake,
  onPancakeChange,
  isAdmin = true,
  canFinance = true,
  canWarehouse = true,
  initialSearch,
  initialInvoice,
  initialStatus,
  initialExtra,
  initialFrom,
  initialTo,
  initialUserLabel,
  canViewProfile = false,
  canCancel = false,
  inboxEnabled = true,
}: {
  recycling: RecyclingFilter | '';
  onRecyclingChange: (r: RecyclingFilter | '') => void;
  pancake: PancakeFilter | '';
  onPancakeChange: (p: PancakeFilter | '') => void;
  isAdmin?: boolean;
  /** Tiền đơn (Đã nhận tiền, hoá đơn VAT, công nợ đại lý, CSV) — API mở cho ADMIN và nhân viên KE_TOAN. */
  canFinance?: boolean;
  /** Thao tác kho (đẩy lại Pancake, xử lý Pancake/thu gom) — API chỉ mở cho ADMIN và nhân viên KHO. */
  canWarehouse?: boolean;
  initialSearch?: string;
  initialInvoice?: InvoiceFilter;
  initialStatus?: string;
  initialExtra?: OrderListExtra;
  /** Khoảng ngày đặt mở sẵn, 'YYYY-MM-DD' giờ VN (số "Đơn hôm nay" của trang Hôm nay). */
  initialFrom?: string;
  initialTo?: string;
  /** Tên khách đang lọc (từ hồ sơ khách) để ghi nhãn bộ lọc `extra.userId`. */
  initialUserLabel?: string;
  /** Xem hồ sơ khách từ chi tiết đơn: API hồ sơ chỉ mở cho ADMIN và nhân viên CSKH. */
  canViewProfile?: boolean;
  /** Huỷ đơn hàng loạt: `POST /admin/orders/bulk-status` cho nhân viên CSKH chỉ nhận đích CANCELLED (KHO chỉ nhận PACKED). */
  canCancel?: boolean;
  /** Số hàng đợi chuyển khoản lấy từ hộp việc, chỉ ADMIN và nhóm việc được mở hộp việc mới gọi được. */
  inboxEnabled?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(initialStatus ?? '');
  const [searchInput, setSearchInput] = useState(initialSearch ?? '');
  const [search, setSearch] = useState(initialSearch ?? '');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // `onPaid` chạy khi lệnh xác nhận tiền xong, có thể sau khi khách đã đóng ngăn kéo hay mở đơn khác: đọc đơn đang mở lúc đó, không đọc bản của lúc gửi.
  const expandedIdNow = useRef(expandedId);
  expandedIdNow.current = expandedId;
  const [invoice, setInvoice] = useState<InvoiceFilter | ''>(initialInvoice ?? '');
  const [from, setFrom] = useState(initialFrom ?? '');
  const [to, setTo] = useState(initialTo ?? '');
  // Khung giờ trong ngày (giờ VN) cho đợt cao điểm: chỉ có nghĩa khi đã chọn ngày; gửi lên máy chủ dạng YYYY-MM-DDTHH:mm.
  const [fromTime, setFromTime] = useState('');
  const [toTime, setToTime] = useState('');
  const fromQ = from && fromTime ? `${from}T${fromTime}` : from;
  const toQ = to && toTime ? `${to}T${toTime}` : to;
  const [datesOpen, setDatesOpen] = useState(() => Boolean((initialFrom || initialTo) && !presetOf(initialFrom ?? '', initialTo ?? '')));
  const datePreset = presetOf(from, to);
  // Qua nửa đêm, khoảng "Hôm nay" không còn khớp mốc nào: hiện ô ngày để thấy đúng khoảng đang lọc.
  const showDates = datesOpen || (Boolean(from || to) && !datePreset);
  const [extra, setExtra] = useState<OrderListExtra>(initialExtra ?? {});
  const [userLabel, setUserLabel] = useState(initialUserLabel ?? '');
  const [referrerPick, setReferrerPick] = useState<{ id: string; label: string } | null>(null);
  const queueBefore = useRef<{ status: string; order?: 'asc' | 'desc' } | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  // Dòng báo sau khi xác nhận tiền: đơn vừa ghi nhận rời hàng đợi nên câu báo trong chi tiết đơn biến mất cùng nó.
  const [paidNote, setPaidNote] = useState<PaidNoteState | null>(null);
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  // Điện thoại: chi tiết đơn mở trong ngăn kéo thay vì chen vào giữa bảng đang cuộn ngang.
  const narrow = useNarrowScreen();
  const tableTopRef = useRef<HTMLDivElement>(null);
  const cardsTopRef = useRef<HTMLUListElement>(null);
  const detailRowRef = useRef<HTMLTableRowElement>(null);
  // Khung bảng có trần chiều cao và tự cuộn dọc (để tiêu đề đứng yên): bấm đơn ở đáy khung thì chi tiết vừa mở nằm ngoài vùng nhìn thấy.
  useEffect(() => {
    if (narrow || !expandedId) return;
    detailRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [expandedId, narrow]);
  const qc = useQueryClient();
  // Xoá hay khôi phục đổi cả danh sách lẫn các ô đếm của tab khác: tải lại mọi truy vấn đang hiện.
  const del = useOrderDelete(isAdmin, () => {
    bulk.clear();
    void qc.invalidateQueries();
  });
  const badRange = !!fromQ && !!toQ && (fromQ.length > 10 ? fromQ : `${fromQ}T00:00`) > (toQ.length > 10 ? toQ : `${toQ}T23:59`);
  const bulkTargets: BulkStatusTarget[] = [...(isAdmin || canWarehouse ? (['PACKED'] as const) : []), ...(isAdmin || canCancel ? (['CANCELLED'] as const) : [])];
  const bulk = useOrderBulkSelection(JSON.stringify([page, status, search, recycling, invoice, pancake, fromQ, toQ, extra]));

  const q = useQuery({
    queryKey: ['admin-orders', page, status, search, recycling, invoice, pancake, fromQ, toQ, extra],
    queryFn: () =>
      listOrders(
        page,
        status || undefined,
        search || undefined,
        recycling || undefined,
        20,
        invoice || undefined,
        pancake || undefined,
        fromQ || undefined,
        toQ || undefined,
        extra,
      ),
    enabled: !badRange,
    // Đơn hoa có hạn vài giờ: người trực để màn này mở vẫn thấy đơn mới vào hàng đợi.
    refetchInterval: extra.queue === 'partner_transfer_to_confirm' ? 60_000 : false,
  });
  // Số ở ô trạng thái: cùng bộ lọc với danh sách trừ trạng thái và hàng đợi (chọn một trạng thái là rời hàng đợi). Khoá nằm dưới 'admin-orders'
  // để mọi thao tác làm mới danh sách làm mới luôn số.
  const countFilters = orderExtraFilters(withoutExtra(extra, 'queue'));
  const countsQ = useQuery({
    queryKey: ['admin-orders', 'status-counts', search, recycling, invoice, pancake, fromQ, toQ, countFilters],
    queryFn: () =>
      getOrderStatusCounts({ search: search || undefined, recycling: recycling || undefined, invoice: invoice || undefined, pancake: pancake || undefined, from: fromQ || undefined, to: toQ || undefined, ...countFilters }),
    enabled: !badRange,
  });
  // Số chờ chuyển khoản, đơn treo, tự huỷ quá hạn và khách vãng lai: cùng bộ lọc danh sách; số vãng lai đếm theo trạng thái đang chọn, các
  // hàng đợi tự bỏ trạng thái (API lo). Khoá dưới 'admin-orders' để làm mới cùng danh sách.
  const opsCountsQ = useQuery({
    queryKey: ['admin-orders', 'ops-counts', status, search, recycling, invoice, pancake, fromQ, toQ, orderExtraFilters(extra)],
    queryFn: () =>
      getOrderOpsCounts({ status: status || undefined, search: search || undefined, recycling: recycling || undefined, invoice: invoice || undefined, pancake: pancake || undefined, from: fromQ || undefined, to: toQ || undefined, ...orderExtraFilters(extra) }),
    enabled: !badRange,
  });
  // Chưa có dữ liệu (đang tải, lỗi, khoảng ngày sai) thì không có số: in "(0)" sẽ bị đọc nhầm thành hết đơn.
  const statusCount = (k: string) => (countsQ.data ? (k ? countsQ.data.byStatus[k] ?? 0 : countsQ.data.all) : undefined);
  const exportAll = async () => {
    setExportMsg(null);
    setExporting(true);
    try {
      const r = await downloadOrdersCsv({
        status: status || undefined,
        search: search || undefined,
        recycling: recycling || undefined,
        invoice: invoice || undefined,
        pancake: pancake || undefined,
        from: fromQ || undefined,
        to: toQ || undefined,
        ...orderExtraFilters(extra),
      });
      setExportMsg({ ok: true, text: `Đã tải ${r.filename} — mọi đơn khớp bộ lọc, không chỉ trang đang xem.` });
    } catch (e) {
      setExportMsg({ ok: false, text: actionErrorText(e) });
    } finally {
      setExporting(false);
    }
  };
  const expandedOrder = q.data?.data.find((o) => (o.id || o.code) === expandedId) ?? null;
  // F5 và link gửi đồng nghiệp giữ trạng thái, hoá đơn và hàng đợi chuyển khoản (thu gom/Pancake do trang cha ghi).
  useEffect(() => {
    rememberSearch('orders', search);
    writeUrlState('orders', recycling, pancake, { status, invoice, queue: extra.queue ?? '', paymentUnlinked: extra.paymentUnlinked ?? '', guest: extra.guest ?? '', q: search, from, to });
  }, [recycling, pancake, status, invoice, extra.queue, extra.paymentUnlinked, extra.guest, search, from, to]);
  const inboxQ = useOpsInbox({ enabled: inboxEnabled });
  // Hộp việc đếm toàn hệ thống: đang lọc thì số đó lệch với danh sách sẽ mở ra, nên không hiện.
  const narrowed = Boolean(search || from || to || recycling || pancake || invoice) || Object.keys(countFilters).length > 0;
  const inboxCount = (k: InboxKey) => (narrowed ? undefined : inboxQ.data?.items.find((i) => i.key === k)?.count);
  const [filterOpen, setFilterOpen] = useState(false);
  const moreFiltersRef = useRef<HTMLButtonElement>(null);
  const attentionQ = useQuery({ queryKey: ['admin-recycling-count'], queryFn: countRecyclingAttention, enabled: filterOpen });
  const pancakeQ = useQuery({ queryKey: PANCAKE_ATTENTION_COUNT_KEY, queryFn: countPancakeAttention, enabled: filterOpen });

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setPaidNote(null);
    setSearch(searchInput.trim());
  };

  const totalPages = q.data ? Math.ceil(q.data.meta.total / q.data.meta.limit) : 1;
  const setRange = (f: string, t: string) => {
    setFrom(f);
    setTo(t);
    setFromTime('');
    setToTime('');
    setPage(1);
  };

  const dateRow = (
    <div className="flex w-full flex-wrap items-center gap-2 text-xs text-stone-600">
      <label className="flex items-center gap-1.5">
        Từ ngày
        <VnDateInput
          ariaLabel="Từ ngày"
          value={from}
          max={to || undefined}
          onChange={(v) => {
            setFrom(v);
            setPage(1);
          }}
          className={`${FIELD_CLASS} ${TOUCH_H}`}
        />
      </label>
      <label className="flex items-center gap-1.5">
        đến
        <VnDateInput
          ariaLabel="Đến ngày"
          value={to}
          min={from || undefined}
          onChange={(v) => {
            setTo(v);
            setPage(1);
          }}
          className={`${FIELD_CLASS} ${TOUCH_H}`}
        />
      </label>
      {(from || to) && (
        <>
          <label className="flex items-center gap-1.5">
            Từ giờ
            <input type="time" aria-label="Từ giờ" value={fromTime} disabled={!from} onChange={(e) => { setFromTime(e.target.value); setPage(1); }} className={`${FIELD_CLASS} ${TOUCH_H}`} />
          </label>
          <label className="flex items-center gap-1.5">
            đến giờ
            <input type="time" aria-label="Đến giờ" value={toTime} disabled={!to} onChange={(e) => { setToTime(e.target.value); setPage(1); }} className={`${FIELD_CLASS} ${TOUCH_H}`} />
          </label>
        </>
      )}
      {badRange && <span className="text-danger-fg">Ngày bắt đầu phải trước ngày kết thúc.</span>}
    </div>
  );

  const resetPaging = () => {
    setPage(1);
    setExpandedId(null);
    setPaidNote(null);
  };
  /** Bật hàng đợi đã đặt trạng thái và thứ tự của nó: rời hàng đợi thì trả thứ tự (và trạng thái, nếu không chọn cái mới) về như trước khi bật; vào bằng link thì về mặc định. */
  const leaveQueue = (rest: OrderListExtra, nextStatus?: string) => {
    const before = queueBefore.current;
    queueBefore.current = null;
    setStatus(nextStatus ?? before?.status ?? '');
    setExtra(before?.order ? { ...rest, order: before.order } : rest);
  };
  const forgetOrderBefore = () => {
    if (queueBefore.current) queueBefore.current = { status: queueBefore.current.status };
  };
  const withoutQueue = () => withoutExtra(withoutExtra(extra, 'queue'), 'order');
  const applyStatusValue = (value: string) => {
    const next = parseOrderStatusValue(value);
    resetPaging();
    if (!next.queue) {
      if (extra.queue) leaveQueue(withoutQueue(), next.status);
      else setStatus(next.status);
      return;
    }
    if (extra.queue !== next.queue) {
      if (!extra.queue) queueBefore.current = { status, ...(extra.order ? { order: extra.order } : {}) };
      setExtra({ ...extra, queue: next.queue, order: queueSort(next.queue) });
    }
    setStatus(next.status || queueStatus(next.queue));
  };
  const clearExtra = (key: keyof OrderListExtra) => {
    resetPaging();
    if (key === 'queue') return leaveQueue(withoutQueue());
    const rest = withoutExtra(extra, key);
    if (key !== 'paymentUnlinked') return setExtra(rest);
    // Lối vào "chờ đối chiếu sao kê" đặt luôn "Cũ nhất trước": bỏ lọc thì bỏ cả thứ tự đó. Đang ở hàng đợi thì thứ tự là của hàng đợi, chỉ
    // bỏ thứ tự đã nhớ để lúc rời hàng đợi không trả lại.
    if (extra.queue) forgetOrderBefore();
    setExtra(extra.queue ? rest : withoutExtra(rest, 'order'));
  };
  // Trang cha ghi lại URL chỉ với thu gom và Pancake; effect ghi đủ URL chỉ chạy lại khi giá trị đổi thật, nên giá trị cũ thì không gọi.
  const changeRecycling = (v: RecyclingFilter | '') => {
    resetPaging();
    if (v !== recycling) onRecyclingChange(v);
  };
  const changePancake = (v: PancakeFilter | '') => {
    resetPaging();
    if (v !== pancake) onPancakeChange(v);
  };
  const changeInvoice = (v: InvoiceFilter | '') => {
    resetPaging();
    setInvoice(v);
  };
  /** Nút "Xoá lọc" trong ngăn: chỉ bỏ những ô nằm trong ngăn, giữ hàng đợi, khách đang xem và thứ tự. */
  const clearDrawerFilters = () => {
    changeRecycling('');
    changePancake('');
    changeInvoice('');
    const { queue, paymentUnlinked, userId, order } = extra;
    setExtra({ ...(queue ? { queue } : {}), ...(paymentUnlinked ? { paymentUnlinked } : {}), ...(userId ? { userId } : {}), ...(order ? { order } : {}) });
  };
  const clearAllFilters = () => {
    changeRecycling('');
    changePancake('');
    changeInvoice('');
    forgetOrderBefore();
    if (extra.queue) leaveQueue({});
    else setExtra({});
  };
  /** Mục vừa gỡ biến mất cùng tiêu điểm bàn phím: đưa tiêu điểm về nút "Lọc thêm" ngay phía trên. */
  const clearAndRefocus = (clear: () => void) => () => {
    clear();
    moreFiltersRef.current?.focus();
  };

  const referrerLabel = referrerPick?.id === extra.referrerUserId ? referrerPick?.label : undefined;
  // Hàng đợi tự đặt trạng thái; link ghép tay có thể mang trạng thái khác, ô trạng thái không nói được nên phải ghi ra.
  const oddStatus = Boolean(extra.queue && status && status !== queueStatus(extra.queue) && !(extra.queue === 'stuck' && (status === 'CONFIRMED' || status === 'PACKED')));
  const activeTags: { id: string; text: string; clear: () => void }[] = [
    ...orderFilterTags(extra, { userLabel, referrerLabel, entrySources: opsCountsQ.data?.entrySources }).map((t) => ({ id: t.key, text: t.text, clear: () => clearExtra(t.key) })),
    ...(oddStatus
      ? [
          {
            id: 'status',
            text: ORDER_STATUS_CHIPS.find((c) => c.k === status)?.label ?? status,
            clear: () => {
              resetPaging();
              setStatus(extra.queue ? queueStatus(extra.queue) : '');
            },
          },
        ]
      : []),
    ...(pancake ? [{ id: 'pancake', text: PANCAKE_LABELS[pancake], clear: () => changePancake('') }] : []),
    ...(recycling ? [{ id: 'recycling', text: RECYCLING_LABELS[recycling], clear: () => changeRecycling('') }] : []),
    ...(invoice ? [{ id: 'invoice', text: INVOICE_FILTER_LABELS[invoice], clear: () => changeInvoice('') }] : []),
  ];
  const drawerFilterCount = activeTags.filter((t) => !NOT_DRAWER_FILTERS.has(t.id)).length;
  const filtered = Boolean(status || from || to) || activeTags.length > 0;
  // Xác nhận tiền xong đơn rời hàng đợi: giữ câu báo trên danh sách, và trên điện thoại mở luôn đơn kế tiếp thay vì đóng ngăn kéo.
  const onPaid = (o: AdminOrder, message: string, alreadyPaid: boolean) => {
    const list = q.data?.data ?? [];
    const at = list.findIndex((x) => (x.id || x.code) === (o.id || o.code));
    const total = q.data?.meta.total;
    // Đơn treo đã nhận tiền vẫn còn treo tới khi đổi trạng thái: không đếm lùi, không nhảy đơn.
    const leavesQueue = !!extra.queue && extra.queue !== 'stuck';
    const note: PaidNoteState = { code: o.code, remaining: leavesQueue && total !== undefined ? Math.max(0, total - 1) : null, ...(alreadyPaid ? { message } : {}) };
    // Chỉ chuyển sang đơn kế tiếp khi ngăn kéo còn đang mở đúng đơn vừa xác nhận: khách đã đóng hay mở đơn khác thì không bật ngăn kéo/thay đơn của họ.
    if (narrow && leavesQueue && expandedIdNow.current === (o.id || o.code)) {
      const next = list[at + 1] ?? (at > 0 ? list[at - 1] : undefined);
      const nextId = next ? next.id || next.code : null;
      setExpandedId(nextId);
      if (nextId) note.openedNextId = nextId;
    }
    setPaidNote(note);
  };
  // Từ hồ sơ khách sang danh sách đơn: bỏ mọi bộ lọc cũ để đơn cần xem không bị ẩn.
  const showOrders = (next: { search?: string; userId?: string; label?: string }) => {
    setProfileId(null);
    setExpandedId(null);
    setPaidNote(null);
    setPage(1);
    setStatus('');
    setInvoice('');
    setFrom('');
    setTo('');
    setFromTime('');
    setToTime('');
    setDatesOpen(false);
    queueBefore.current = null;
    setSearchInput(next.search ?? '');
    setSearch(next.search ?? '');
    setExtra(next.userId ? { userId: next.userId, order: 'desc' } : {});
    setUserLabel(next.label ?? '');
    onRecyclingChange('');
    onPancakeChange('');
  };
  const print = usePickListFilter({
    filter: { status: status || undefined, search: search || undefined, recycling: recycling || undefined, invoice: invoice || undefined, pancake: pancake || undefined, from: fromQ || undefined, to: toQ || undefined, extra },
    total: q.data?.meta.total,
    disabled: badRange,
  });
  // Đang chọn đơn thì thanh dưới có nút in các đơn đã chọn: chỉ một lối in hiện ra mỗi lúc.
  const menuItems: RowMenuItem[] = [
    ...(bulkTargets.includes('PACKED') && bulk.size === 0 ? [{ label: print.label, onSelect: print.start, disabled: print.disabled }] : []),
    ...(canFinance ? [{ label: 'Xuất tệp (mở bằng Excel)', onSelect: () => void exportAll(), disabled: exporting || badRange || !q.data || q.data.meta.total === 0 }] : []),
  ];
  const menuEl = menuItems.length > 0 && <RowMenu label="Thêm" showLabel items={menuItems} />;
  const searchEl = (
    <form onSubmit={handleSearchSubmit} className="flex min-w-0 flex-1 items-center gap-2">
      <input
        type="text"
        aria-label="Tìm đơn theo mã đơn, mã vận đơn, mã Pancake, SĐT, tên khách hoặc tên người nhận"
        placeholder={narrow ? 'Mã đơn, SĐT, tên…' : 'Tìm mã đơn, vận đơn, SĐT, tên khách hoặc người nhận…'}
        maxLength={100}
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        className={`${FIELD_CLASS} ${TOUCH_H} flex-1`}
      />
      {search && (
        <button
          type="button"
          aria-label="Xoá tìm kiếm"
          onClick={() => {
            setSearchInput('');
            setSearch('');
            setPage(1);
          }}
          className={BTN_SECONDARY}
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      )}
      <button type="submit" aria-label="Tìm kiếm" className={BTN_PRIMARY}>
        <Search aria-hidden="true" className="h-4 w-4" />
      </button>
    </form>
  );
  const filtersEl = (
    <>
      <OrderStatusSelect
        status={status}
        queue={extra.queue ?? ''}
        counts={opsCountsQ.data}
        statusCount={statusCount}
        inboxCount={inboxCount}
        onChange={applyStatusValue}
        className={narrow ? 'flex-[3]' : 'max-w-44 xl:max-w-60'}
      />
      <select
        aria-label="Lọc đơn theo ngày đặt"
        value={showDates ? 'custom' : (datePreset ?? '')}
        onChange={(e) => {
          const preset = datePresets().find((d) => d.key === e.target.value);
          setDatesOpen(e.target.value === 'custom');
          if (e.target.value !== 'custom') setRange(preset?.from ?? '', preset?.to ?? '');
        }}
        className={`${FIELD_CLASS} ${TOUCH_H} ${narrow ? 'flex-[2]' : ''}`}
      >
        <option value="">Mọi ngày</option>
        {datePresets().map((d) => (
          <option key={d.key} value={d.key}>
            {d.label}
          </option>
        ))}
        <option value="custom">Chọn ngày</option>
      </select>
      <button ref={moreFiltersRef} type="button" aria-haspopup="dialog" onClick={() => setFilterOpen(true)} className={`${BTN_SECONDARY} whitespace-nowrap`}>
        Lọc thêm{drawerFilterCount > 0 ? ` (${drawerFilterCount})` : ''}
      </button>
    </>
  );

  return (
    <div className="space-y-3">
      {narrow ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            {searchEl}
            {menuEl}
          </div>
          <div className="flex items-center gap-2">{filtersEl}</div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-56 flex-1">{searchEl}</div>
          {filtersEl}
          {menuEl}
        </div>
      )}
      {showDates && dateRow}
      {activeTags.length > 0 && (
        <div role="group" aria-label="Đang lọc" className="flex flex-wrap items-center gap-1.5 text-xs text-stone-600">
          <span>Đang lọc:</span>
          {activeTags.map((t) => (
            <button key={t.id} type="button" data-active-filter={t.id} aria-label={`Bỏ lọc: ${t.text}`} onClick={clearAndRefocus(t.clear)} className={`${chipClass(false)} inline-flex items-center gap-1 text-left`}>
              {t.text}
              <X aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            </button>
          ))}
          {activeTags.length > 1 && (
            <button type="button" onClick={clearAndRefocus(clearAllFilters)} className={BTN_SMALL}>
              Xoá hết
            </button>
          )}
        </div>
      )}
      <p data-order-total aria-live="polite" className="sr-only">
        {q.data ? `${q.data.meta.total} đơn` : ''}
      </p>
      {exporting && (
        <p role="status" className="text-xs text-stone-600">
          Đang xuất tệp…
        </p>
      )}
      {exportMsg && (
        <p role="status" className={`text-xs ${exportMsg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
          {exportMsg.text}
        </p>
      )}
      {print.view}
      {del.view}
      {paidNote && <PaidNote note={paidNote} onDismiss={() => setPaidNote(null)} />}

      {/* Orders Table */}
      {q.isError && (
        <LoadError
          message={`Không tải được danh sách đơn hàng${q.error ? `: ${loadErrorText(q.error)}` : '.'}`}
          onRetry={() => q.refetch()}
        />
      )}
      {q.isLoading && (narrow ? <ListSkeleton label="Đang tải danh sách đơn hàng" rows={5} className="h-20" /> : <TableSkeleton label="Đang tải danh sách đơn hàng" />)}

      {q.data && narrow && (
        // Điện thoại: mỗi đơn một thẻ (mã, tiền, trạng thái, khách, ngày) như "Đơn hàng mới nhất" ở Tổng quan; bảng 3 cột cuộn ngang cắt mất cột Tổng tiền.
        <ul ref={cardsTopRef} aria-label="Danh sách đơn hàng" data-orders-cards className="scroll-mt-24 divide-y divide-stone-100 rounded-card border border-stone-200 bg-stone-0 shadow-card">
          {q.data.data.length === 0 ? (
            <li className="py-8 text-center text-sm text-stone-500">{ordersEmptyText(search, filtered)}</li>
          ) : (
            q.data.data.map((o) => (
              <li key={o.id || o.code} className="flex flex-wrap items-start sm:flex-nowrap">
                {bulkTargets.length > 0 && <OrderSelectBox order={{ id: o.id || o.code, code: o.code }} selection={bulk} />}
                <button type="button" aria-haspopup="dialog" onClick={() => setExpandedId(o.id || o.code)} className="block min-h-[44px] min-w-0 flex-1 px-3 py-3 text-left">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words font-semibold text-forest-700">{o.code}</span>
                    <span className="shrink-0 font-semibold text-forest-700">{formatVnd(o.total)}</span>
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    <OrderStatusBadge status={o.status} />
                    <OrderGuestBadge order={o} />
                    {o.fulfiller === 'MERCHANT' && <ToneBadge tone="info">Gian hàng tự giao</ToneBadge>}
                    <RecyclingBadge order={o} />
                    <PancakeAttentionBadge order={o} />
                    <PaymentUnlinkedBadge order={o} />
                    <PancakeSyncBadge order={o} />
                  </span>
                  <span className="mt-1 block text-xs text-stone-600">
                    {o.user?.fullName ?? 'Khách lẻ'}
                    {orderCustomerPhone(o) ? ` · ${orderCustomerPhone(o)}` : ''}
                  </span>
                  <span className="mt-0.5 block text-xs text-stone-500">
                    {formatDate(o.createdAt)} · {PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod}
                  </span>
                  {o.paymentStatus && <PaymentStatusShort order={o} />}
                  <OrderPaymentDeadline order={o} />
                  <OrderStuckLine order={o} />
                  <OrderCancellationLine order={o} />
                  <OrderRecipientLine order={o} />
                  <OrderNoteLine order={o} />
                </button>
                {o.deleteBlock !== undefined && (
                  <span className="flex w-full justify-end px-3 pb-2 sm:w-auto sm:shrink-0 sm:pt-2">
                    <OrderDeleteButton order={{ id: o.id || o.code, code: o.code, deleteBlock: o.deleteBlock, recentTransfer: o.recentTransfer }} onDelete={(list) => void del.ask(list)} busy={del.busy} />
                  </span>
                )}
              </li>
            ))
          )}
        </ul>
      )}

      {q.data && !narrow && (
        <ScrollRegion ref={tableTopRef} stickyHead label="Danh sách đơn hàng" className="scroll-mt-24 rounded-card border border-stone-200 bg-stone-0 shadow-card">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-stone-500">
              <tr>
                <th className={`${STICKY_FIRST_TH} px-3 py-2.5 font-medium`}>Mã đơn</th>
                <th className={`${STICKY_TH} px-3 py-2.5 font-medium`}>Khách hàng</th>
                <th className={`${STICKY_TH} hidden px-3 py-2.5 font-medium md:table-cell`}>Thanh toán</th>
                <th className={`${STICKY_TH} px-3 py-2.5 font-medium`}>Tổng tiền</th>
                <th className={`${STICKY_TH} hidden whitespace-nowrap px-3 py-2.5 font-medium md:table-cell`}>Trạng thái</th>
                <th className={`${STICKY_TH} hidden px-3 py-2.5 font-medium md:table-cell`}>Ngày đặt</th>
                <th className={`${STICKY_TH} hidden whitespace-nowrap px-3 py-2.5 text-right font-medium md:table-cell`}>Chi tiết / Cập nhật</th>
              </tr>
            </thead>
            <tbody>
              {q.data.data.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-sm text-stone-500">
                    {ordersEmptyText(search, filtered)}
                  </td>
                </tr>
              ) : (
                q.data.data.map((o) => {
                  const isExpanded = expandedId === (o.id || o.code);
                  return (
                    <React.Fragment key={o.id || o.code}>
                      <tr
                        className="group cursor-pointer border-t border-stone-100 hover:bg-stone-50"
                        // Cả hàng bấm được (ô "Xem & Sửa" chỉ cao ~26px); đang bôi đen chữ để sao chép thì không tính là bấm mở. Bàn phím dùng nút "Xem & Sửa".
                        onClick={() => {
                          if (window.getSelection()?.toString()) return;
                          setExpandedId(isExpanded ? null : (o.id || o.code));
                        }}
                      >
                        <td className={`${STICKY_FIRST_TD} px-3 py-3`}>
                          <div className="flex items-center gap-1">
                            {bulkTargets.length > 0 && <OrderSelectBox order={{ id: o.id || o.code, code: o.code }} selection={bulk} />}
                            <div className="font-semibold text-stone-800">{o.code}</div>
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            <OrderGuestBadge order={o} />
                            {o.fulfiller === 'MERCHANT' && (
                              <ToneBadge tone="info" title={o.fulfillerStorefront?.title ?? undefined}>
                                Gian hàng tự giao
                              </ToneBadge>
                            )}
                            <RecyclingBadge order={o} />
                            <PancakeAttentionBadge order={o} />
                            <PaymentUnlinkedBadge order={o} />
                            <PancakeSyncBadge order={o} />
                          </div>
                          <div className="mt-1 space-y-1 md:hidden">
                            <OrderStatusBadge status={o.status} />
                            <div className="text-[11px] text-stone-500">
                              {formatDate(o.createdAt)} · {PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod}
                            </div>
                            {o.paymentStatus && <PaymentStatusShort order={o} />}
                            <OrderPaymentDeadline order={o} />
                            <OrderStuckLine order={o} />
                            <OrderCancellationLine order={o} />
                          </div>
                        </td>
                        <td className="min-w-[9rem] px-3 py-3">
                          <div className="font-medium text-stone-900">{o.user?.fullName ?? 'Khách lẻ'}</div>
                          {orderCustomerPhone(o) && <div className="text-xs text-stone-500">{orderCustomerPhone(o)}</div>}
                          <OrderRecipientLine order={o} />
                          <OrderNoteLine order={o} />
                        </td>
                        <td className="hidden min-w-[7rem] px-3 py-3 md:table-cell">
                          <div className="text-xs font-medium text-stone-700">
                            {PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod}
                          </div>
                          {o.paymentStatus && <PaymentStatusShort order={o} />}
                          <OrderPaymentDeadline order={o} />
                          {o.type === 'DEALER' && (
                            <div className="text-[11px] font-medium text-warning-fg">
                              Đại lý{o.dealerOnCredit === true ? ' · công nợ' : o.dealerOnCredit === false ? ' · trả trước' : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 font-semibold text-forest-700">{formatVnd(o.total)}</td>
                        <td className="hidden px-3 py-3 md:table-cell">
                          <OrderStatusBadge status={o.status} />
                          <OrderStuckLine order={o} />
                          <OrderCancellationLine order={o} />
                        </td>
                        <td className="hidden px-3 py-3 text-xs text-stone-500 md:table-cell">
                          {formatDate(o.createdAt)}
                        </td>
                        <td className="hidden px-3 py-3 text-right md:table-cell">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedId(isExpanded ? null : (o.id || o.code));
                            }}
                            className={`${BTN_SMALL} inline-flex items-center gap-1 whitespace-nowrap`}
                          >
                            {isExpanded ? 'Đóng' : 'Xem & Sửa'}
                            {isExpanded ? <ChevronUp className="h-3 w-3" aria-hidden /> : <ChevronDown className="h-3 w-3" aria-hidden />}
                          </button>
                          {o.deleteBlock !== undefined && (
                            <div className="mt-1 flex justify-end">
                              <OrderDeleteButton order={{ id: o.id || o.code, code: o.code, deleteBlock: o.deleteBlock, recentTransfer: o.recentTransfer }} onDelete={(list) => void del.ask(list)} busy={del.busy} />
                            </div>
                          )}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr ref={detailRowRef} className="border-t border-stone-100 bg-stone-50">
                          <td colSpan={7} className="px-4 py-3">
                            <OrderDetailBody o={o} isAdmin={isAdmin} canFinance={canFinance} canWarehouse={canWarehouse} onPaid={(message, alreadyPaid) => onPaid(o, message, alreadyPaid)} onOpenProfile={canViewProfile && o.user?.id ? () => setProfileId(o.user!.id) : undefined} canEditStaffNote={canViewProfile} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </ScrollRegion>
      )}

      {filterOpen && (
        <SideDrawer
          title="Lọc thêm"
          onClose={() => setFilterOpen(false)}
          footer={
            <div className="flex gap-2">
              {/* Luôn chiếm chỗ: hiện ra lúc ô gian hàng vừa áp (rời ô) sẽ đẩy nút "Xem" khỏi ngón tay đang bấm. */}
              <button type="button" onClick={clearDrawerFilters} disabled={drawerFilterCount === 0} className={`${BTN_SECONDARY} whitespace-nowrap`}>
                Xoá lọc
              </button>
              <button type="button" onClick={() => setFilterOpen(false)} className={`${BTN_PRIMARY} flex-1`}>
                Xem {q.data ? `${q.data.meta.total} ` : ''}đơn
              </button>
            </div>
          }
        >
          <OrderExtraFilters
            value={extra}
            referrerLabel={referrerLabel}
            flashOrders={opsCountsQ.data?.flashOrders}
            entrySources={opsCountsQ.data?.entrySources}
            onChange={(v, label) => {
              resetPaging();
              setExtra(v);
              if (label !== undefined && v.referrerUserId) setReferrerPick({ id: v.referrerUserId, label });
            }}
          >
            <FilterSelect
              label="Pancake"
              ariaLabel="Lọc đơn theo Pancake"
              value={pancake}
              options={[
                { k: '', label: 'Mọi đơn' },
                { k: 'attention', label: labelWithCount(PANCAKE_LABELS.attention, pancakeQ.data) },
                { k: 'unsynced', label: PANCAKE_LABELS.unsynced },
              ]}
              onChange={changePancake}
              hint={pancake && PANCAKE_HINTS[pancake]}
            />
            <FilterSelect
              label="Thu gom"
              ariaLabel="Lọc đơn theo thu gom"
              value={recycling}
              options={[
                { k: '', label: 'Mọi đơn' },
                { k: 'all', label: RECYCLING_LABELS.all },
                { k: 'attention', label: labelWithCount(RECYCLING_LABELS.attention, attentionQ.data) },
              ]}
              onChange={changeRecycling}
              hint={recycling && RECYCLING_HINTS[recycling]}
            />
            <InvoiceFilterSelect value={invoice} onChange={changeInvoice} />
            <FilterSelect
              label="Khách"
              ariaLabel="Lọc đơn khách vãng lai"
              value={extra.guest ?? ''}
              options={[
                { k: '', label: 'Mọi khách' },
                {
                  k: 'web',
                  label: labelWithCount('Khách vãng lai', opsCountsQ.data?.guestWeb, opsCountsQ.data?.guestWebUnmerged ? `, ${opsCountsQ.data.guestWebUnmerged} chưa gộp Zalo` : ''),
                },
              ]}
              onChange={(v) => {
                resetPaging();
                setExtra(v ? { ...extra, guest: v } : withoutExtra(extra, 'guest'));
              }}
            />
          </OrderExtraFilters>
        </SideDrawer>
      )}

      {narrow && expandedOrder && (
        <SideDrawer key={expandedOrder.id || expandedOrder.code} title={`Đơn ${expandedOrder.code}`} onClose={() => setExpandedId(null)}>
          {paidNote?.openedNextId === (expandedOrder.id || expandedOrder.code) && <PaidNote note={paidNote} suffix=" Đang mở đơn kế tiếp." className="mb-3" />}
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <OrderStatusBadge status={expandedOrder.status} />
            <span className="font-semibold text-forest-700">{formatVnd(expandedOrder.total)}</span>
            <span className="text-xs text-stone-500">
              {PAYMENT_METHOD_LABELS[expandedOrder.paymentMethod] ?? expandedOrder.paymentMethod} · {formatDateTime(expandedOrder.createdAt)}
            </span>
          </div>
          <OrderDetailBody o={expandedOrder} isAdmin={isAdmin} canFinance={canFinance} canWarehouse={canWarehouse} onPaid={(message, alreadyPaid) => onPaid(expandedOrder, message, alreadyPaid)} onOpenProfile={canViewProfile && expandedOrder.user?.id ? () => setProfileId(expandedOrder.user!.id) : undefined} canEditStaffNote={canViewProfile} />
        </SideDrawer>
      )}

      {profileId && (
        <UserDetailDrawer
          userId={profileId}
          isAdmin={isAdmin}
          onClose={() => setProfileId(null)}
          onOpenOrder={(code) => showOrders({ search: code })}
          onOpenUserOrders={(id, label) => showOrders({ userId: id, label })}
        />
      )}

      <AdminPagination
        page={page}
        totalPages={q.data ? totalPages : 1}
        total={q.data?.meta.total ?? 0}
        noun="đơn hàng"
        onPageChange={setPage}
        scrollTargetRef={narrow ? cardsTopRef : tableTopRef}
      />
      {bulkTargets.length > 0 && (
        <OrderBulkBar
          selection={bulk}
          targets={bulkTargets}
          pageOrders={(q.data?.data ?? []).map((o) => ({ id: o.id || o.code, code: o.code }))}
          onDelete={
            del.enabled
              ? () => {
                  const ready = (q.data?.data ?? []).filter((o) => o.deleteBlock === null && bulk.has(o.id || o.code));
                  void del.ask(
                    ready.map((o) => ({ id: o.id || o.code, code: o.code, recentTransfer: o.recentTransfer })),
                    bulk.size - ready.length,
                  );
                }
              : undefined
          }
          deletableCount={(q.data?.data ?? []).filter((o) => o.deleteBlock === null && bulk.has(o.id || o.code)).length}
        />
      )}
    </div>
  );
}

/** Ô gọn tình trạng thanh toán ở dòng đơn; "Đang hoàn tiền" tô cảnh báo vì tiền chưa về khách. */
function PaymentStatusShort({ order: o }: { order: AdminOrder }) {
  const pending = isRefundInProgress(o, o.customerRefunds);
  return (
    <div data-payment-short className={`text-[11px] ${pending ? 'font-medium text-warning-fg' : 'text-stone-500'}`}>
      {orderPaymentStatusShort(o, o.customerRefunds)}
    </div>
  );
}

/** Dòng "Khách: tên · SĐT" đầu chi tiết đơn; có `onOpenProfile` thì kèm nút mở hồ sơ khách (đơn, sổ ví, Điểm Xanh). */
function OrderCustomerLine({ order: o, onOpenProfile }: { order: AdminOrder; onOpenProfile?: () => void }) {
  if (!o.user) return null;
  return (
    <div data-order-customer className="flex flex-wrap items-center gap-x-2 text-xs text-stone-700">
      <span>
        <span className="font-semibold">Khách:</span> {o.user.fullName ?? 'Khách lẻ'}
        {o.user.phone ? ` · ${o.user.phone}` : ''}
      </span>
      {onOpenProfile && (
        <button type="button" onClick={onOpenProfile} className="min-h-[44px] font-semibold text-forest-700 underline-offset-2 hover:underline sm:min-h-0">
          Xem hồ sơ
        </button>
      )}
    </div>
  );
}

/** Ghi chú của khách hiện ngay ở danh sách cho đơn đang chờ đóng gói: người đóng gói không phải mở từng đơn. */
function OrderNoteLine({ order: o }: { order: AdminOrder }) {
  const note = o.note?.trim();
  // Đơn định kỳ được máy chủ ghi sẵn câu này: không phải lời khách.
  if (o.status !== 'CONFIRMED' || !note || note === SUBSCRIPTION_ORDER_NOTE) return null;
  return (
    <div data-order-note className="mt-0.5 whitespace-pre-line break-words text-xs font-medium text-stone-800">
      Khách ghi: {note}
    </div>
  );
}

/** Đơn quà/đặt hộ: người nhận khác chủ tài khoản — hiện ra để kết quả tìm theo tên người nhận không trông như khớp nhầm. */
function OrderRecipientLine({ order: o }: { order: AdminOrder }) {
  const recipient = o.shippingAddress?.recipient?.trim();
  if (!recipient || recipient === o.user?.fullName?.trim()) return null;
  const phone = o.shippingAddress?.phone?.trim();
  return (
    <div data-order-recipient className="mt-0.5 break-words text-[11px] text-stone-500">
      Nhận: {recipient}
      {phone ? ` · ${phone}` : ''}
    </div>
  );
}

interface PaidNoteState {
  code: string;
  remaining: number | null;
  /** Câu của máy chủ khi đơn đã được người khác ghi nhận trước: không nói như chính mình vừa ghi nhận. */
  message?: string;
  /** Điện thoại, đang làm hàng đợi: id đơn ngăn kéo vừa nhảy sang, để ngăn kéo đó nhắc kết quả đơn trước. */
  openedNextId?: string;
}

function PaidNote({ note, onDismiss, suffix = '', className = '' }: { note: PaidNoteState; onDismiss?: () => void; suffix?: string; className?: string }) {
  return (
    <p role="status" className={`flex flex-wrap items-center gap-2 rounded-control bg-success-bg px-3 py-2 text-sm text-success-fg ${className}`}>
      <span>
        {note.message ?? `Đã ghi nhận đơn ${note.code}.`}
        {note.remaining === null ? '' : note.remaining === 0 ? ' Không còn đơn chờ.' : ` Còn ${note.remaining} đơn chờ.`}
        {suffix}
      </span>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className={BTN_SMALL}>
          Ẩn
        </button>
      )}
    </p>
  );
}

/** Chi tiết + thao tác một đơn — mở rộng trong bảng trên máy tính, trong ngăn kéo trên điện thoại. */
function OrderDetailBody({
  o,
  isAdmin,
  canFinance,
  canWarehouse,
  onPaid,
  onOpenProfile,
  canEditStaffNote = false,
}: {
  o: AdminOrder;
  isAdmin: boolean;
  canFinance: boolean;
  canWarehouse: boolean;
  /** Xác nhận tiền xong: danh sách giữ câu báo và (điện thoại, đang làm hàng đợi) mở đơn kế tiếp. */
  onPaid?: (message: string, alreadyPaid: boolean) => void;
  /** Có thì dòng "Khách" có nút "Xem hồ sơ" (chỉ ADMIN và nhân viên CSKH được xem hồ sơ khách). */
  onOpenProfile?: () => void;
  /** ADMIN và nhân viên CSKH sửa được ghi chú nội bộ cho kho (người xem khác chỉ đọc). */
  canEditStaffNote?: boolean;
}) {
  return (
    <div className="space-y-3">
      <OrderCustomerLine order={o} onOpenProfile={onOpenProfile} />
      {o.entrySourceLabel && (
        <p data-order-entry-source className="break-words text-xs text-stone-700">
          <span className="font-semibold">Nguồn:</span> {o.entrySourceLabel}
          {o.firstTouchCampaign ? ` · ${o.firstTouchCampaign}` : ''}
        </p>
      )}
      <OrderPaymentSummary order={o} isAdmin={isAdmin} />
      <PaymentUnlinkedPanel order={o} isAdmin={isAdmin} canFinance={canFinance} />
      {canWarehouse && <PancakeAttentionPanel order={o} />}
      {canWarehouse && <PancakeSyncPanel order={o} />}

      {/* Order items */}
      <div>
        <div className="text-xs font-semibold uppercase text-stone-500">Sản phẩm trong đơn:</div>
        {o.items && o.items.length > 0 ? (
          <div className="mt-1 divide-y divide-stone-200 rounded-control border border-stone-200 bg-stone-0">
            {o.items.map((it) => (
              <div key={it.id} className="flex items-center justify-between px-3 py-2 text-xs">
                <div>
                  <span className="font-medium text-stone-800">{it.productName}</span>
                  {variationLabel(it.variationName, 1, it.productName) && <span className="text-stone-500"> ({variationLabel(it.variationName, 1, it.productName)})</span>}
                  {!!it.backorderedQty && (
                    <span className="ml-2 rounded-full bg-warning-bg px-2 py-0.5 text-[10px] font-semibold text-warning-fg">
                      Đặt trước {it.backorderedQty}
                    </span>
                  )}
                </div>
                <div className="text-right">
                  <span className="text-stone-500">{it.quantity} x {formatVnd(it.unitPrice)}</span>
                  <span className="ml-3 font-semibold text-stone-800">{formatVnd(it.total)}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-stone-500">Không có danh sách sản phẩm chi tiết.</p>
        )}
      </div>

      {canFinance ? <OrderInvoiceBreakdown order={o} /> : <OrderMoneySummary order={o} />}

      <OrderShippingAddress order={o} />

      {o.note && (
        <div className="text-xs text-stone-600">
          <span className="font-semibold">Ghi chú từ khách:</span> {o.note}
        </div>
      )}

      <OrderStaffNotePanel order={o} canEdit={canEditStaffNote} />

      {(o.shippingCode || o.shippingStatus) && !o.hasRecyclingPickup && (
        <div className="text-xs text-stone-600">
          <span className="font-semibold">Vận chuyển:</span> {o.shippingPartner ?? ''} {o.shippingCode ?? ''}
          {o.shippingStatus ? ` · ${shippingStatusLabel(o.shippingStatus)}` : ''}
        </div>
      )}

      {canFinance && <OrderInvoicePanel order={o} />}
      {isAdmin && <OrderReferralPanel order={o} />}

      {canWarehouse && <RecyclingPanel order={o} />}

      {/* Đơn đại lý trả trước chờ chuyển khoản: admin xác nhận đã nhận tiền (tự ẩn khi không đủ điều kiện). */}
      {canFinance && <DealerPaymentPanel order={o} />}

      {/* Sổ công nợ đại lý (mọi đơn ĐẠI LÝ, không riêng đơn ghi công nợ) — A5-09. */}
      {canFinance && <DealerCreditPanel order={o} />}

      {/* Nút trạng thái + "Đã nhận tiền" theo allowedTransitions/canConfirmPayment của API (C-024). */}
      <OrderStatusActions order={o} canConfirmPayment={canFinance} canResync={isAdmin} canRecordLate={isAdmin} onPaid={onPaid} />

      <OrderStatusHistory order={o} />
      <OrderZaloMessages order={o} />
    </div>
  );
}
