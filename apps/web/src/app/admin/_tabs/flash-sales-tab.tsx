'use client';

import { useState } from 'react';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { formatVnd } from '@/lib/shop-client';
import {
  listFlashSalesPage,
  getFlashSale,
  createFlashSale,
  updateFlashSale,
  addFlashSaleItem,
  deleteFlashSale,
  deleteFlashSaleItem,
  type AdminFlashSaleSummary,
} from '@/lib/admin-client';
import { FlashItemOrder } from '@/components/admin/flash-item-order';
import { FlashSlotGenerator } from '@/components/admin/flash-slot-generator';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { VnDateTimeInput } from '@/components/admin/vn-date-input';
import { ProductPicker, useVariationLabels } from '@/components/admin/product-picker';
import type { PickedItem } from '@/components/admin/search-picker';
import {
  BTN_DANGER_OUTLINE,
  BTN_LINK_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  chipClass,
  FIELD_CLASS,
  ListSkeleton,
  LoadError,
  Field,
  TOUCH_H,
  ToneBadge,
} from '@/components/admin/ui';
import { vnLocalToIso, isoToVnLocal } from '@/lib/admin-campaign-form';
import { FLASH_SALE_PAGE_SIZE, flashSaleState, flashWindowOrderError, type FlashSaleFilter, type FlashSaleState } from '@/lib/admin-flash-sale';
import { formatDateTime } from '@/lib/format-date';
import { actionErrorText } from '@/lib/admin-error-text';
import { hasVisibleText } from '@/lib/admin-visible-text';
import { vndNum } from '@/lib/vnd-amount';
import { CARD_CLASS, LoadMoreButton, Empty, LIST_ITEM_CLASS } from './shared';

export function FlashSalesTab() {
  const qc = useQueryClient();
  const [saleFilter, setSaleFilter] = useState<FlashSaleFilter>('open');
  // Phân trang keyset ở API: lọc theo trạng thái và "Tải thêm" đều chạy phía máy chủ, danh sách không kèm item.
  const q = useInfiniteQuery({
    queryKey: ['admin-flash-sales', 'list', saleFilter],
    queryFn: ({ pageParam }) => listFlashSalesPage({ status: saleFilter, cursor: pageParam, take: FLASH_SALE_PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const sales = q.data?.pages.flatMap((p) => p.items) ?? [];
  const [f, setF] = useState({ title: '', startAt: '', endAt: '' });
  const [startPending, setStartPending] = useState(false);
  const [endPending, setEndPending] = useState(false);
  const windowError = flashWindowOrderError(f.startAt, f.endAt);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const create = useMutation({
    mutationFn: () =>
      createFlashSale({
        title: f.title.trim(),
        startAt: vnLocalToIso(f.startAt) ?? invalidVnTime(),
        endAt: vnLocalToIso(f.endAt) ?? invalidVnTime(),
      }),
    onSuccess: () => {
      setF({ title: '', startAt: '', endAt: '' });
      setMsg({ ok: true, text: 'Đã tạo đợt giờ vàng!' });
      void qc.invalidateQueries({ queryKey: ['admin-flash-sales'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className="space-y-4">
      <div className={CARD_CLASS}>
        <h2 className="mb-2 font-display text-sm font-semibold text-stone-900">Tạo đợt giờ vàng</h2>
        <div className="flex flex-wrap items-end gap-2">
          <div className="grow basis-full sm:basis-48">
            <Field label="Tên đợt">
              <input
                placeholder="vd Giờ vàng cuối tuần"
                maxLength={200}
                value={f.title}
                onChange={(e) => setF({ ...f, title: e.target.value })}
                className={`${field} w-full`}
              />
            </Field>
          </div>
          <Field label="Bắt đầu lúc">
            <VnDateTimeInput ariaLabel="Giờ vàng bắt đầu lúc" value={f.startAt} onChange={(v) => setF({ ...f, startAt: v })} onPendingChange={setStartPending} className={field} />
          </Field>
          <Field label="Kết thúc lúc">
            <VnDateTimeInput ariaLabel="Giờ vàng kết thúc lúc" value={f.endAt} onChange={(v) => setF({ ...f, endAt: v })} onPendingChange={setEndPending} className={field} />
          </Field>
          <button
            onClick={() => { setMsg(null); create.mutate(); }}
            disabled={!hasVisibleText(f.title) || !f.startAt || !f.endAt || !!windowError || startPending || endPending || create.isPending}
            className={BTN_PRIMARY}
          >
            {create.isPending ? 'Đang tạo…' : 'Tạo đợt'}
          </button>
        </div>
        {windowError && <p aria-live="polite" className="mt-2 text-sm text-danger-fg">{windowError}</p>}
        {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</p>}
      </div>

      <div className={CARD_CLASS}>
        <h2 className="mb-2 font-display text-sm font-semibold text-stone-900">Khung giờ mặc định</h2>
        <FlashSlotGenerator onDone={() => void qc.invalidateQueries({ queryKey: ['admin-flash-sales'] })} />
      </div>

      <div className="space-y-3">
        {q.isError && !q.data && <LoadError message="Không tải được danh sách đợt giờ vàng." onRetry={() => q.refetch()} />}
        <div className="flex flex-wrap gap-1" role="group" aria-label="Lọc đợt giờ vàng">
          {FLASH_SALE_FILTERS.map((x) => (
            <button key={x.k} type="button" aria-pressed={saleFilter === x.k} onClick={() => setSaleFilter(x.k)} className={chipClass(saleFilter === x.k)}>
              {x.label}
            </button>
          ))}
        </div>
        {sales.map((s) => <FlashSaleRow key={s.id} sale={s} />)}
        {q.isLoading && <ListSkeleton label="Đang tải danh sách đợt giờ vàng" rows={3} className="h-24" />}
        <LoadMoreButton hasMore={!!q.hasNextPage} loading={q.isFetchingNextPage} error={q.isFetchNextPageError} onClick={() => q.fetchNextPage()} />
        {q.data && sales.length === 0 && (
          <Empty>
            {saleFilter === 'ended'
              ? 'Chưa có đợt nào đã kết thúc.'
              : saleFilter === 'open'
                ? 'Không có đợt nào chưa kết thúc. Tạo đợt mới ở trên.'
                : 'Chưa có đợt giờ vàng nào. Tạo đợt đầu tiên ở trên.'}
          </Empty>
        )}
      </div>
    </div>
  );
}

const invalidVnTime = (): never => {
  throw new Error('Giờ nhập chưa hợp lệ.');
};

const FLASH_SALE_FILTERS: { k: FlashSaleFilter; label: string }[] = [
  { k: 'open', label: 'Chưa kết thúc' },
  { k: 'ended', label: 'Đã kết thúc' },
  { k: 'all', label: 'Tất cả' },
];
const FLASH_SALE_STATE: Record<FlashSaleState, { label: string; tone: 'success' | 'info' | 'neutral' | 'warning' }> = {
  live: { label: 'Đang chạy', tone: 'success' },
  scheduled: { label: 'Sắp chạy', tone: 'info' },
  ended: { label: 'Đã kết thúc', tone: 'neutral' },
  off: { label: 'Đang tắt', tone: 'warning' },
};

const EMPTY_ITEM = { variationId: '', flashPrice: '', quota: '', perUserLimit: '' };

function FlashSaleRow({ sale }: { sale: AdminFlashSaleSummary }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-flash-sales'] });
  const [rowErr, setRowErr] = useState<string | null>(null);
  const toggleActive = useMutation({
    mutationFn: () => updateFlashSale(sale.id, { isActive: !sale.isActive }),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: (e) => setRowErr(actionErrorText(e)),
  });
  const notStarted = new Date(sale.startAt).getTime() > Date.now();
  const state = flashSaleState(sale);
  const ended = state === 'ended';
  const delSale = useMutation({
    mutationFn: () => deleteFlashSale(sale.id),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: (e) => setRowErr(actionErrorText(e)),
  });
  // Tắt đợt đang bật làm giá sale biến mất với khách ngay (kể cả đợt đang chạy), nên hỏi trước; bật lại thì chạy luôn.
  const askToggleActive = async () => {
    if (sale.isActive) {
      const ok = await confirm({
        title: 'Tắt đợt giờ vàng',
        message: `Tắt "${sale.title}"? Giá giờ vàng biến mất với khách ngay; bật lại sau là được.`,
        confirmLabel: 'Tắt đợt',
        cancelLabel: 'Giữ nguyên',
        tone: 'danger',
      });
      if (!ok) return;
    }
    toggleActive.mutate();
  };
  const askDeleteSale = async () => {
    const ok = await confirm({
      title: 'Xoá đợt giờ vàng',
      message: `Xoá "${sale.title}"? Mọi sản phẩm và lượt nhắc trong đợt sẽ bị xoá theo, không hoàn tác được.`,
      confirmLabel: 'Xoá đợt',
      cancelLabel: 'Giữ lại',
      tone: 'danger',
    });
    if (ok) delSale.mutate();
  };

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ title: '', startAt: '', endAt: '' });
  const [draftStartPending, setDraftStartPending] = useState(false);
  const [draftEndPending, setDraftEndPending] = useState(false);
  const startEdit = () => {
    setDraft({ title: sale.title, startAt: isoToVnLocal(sale.startAt), endAt: isoToVnLocal(sale.endAt) });
    setRowErr(null);
    setEditing(true);
  };
  const original = { title: sale.title, startAt: isoToVnLocal(sale.startAt), endAt: isoToVnLocal(sale.endAt) };
  const changed = draft.title !== original.title || draft.startAt !== original.startAt || draft.endAt !== original.endAt;
  const draftWindowError = flashWindowOrderError(draft.startAt, draft.endAt);
  const saveEdit = useMutation({
    mutationFn: () =>
      updateFlashSale(sale.id, {
        ...(draft.title !== original.title ? { title: draft.title.trim() } : {}),
        ...(draft.startAt !== original.startAt ? { startAt: vnLocalToIso(draft.startAt) ?? invalidVnTime() } : {}),
        ...(draft.endAt !== original.endAt ? { endAt: vnLocalToIso(draft.endAt) ?? invalidVnTime() } : {}),
      }),
    onSuccess: () => { setRowErr(null); setEditing(false); refresh(); },
    onError: (e) => setRowErr(actionErrorText(e)),
  });

  const [open, setOpen] = useState(false);

  const fmt = formatDateTime;
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className={CARD_CLASS} data-flash-sale-row>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 font-medium text-stone-900">
            {sale.title}
            <ToneBadge tone={FLASH_SALE_STATE[state].tone}>{FLASH_SALE_STATE[state].label}</ToneBadge>
          </div>
          <div className="break-words text-xs text-stone-500">{fmt(sale.startAt)} → {fmt(sale.endAt)}</div>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <button onClick={() => (editing ? setEditing(false) : startEdit())} className={BTN_SECONDARY}>
            Sửa đợt
          </button>
          <button onClick={() => void askToggleActive()} disabled={toggleActive.isPending} className={BTN_SECONDARY}>
            {sale.isActive ? 'Tắt' : 'Bật'}
          </button>
          {notStarted && (
            <button onClick={() => void askDeleteSale()} disabled={delSale.isPending} className={BTN_DANGER_OUTLINE}>
              Xoá đợt
            </button>
          )}
        </div>
      </div>
      {editing && (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-control border border-stone-200 bg-stone-50 p-3">
          <div className="grow basis-full sm:basis-48">
            <Field label="Tên đợt (sửa)">
              <input maxLength={200} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={`${field} w-full`} />
            </Field>
          </div>
          <Field label="Bắt đầu lúc (sửa)">
            <VnDateTimeInput
              ariaLabel="Giờ vàng bắt đầu lúc (sửa)"
              value={draft.startAt}
              onChange={(v) => setDraft({ ...draft, startAt: v })}
              onPendingChange={setDraftStartPending}
              disabled={!notStarted}
              className={`${field} disabled:cursor-not-allowed disabled:opacity-60`}
            />
          </Field>
          <Field label="Kết thúc lúc (sửa)">
            <VnDateTimeInput ariaLabel="Giờ vàng kết thúc lúc (sửa)" value={draft.endAt} onChange={(v) => setDraft({ ...draft, endAt: v })} onPendingChange={setDraftEndPending} className={field} />
          </Field>
          <button
            onClick={() => saveEdit.mutate()}
            disabled={!changed || !draft.title.trim() || !draft.startAt || !draft.endAt || !!draftWindowError || draftStartPending || draftEndPending || saveEdit.isPending}
            className={BTN_PRIMARY}
          >
            {saveEdit.isPending ? 'Đang lưu…' : 'Lưu thay đổi'}
          </button>
          <button onClick={() => setEditing(false)} className={BTN_SECONDARY}>
            Huỷ sửa
          </button>
          {draftWindowError && <p aria-live="polite" className="basis-full text-sm text-danger-fg">{draftWindowError}</p>}
          {!notStarted && (
            <p className="basis-full text-xs text-stone-600">
              Đợt đã bắt đầu: không đổi được giờ bắt đầu (khách đã thấy giá). Chỉ sửa được tên, giờ kết thúc hoặc tắt đợt.
            </p>
          )}
        </div>
      )}
      {rowErr && <p className="mt-1 text-sm text-danger-fg">{rowErr}</p>}

      <div className="mt-3 border-t border-stone-200 pt-3">
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={BTN_SECONDARY}>
          {open ? 'Ẩn sản phẩm' : `Xem sản phẩm (${sale.itemCount})`}
        </button>
        {open && <FlashSaleItemsPanel sale={sale} ended={ended} />}
      </div>
      {dialog}
    </div>
  );
}

function FlashSaleItemsPanel({ sale, ended }: { sale: AdminFlashSaleSummary; ended: boolean }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  // Item chỉ tải khi mở đợt; làm mới cả danh sách (số item) lẫn chi tiết sau mỗi thay đổi.
  const detail = useQuery({ queryKey: ['admin-flash-sales', 'detail', sale.id], queryFn: () => getFlashSale(sale.id) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-flash-sales'] });
  const items = detail.data?.items ?? [];
  const [rowErr, setRowErr] = useState<string | null>(null);
  const delItem = useMutation({
    mutationFn: (itemId: string) => deleteFlashSaleItem(itemId),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: (e) => setRowErr(actionErrorText(e)),
  });
  const [item, setItem] = useState(EMPTY_ITEM);
  const [pickedVariation, setPickedVariation] = useState<PickedItem | null>(null);
  const [itemErr, setItemErr] = useState<string | null>(null);
  const variationLabels = useVariationLabels(items.map((it) => it.variationId));
  const addItem = useMutation({
    mutationFn: () =>
      addFlashSaleItem(sale.id, {
        variationId: item.variationId.trim(),
        flashPrice: vndNum(item.flashPrice),
        quota: Number(item.quota),
        perUserLimit: item.perUserLimit ? Number(item.perUserLimit) : undefined,
      }),
    onSuccess: () => {
      setItem(EMPTY_ITEM);
      setPickedVariation(null);
      setItemErr(null);
      refresh();
    },
    onError: (e) => setItemErr(actionErrorText(e)),
  });
  const itemReady = !!item.variationId.trim() && vndNum(item.flashPrice) >= 1 && Number(item.quota) >= 1;

  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  if (detail.isError) return <LoadError message="Không tải được sản phẩm của đợt này." onRetry={() => detail.refetch()} />;
  if (!detail.data) return <div className="mt-2"><ListSkeleton label="Đang tải sản phẩm của đợt" rows={2} className="h-12" /></div>;

  return (
    <div className="mt-2">
      <div className="mb-1 text-sm font-medium text-stone-900">Sản phẩm trong đợt ({items.length})</div>
      <div className="space-y-1">
        {items.map((it) => (
          <div key={it.id} className={LIST_ITEM_CLASS}>
            <span className="min-w-0 break-words">
              {variationLabels.labelFor(it.variationId)} · {formatVnd(it.flashPrice)} · đã bán {it.soldCount}/{it.quota} · giới hạn {it.perUserLimit}/khách
              {variationLabels.map.get(it.variationId)?.hiddenFromCustomers ? (
                <span data-testid="flash-item-hidden" className="ml-1 text-[color:var(--color-status-warning-fg)]">
                  · khách chưa thấy ({variationLabels.map.get(it.variationId)?.hiddenFromCustomers})
                </span>
              ) : null}
              {it.customerHiddenReason ? (
                <span data-testid="flash-item-price-hidden" className="ml-1 text-[color:var(--color-status-warning-fg)]">
                  · không hiện ở dải Giờ vàng ({it.customerHiddenReason})
                </span>
              ) : null}
            </span>
            <FlashItemOrder key={`${it.id}:${it.sortOrder ?? 0}`} itemId={it.id} sortOrder={it.sortOrder} label={variationLabels.labelFor(it.variationId)} onSaved={() => void refresh()} />
            <button
              onClick={async () => {
                const label = variationLabels.labelFor(it.variationId);
                const ok = await confirm({
                  title: 'Xoá sản phẩm khỏi đợt',
                  message: `Xoá "${label}" khỏi đợt "${sale.title}"? Đã bán ${it.soldCount}/${it.quota}. Không hoàn tác được.`,
                  confirmLabel: 'Xoá sản phẩm',
                  cancelLabel: 'Giữ lại',
                  tone: 'danger',
                });
                if (ok) delItem.mutate(it.id);
              }}
              className={`${BTN_LINK_DANGER} shrink-0 text-xs`}
            >Xoá</button>
          </div>
        ))}
        {items.length === 0 && <p className="text-xs text-stone-500">Chưa có sản phẩm nào trong đợt này.</p>}
      </div>
      {ended ? (
        <p className="mt-2 text-xs text-stone-500">Đợt đã kết thúc, không thêm sản phẩm được nữa.</p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <ProductPicker
              mode="variation"
              label="Chọn biến thể sản phẩm cho đợt giờ vàng"
              value={pickedVariation}
              onChange={(v) => {
                setPickedVariation(v);
                setItem((cur) => ({ ...cur, variationId: v?.id ?? '' }));
              }}
              className="min-w-[14rem] flex-1"
            />
            <div className="w-28">
              <Field label="Giá flash (đ)">
                <input type="text" inputMode="numeric" placeholder="vd 59000" value={item.flashPrice} onChange={(e) => setItem({ ...item, flashPrice: e.target.value })} className={`${field} w-full`} />
              </Field>
            </div>
            <div className="w-32">
              <Field label="Số lượng bán">
                <input type="number" min={1} step={1} inputMode="numeric" placeholder="vd 20" value={item.quota} onChange={(e) => setItem({ ...item, quota: e.target.value })} className={`${field} w-full`} />
              </Field>
            </div>
            <div className="w-32">
              <Field label="Giới hạn mỗi khách">
                <input type="number" min={1} step={1} inputMode="numeric" placeholder="mặc định" value={item.perUserLimit} onChange={(e) => setItem({ ...item, perUserLimit: e.target.value })} className={`${field} w-full`} />
              </Field>
            </div>
            <button onClick={() => addItem.mutate()} disabled={!itemReady || addItem.isPending} className={BTN_PRIMARY}>
              Thêm SP
            </button>
          </div>
          <p className="mt-1 text-xs text-stone-500">Gõ tên sản phẩm (không cần dấu) hoặc SKU rồi chọn đúng biến thể.</p>
        </>
      )}
      {itemErr && <p className="mt-1 text-sm text-danger-fg">{itemErr}</p>}
      {rowErr && <p className="mt-1 text-sm text-danger-fg">{rowErr}</p>}
      {dialog}
    </div>
  );
}
