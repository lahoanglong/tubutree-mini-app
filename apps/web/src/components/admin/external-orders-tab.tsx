'use client';

import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { readSearchFor, readUrlChoice, readUrlParam, urlSearchValue, useSearchPersistence, useUrlParams } from '@/lib/admin-url-filters';
import {
  getExternalOrder,
  listExternalOrders,
  listExternalOrderSources,
  listExternalStalls,
  nextPageParam,
  type ExternalStalledKind,
  type ExternalOrder,
  type ExternalOrderSource,
  type ExternalOrderSourceRow,
  type ExternalOrderStatus,
} from '@/lib/admin-client';
import { formatDateTime } from '@/lib/format-date';
import { formatVnd } from '@/lib/shop-client';
import { HelpButton } from './help-button';
import { useDebounced } from './search-picker';
import { BTN_SECONDARY, BTN_XS_SECONDARY, DlRow, FIELD_XS, ScrollRegion, ToneBadge, LoadError, ListSkeleton } from './ui';

const SOURCE_LABEL: Record<ExternalOrderSource, string> = {
  MARKETPLACE: 'Đơn sàn',
  CHAT: 'Chat / điện thoại',
  UNKNOWN: 'Chưa biết nguồn',
};

const STATUS_LABEL: Record<ExternalOrderStatus, string> = {
  OPEN: 'Chưa giao xong',
  DELIVERED: 'Đã giao',
  RETURNING: 'Đang hoàn',
  RETURNED: 'Đã hoàn',
  CANCELLED: 'Đã huỷ',
  PARTIAL_RETURN: 'Hoàn một phần',
  DELETED: 'Đã xoá',
};

const STATUS_TONE: Record<ExternalOrderStatus, 'neutral' | 'success' | 'warning' | 'danger'> = {
  OPEN: 'neutral',
  DELIVERED: 'success',
  RETURNING: 'warning',
  RETURNED: 'danger',
  CANCELLED: 'danger',
  PARTIAL_RETURN: 'warning',
  DELETED: 'danger',
};

const kindLabel = (kind: ExternalOrderSource | 'APP', channel: string | null) =>
  kind === 'MARKETPLACE' && channel ? `Đơn sàn · ${channel}` : kind === 'APP' ? 'Đơn app' : SOURCE_LABEL[kind];

/**
 * Đơn Pancake không đặt trong app (đơn sàn Shopee/Lazada/TikTok, đơn chat/điện thoại), chỉ xem. Chưa cộng điểm cho đơn nào.
 * Bảng "Nguồn đã thấy" cho chủ shop biết khoá nguồn nào đang rơi vào "Chưa biết" để điền `pancake.order_source_map` ở tab Cấu hình.
 */
export function ExternalOrdersTab({ isAdmin, ownerId }: { isAdmin: boolean; ownerId?: string }) {
  const [typed, setTyped] = useState(() => readSearchFor('externalOrders', ownerId));
  const [source, setSource] = useState(() => readUrlChoice<ExternalOrderSource | ''>('source', Object.keys(SOURCE_LABEL) as ExternalOrderSource[], ''));
  const [status, setStatus] = useState(() => readUrlChoice<ExternalOrderStatus | ''>('status', Object.keys(STATUS_LABEL) as ExternalOrderStatus[], ''));
  const [shop, setShop] = useState(() => (readUrlParam('shop') ?? '').slice(0, 200));
  const [stalled, setStalled] = useState(() => readUrlChoice<ExternalStalledKind | ''>('stalled', ['OPEN', 'RETURNING'], ''));
  // Đọc trước khi useUrlParams viết lại URL.
  const [toSources] = useState(() => readUrlParam('xem') === 'nguon');
  const debounced = useDebounced(typed.trim(), 300);
  // Xoá ô tìm thì có hiệu lực ngay: chờ 300 ms là lượt gọi đầu sau khi chọn gian còn mang chữ tìm cũ.
  const q = typed.trim() ? debounced : '';
  const listRef = useRef<HTMLDivElement>(null);
  useSearchPersistence('externalOrders', q);
  useUrlParams({ q: urlSearchValue(q), source, status, shop, stalled });
  // Số trên ô phải bằng số đơn trong danh sách, nên chọn gian thì bỏ các bộ lọc khác.
  const pickStall = (nextShop: string, nextStalled: ExternalStalledKind | '') => {
    setShop(nextShop);
    setStalled(nextStalled);
    if (!nextShop) return;
    setTyped('');
    setSource('');
    setStatus('');
    // Danh sách nằm dưới các gian: không cuộn tới thì trên điện thoại chỉ thấy ô đổi màu.
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    listRef.current?.scrollIntoView?.({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
  };
  const orders = useInfiniteQuery({
    queryKey: ['admin-external-orders', q, source, status, shop, stalled],
    queryFn: ({ pageParam }) =>
      listExternalOrders(
        { q: q || undefined, source: source || undefined, status: status || undefined, sourceKey: shop || undefined, stalled: stalled || undefined },
        pageParam,
      ),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const rows = orders.data?.pages.flatMap((p) => p.data) ?? [];
  const total = orders.data?.pages[0]?.meta.total;
  const filtered = Boolean(q || source || status || shop || stalled);

  return (
    <div className="flex flex-col gap-2 sm:gap-3">
      {/* Điện thoại: nút "Đổi mục" ngay trên đã ghi tên màn, tiêu đề chỉ còn cho trình đọc màn hình. */}
      <h2 className="sr-only font-display text-lg font-semibold text-stone-900 sm:not-sr-only">Đơn ngoài app</h2>
      <StallsPanel shop={shop} stalled={stalled} onPick={pickStall} />
      <div ref={listRef} className="flex scroll-mt-32 flex-wrap items-center gap-2 lg:scroll-mt-4">
        <input
          type="search"
          aria-label="Tìm đơn ngoài app"
          placeholder="Mã vận đơn, mã đơn sàn, mã đơn Pancake hoặc SĐT đầy đủ"
          maxLength={100}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className={`${FIELD_XS} min-w-[14rem] flex-1`}
        />
        <HelpButton>
          Đơn Pancake không đặt trong Mini App/Web (đơn sàn, đơn chat, đơn gọi điện). Chỉ để xem và tra cứu, chưa cộng điểm cho khách. SĐT khách luôn được
          che.
        </HelpButton>
        <select aria-label="Lọc theo nguồn" value={source} onChange={(e) => setSource(e.target.value as ExternalOrderSource | '')} className={`${FIELD_XS} min-w-[7.5rem] flex-1 sm:flex-none`}>
          <option value="">Mọi nguồn</option>
          {(Object.keys(SOURCE_LABEL) as ExternalOrderSource[]).map((s) => (
            <option key={s} value={s}>{SOURCE_LABEL[s]}</option>
          ))}
        </select>
        <select aria-label="Lọc theo trạng thái" value={status} onChange={(e) => setStatus(e.target.value as ExternalOrderStatus | '')} className={`${FIELD_XS} min-w-[7.5rem] flex-1 sm:flex-none`}>
          <option value="">Mọi trạng thái</option>
          {(Object.keys(STATUS_LABEL) as ExternalOrderStatus[]).map((s) => (
            <option key={s} value={s}>{STATUS_LABEL[s]}</option>
          ))}
        </select>
        {total !== undefined && <span className="text-xs text-stone-600">{total} đơn</span>}
        {(shop || stalled) && (
          <button type="button" onClick={() => pickStall('', '')} className={BTN_XS_SECONDARY}>Bỏ lọc gian</button>
        )}
      </div>
      {orders.isLoading && <ListSkeleton label="Đang tải đơn từ nguồn ngoài" rows={4} className="h-16" />}
      {orders.isError && <LoadError onRetry={() => void orders.refetch()} retrying={orders.isFetching}>Không tải được đơn ngoài app.</LoadError>}
      {orders.isSuccess && rows.length === 0 && (
        <p className="text-sm text-stone-500">{filtered ? 'Không có đơn nào khớp bộ lọc.' : 'Chưa nhận được đơn ngoài app nào từ Pancake.'}</p>
      )}
      <ul className="space-y-2">
        {rows.map((o) => <OrderRow key={o.id} order={o} isAdmin={isAdmin} />)}
      </ul>
      {orders.hasNextPage && (
        <div className="text-center">
          <button type="button" onClick={() => void orders.fetchNextPage()} disabled={orders.isFetchingNextPage} className={BTN_SECONDARY}>
            {orders.isFetchingNextPage ? 'Đang tải…' : 'Tải thêm'}
          </button>
        </div>
      )}
      <SourcesTable focus={toSources} />
    </div>
  );
}

/** Gian im bất thường và đơn đứng yên, đếm theo gian; bấm một ô để lọc danh sách, bấm lại để bỏ. Không có gì cần xem thì ẩn. */
function StallsPanel({ shop, stalled, onPick }: { shop: string; stalled: ExternalStalledKind | ''; onPick: (shop: string, stalled: ExternalStalledKind | '') => void }) {
  const stalls = useQuery({ queryKey: ['admin-external-stalls'], queryFn: listExternalStalls });
  const d = stalls.data;
  if (stalls.isError && !d) {
    return <LoadError onRetry={() => void stalls.refetch()} retrying={stalls.isFetching}>Không kiểm được gian im và đơn đứng yên.</LoadError>;
  }
  if (!d || d.shops.length === 0) return null;
  return (
    <section aria-label="Gian cần xem" data-stalls className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-sm font-semibold text-stone-900">Gian cần xem</h3>
        <p className="text-xs text-stone-500">Đơn chưa giao quá {d.openDays} ngày, đơn hoàn đứng yên quá {d.returningDays} ngày.</p>
      </div>
      <ul className="divide-y divide-stone-200 rounded-card border border-stone-200 bg-stone-0 px-3">
        {d.shops.map((s) => {
          const chips: { kind: ExternalStalledKind | ''; text: string }[] = [];
          if (s.silentDays !== null) chips.push({ kind: '', text: `${s.silentDays} ngày không có đơn` });
          if (s.open > 0) chips.push({ kind: 'OPEN', text: `${s.open} chưa giao` });
          if (s.returning > 0) chips.push({ kind: 'RETURNING', text: `${s.returning} hoàn đứng yên` });
          return (
            <li key={s.sourceKey} data-stall-shop className="py-2">
              <div role="group" aria-label={s.label} className="flex flex-wrap items-center gap-2">
                <span data-stall-label className="w-full break-all text-sm font-medium text-stone-900 sm:w-44">{s.label}</span>
                {chips.map((c) => {
                  const on = shop === s.sourceKey && stalled === c.kind;
                  return (
                    <button
                      key={c.kind}
                      type="button"
                      aria-pressed={on}
                      onClick={() => (on ? onPick('', '') : onPick(s.sourceKey, c.kind))}
                      className={`min-h-[44px] rounded-control border px-3 py-1 text-xs font-medium tabular-nums sm:min-h-0 ${
                        on ? 'border-forest-600 bg-forest-50 text-stone-900' : `border-stone-450 bg-stone-0 hover:bg-stone-50 ${c.kind === '' ? 'text-danger-fg' : 'text-stone-700'}`
                      }`}
                    >
                      {c.text}
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SourcesTable({ focus }: { focus: boolean }) {
  const sources = useQuery({ queryKey: ['admin-external-order-sources'], queryFn: listExternalOrderSources });
  const rows: ExternalOrderSourceRow[] = sources.data?.sources ?? [];
  const ref = useRef<HTMLElement>(null);
  const hasRows = rows.length > 0;
  useEffect(() => {
    if (focus && hasRows) ref.current?.scrollIntoView?.({ block: 'start' });
  }, [focus, hasRows]);
  return (
    <section ref={ref} aria-label="Nguồn đã thấy" className="scroll-mt-32 space-y-2 lg:scroll-mt-4">
      <h3 className="text-sm font-semibold text-stone-900">Nguồn đã thấy</h3>
      {sources.isError && <LoadError onRetry={() => void sources.refetch()} retrying={sources.isFetching}>Không tải được bảng nguồn đã thấy.</LoadError>}
      {sources.isSuccess && rows.length === 0 && <p className="text-sm text-stone-500">Chưa thấy nguồn nào.</p>}
      {rows.length > 0 && (
        <ScrollRegion label="Bảng nguồn đã thấy">
          <table className="w-full min-w-[34rem] text-left text-xs">
            <thead className="text-stone-500">
              <tr>
                <th className="py-1 pr-3 font-medium">Nguồn đơn (kênh, tài khoản, mã sàn)</th>
                <th className="py-1 pr-3 font-medium">Số đơn</th>
                <th className="py-1 pr-3 font-medium">Đang xếp loại</th>
                <th className="py-1 font-medium">Thấy lần cuối</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.sourceKey} data-source-key className="border-t border-stone-200 align-top">
                  <td className="break-all py-1.5 pr-3 font-mono text-stone-900">{r.sourceKey}</td>
                  <td className="py-1.5 pr-3 text-stone-700">{r.total}</td>
                  <td className="py-1.5 pr-3">
                    <ToneBadge tone={r.currentKind === 'UNKNOWN' ? 'warning' : 'info'} wrap>
                      {kindLabel(r.currentKind, r.currentChannel)}
                    </ToneBadge>
                  </td>
                  <td className="py-1.5 text-stone-600">{r.lastSeenAt ? formatDateTime(r.lastSeenAt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
      {sources.data?.truncated && <p className="text-xs text-stone-500">Chỉ hiện các nguồn nhiều đơn nhất.</p>}
    </section>
  );
}

function OrderRow({ order: o, isAdmin }: { order: ExternalOrder; isAdmin: boolean }) {
  const [showRaw, setShowRaw] = useState(false);
  const detail = useQuery({ queryKey: ['admin-external-order', o.id], queryFn: () => getExternalOrder(o.id), enabled: showRaw });
  return (
    <li data-external-order className="rounded-card border border-stone-200 bg-stone-0 p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="min-w-0 break-all font-mono text-xs font-medium text-stone-900">{o.trackingCode ?? `#${o.pancakeOrderId}`}</span>
        <span className="flex shrink-0 flex-wrap gap-1">
          <ToneBadge tone="info">{kindLabel(o.source, o.channel)}</ToneBadge>
          <ToneBadge tone={STATUS_TONE[o.status]}>{STATUS_LABEL[o.status]}</ToneBadge>
        </span>
      </div>
      <dl className="mt-1 grid grid-cols-1 gap-x-4 gap-y-0.5 text-xs text-stone-600 sm:grid-cols-2">
        <DlRow label="Đơn Pancake"><span className="font-mono">#{o.pancakeOrderId}</span></DlRow>
        {o.marketplaceOrderSn && <DlRow label="Mã đơn sàn"><span className="font-mono">{o.marketplaceOrderSn}</span></DlRow>}
        <DlRow label="SĐT">{o.phone ?? 'không có hoặc bị che'}</DlRow>
        <DlRow label="Tiền hàng">{o.goodsValue === null ? 'chưa tính được' : formatVnd(o.goodsValue)}</DlRow>
        {o.pancakeInsertedAt && <DlRow label="Đặt lúc">{formatDateTime(o.pancakeInsertedAt)}</DlRow>}
        <DlRow label="Giao lúc">{o.deliveredAt ? formatDateTime(o.deliveredAt) : '—'}</DlRow>
        <DlRow label="Pancake cập nhật">{o.pancakeUpdatedAt ? formatDateTime(o.pancakeUpdatedAt) : '—'}</DlRow>
        <DlRow label="Nguồn đơn" className="break-all sm:col-span-2"><span className="font-mono">{o.sourceKey}</span></DlRow>
      </dl>
      {isAdmin && (
        <div className="mt-2">
          <button type="button" onClick={() => setShowRaw((v) => !v)} className={BTN_XS_SECONDARY}>
            {showRaw ? 'Ẩn dữ liệu gốc Pancake' : 'Xem dữ liệu gốc Pancake'}
          </button>
          {showRaw && detail.isLoading && <p className="mt-1 text-xs text-stone-500">Đang tải…</p>}
          {showRaw && detail.isError && (
            <LoadError onRetry={() => void detail.refetch()} retrying={detail.isFetching}>
              Không tải được payload.
            </LoadError>
          )}
          {showRaw && detail.data && (
            <pre data-raw-payload className="mt-1 max-h-80 overflow-auto rounded-control bg-stone-100 p-2 text-xs text-stone-800">
              {JSON.stringify(detail.data.lastPayload ?? null, null, 2)}
            </pre>
          )}
        </div>
      )}
    </li>
  );
}
