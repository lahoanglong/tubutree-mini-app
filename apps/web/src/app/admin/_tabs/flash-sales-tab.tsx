'use client';

import { useCallback, useEffect, useState } from 'react';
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
import { useToastedMessage, type AdminMsg } from '@/components/admin/admin-toast';
import { FlashItemOrder } from '@/components/admin/flash-item-order';
import { FlashSlotGenerator } from '@/components/admin/flash-slot-generator';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { SideDrawer } from '@/components/admin/side-drawer';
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
import { settleWithin } from '@/lib/settle-within';
import { vndNum } from '@/lib/vnd-amount';
import { CreateDrawer, LoadMoreButton, Empty, LIST_ITEM_CLASS } from './shared';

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
  const [creating, setCreating] = useState(false);
  // Giữ bản chụp: đợt vừa kết thúc rời bộ lọc "Chưa kết thúc" khi danh sách tải lại, ngăn đang sửa vẫn phải còn.
  const [openSale, setOpenSale] = useState<AdminFlashSaleSummary | null>(null);
  const { data } = q;
  useEffect(() => {
    if (data) setOpenSale((cur) => cur && (data.pages.flatMap((p) => p.items).find((s) => s.id === cur.id) ?? cur));
  }, [data]);
  const [msg, setMsg] = useState<AdminMsg | null>(null);
  const inline = useToastedMessage(msg);

  return (
    <div className="space-y-3">
      <h2 className="sr-only">Đợt giờ vàng</h2>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap gap-1" role="group" aria-label="Lọc đợt giờ vàng">
          {FLASH_SALE_FILTERS.map((x) => (
            <button key={x.k} type="button" aria-pressed={saleFilter === x.k} onClick={() => setSaleFilter(x.k)} className={chipClass(saleFilter === x.k)}>
              {x.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => {
            setMsg(null);
            setCreating(true);
          }}
          className={`${BTN_PRIMARY} shrink-0`}
        >
          Tạo đợt
        </button>
      </div>
      {inline && <p role="status" className="text-sm text-success-fg">{inline.text}</p>}
      {q.isError && !q.data && <LoadError message="Không tải được danh sách đợt giờ vàng." onRetry={() => q.refetch()} />}
      {sales.map((s) => (
        <FlashSaleRow key={s.id} sale={s} onEdit={() => setOpenSale(s)} />
      ))}
      {q.isLoading && <ListSkeleton label="Đang tải danh sách đợt giờ vàng" rows={3} className="h-24" />}
      <LoadMoreButton hasMore={!!q.hasNextPage} loading={q.isFetchingNextPage} error={q.isFetchNextPageError} onClick={() => q.fetchNextPage()} />
      {q.data && sales.length === 0 && (
        <Empty>
          {saleFilter === 'ended'
            ? 'Chưa có đợt nào đã kết thúc.'
            : saleFilter === 'open'
              ? 'Không có đợt nào chưa kết thúc. Bấm "Tạo đợt" để tạo đợt mới.'
              : 'Chưa có đợt giờ vàng nào. Bấm "Tạo đợt" để tạo đợt đầu tiên.'}
        </Empty>
      )}
      {creating && (
        <FlashSaleCreateDrawer
          onClose={() => setCreating(false)}
          onCreated={(text) => {
            setMsg({ ok: true, text });
            void qc.invalidateQueries({ queryKey: ['admin-flash-sales'] });
          }}
        />
      )}
      {openSale && (
        <FlashSaleDrawer key={openSale.id} sale={openSale} onSaved={(patch) => setOpenSale((cur) => cur && { ...cur, ...patch })} onClose={() => setOpenSale(null)} />
      )}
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

const saleTimes = (sale: AdminFlashSaleSummary) => `${formatDateTime(sale.startAt)} → ${formatDateTime(sale.endAt)}`;

const EMPTY_SALE = { title: '', startAt: '', endAt: '' };

function FlashSaleCreateDrawer({ onClose, onCreated }: { onClose: () => void; onCreated: (text: string) => void }) {
  const [f, setF] = useState(EMPTY_SALE);
  const [startPending, setStartPending] = useState(false);
  const [endPending, setEndPending] = useState(false);
  const [slotBusy, setSlotBusy] = useState(false);
  const windowError = flashWindowOrderError(f.startAt, f.endAt);
  const dirty = startPending || endPending || JSON.stringify(f) !== JSON.stringify(EMPTY_SALE);
  const create = useMutation({
    mutationFn: () =>
      createFlashSale({
        title: f.title.trim(),
        startAt: vnLocalToIso(f.startAt) ?? invalidVnTime(),
        endAt: vnLocalToIso(f.endAt) ?? invalidVnTime(),
      }),
    onSuccess: () => {
      onCreated('Đã tạo đợt giờ vàng!');
      onClose();
    },
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <CreateDrawer
      title="Tạo đợt giờ vàng"
      dirty={dirty && !slotBusy}
      canSubmit={hasVisibleText(f.title) && !!f.startAt && !!f.endAt && !windowError && !startPending && !endPending && !slotBusy}
      pending={create.isPending}
      pendingLabel="Đang tạo…"
      error={create.error}
      onSubmit={() => create.mutate()}
      onClose={() => {
        if (!slotBusy) onClose();
      }}
    >
      <Field label="Tên đợt">
        <input
          placeholder="vd Giờ vàng cuối tuần"
          maxLength={200}
          value={f.title}
          onChange={(e) => setF({ ...f, title: e.target.value })}
          className={`${field} w-full`}
        />
      </Field>
      <Field label="Bắt đầu lúc">
        <VnDateTimeInput ariaLabel="Giờ vàng bắt đầu lúc" value={f.startAt} onChange={(v) => setF({ ...f, startAt: v })} onPendingChange={setStartPending} className={field} />
      </Field>
      <Field label="Kết thúc lúc">
        <VnDateTimeInput ariaLabel="Giờ vàng kết thúc lúc" value={f.endAt} onChange={(v) => setF({ ...f, endAt: v })} onPendingChange={setEndPending} className={field} />
      </Field>
      {windowError && <p aria-live="polite" className="text-sm text-danger-fg">{windowError}</p>}
      <section className="border-t border-stone-200 pt-3">
        <h3 className="mb-2 text-sm font-semibold text-stone-900">Khung giờ mặc định</h3>
        <FlashSlotGenerator
          onBusyChange={setSlotBusy}
          onDone={(text) => {
            onCreated(text);
            // Đang gõ dở một đợt thì để ngăn mở, đóng lúc này là mất chữ đang gõ.
            if (!dirty) onClose();
          }}
        />
      </section>
    </CreateDrawer>
  );
}

function FlashSaleRow({ sale, onEdit }: { sale: AdminFlashSaleSummary; onEdit: () => void }) {
  const state = FLASH_SALE_STATE[flashSaleState(sale)];
  return (
    <div className="flex items-center gap-3 rounded-card border border-stone-200 bg-stone-0 px-3 py-2" data-flash-sale-row>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 font-medium text-stone-900">
          <span className="min-w-0 break-words">{sale.title}</span>
          <ToneBadge tone={state.tone}>{state.label}</ToneBadge>
        </div>
        <div className="break-words text-xs text-stone-500">
          {saleTimes(sale)} · {sale.itemCount} sản phẩm
        </div>
      </div>
      <button type="button" aria-label={`Sửa đợt ${sale.title}`} onClick={onEdit} className={`${BTN_SECONDARY} shrink-0`}>
        Sửa
      </button>
    </div>
  );
}

/** Ngăn sửa một đợt: bật/tắt, xoá, tên và giờ, sản phẩm. Đang gửi thì chưa cho đóng, để lỗi trả về còn chỗ hiện. */
function FlashSaleDrawer({
  sale,
  onSaved,
  onClose,
}: {
  sale: AdminFlashSaleSummary;
  /** Phần vừa ghi xong: đợt có thể rời bộ lọc đang xem nên không trông vào danh sách tải lại. */
  onSaved: (patch: Partial<Pick<AdminFlashSaleSummary, 'title' | 'startAt' | 'endAt' | 'isActive'>>) => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-flash-sales'] });
  const [rowErr, setRowErr] = useState<string | null>(null);
  const toggleActive = useMutation({
    mutationFn: (isActive: boolean) => updateFlashSale(sale.id, { isActive }),
    // Chờ danh sách mới về rồi mới nhả nút: bấm lại trên trạng thái cũ sẽ gửi trùng lệnh vừa rồi.
    onSuccess: (_r, isActive) => {
      setRowErr(null);
      onSaved({ isActive });
      return settleWithin(refresh());
    },
    onError: (e) => setRowErr(actionErrorText(e)),
  });
  const notStarted = new Date(sale.startAt).getTime() > Date.now();
  const state = flashSaleState(sale);
  const delSale = useMutation({
    mutationFn: () => deleteFlashSale(sale.id),
    onSuccess: () => {
      // Chỉ danh sách: làm mới cả chi tiết sẽ hỏi lại đợt vừa xoá và nhận 404.
      void qc.invalidateQueries({ queryKey: ['admin-flash-sales', 'list'] });
      onClose();
    },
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
    toggleActive.mutate(!sale.isActive);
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

  const original = { title: sale.title, startAt: isoToVnLocal(sale.startAt), endAt: isoToVnLocal(sale.endAt) };
  const [draft, setDraft] = useState(original);
  const [draftStartPending, setDraftStartPending] = useState(false);
  const [draftEndPending, setDraftEndPending] = useState(false);
  const changed = draft.title !== original.title || draft.startAt !== original.startAt || draft.endAt !== original.endAt;
  const draftWindowError = flashWindowOrderError(draft.startAt, draft.endAt);
  const saveEdit = useMutation({
    mutationFn: async () => {
      const patch = {
        ...(draft.title !== original.title ? { title: draft.title.trim() } : {}),
        ...(draft.startAt !== original.startAt ? { startAt: vnLocalToIso(draft.startAt) ?? invalidVnTime() } : {}),
        ...(draft.endAt !== original.endAt ? { endAt: vnLocalToIso(draft.endAt) ?? invalidVnTime() } : {}),
      };
      await updateFlashSale(sale.id, patch);
      return patch;
    },
    onMutate: () => setRowErr(null),
    onSuccess: (patch) => {
      setDraft((cur) => ({ ...cur, title: cur.title.trim() }));
      onSaved(patch);
      return settleWithin(refresh());
    },
    onError: (e) => setRowErr(actionErrorText(e)),
  });

  const [itemDirty, setItemDirty] = useState(false);
  const [itemBusy, setItemBusy] = useState(false);
  const saleBusy = toggleActive.isPending || delSale.isPending || saveEdit.isPending;
  const busy = saleBusy || itemBusy;
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <SideDrawer
      title={sale.title}
      dirty={(changed || draftStartPending || draftEndPending || itemDirty) && !busy}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <ToneBadge tone={FLASH_SALE_STATE[state].tone}>{FLASH_SALE_STATE[state].label}</ToneBadge>
            <p className="break-words text-xs text-stone-500">{saleTimes(sale)}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={() => void askToggleActive()} disabled={saleBusy} className={BTN_SECONDARY}>
              {sale.isActive ? 'Tắt' : 'Bật'}
            </button>
            {notStarted && (
              <button type="button" onClick={() => void askDeleteSale()} disabled={saleBusy} className={BTN_DANGER_OUTLINE}>
                Xoá đợt
              </button>
            )}
          </div>
        </div>
        {rowErr && <p role="alert" className="text-sm text-danger-fg">{rowErr}</p>}
        <div className="flex flex-wrap items-end gap-2">
          <div className="grow basis-full">
            <Field label="Tên đợt (sửa)">
              <input maxLength={200} value={draft.title} disabled={saveEdit.isPending} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={`${field} w-full`} />
            </Field>
          </div>
          <Field label="Bắt đầu lúc (sửa)">
            <VnDateTimeInput
              ariaLabel="Giờ vàng bắt đầu lúc (sửa)"
              value={draft.startAt}
              onChange={(v) => setDraft({ ...draft, startAt: v })}
              onPendingChange={setDraftStartPending}
              disabled={!notStarted || saveEdit.isPending}
              className={`${field} disabled:cursor-not-allowed disabled:opacity-60`}
            />
          </Field>
          <Field label="Kết thúc lúc (sửa)">
            <VnDateTimeInput ariaLabel="Giờ vàng kết thúc lúc (sửa)" value={draft.endAt} disabled={saveEdit.isPending} onChange={(v) => setDraft({ ...draft, endAt: v })} onPendingChange={setDraftEndPending} className={field} />
          </Field>
          <button
            type="button"
            onClick={() => saveEdit.mutate()}
            disabled={!changed || !draft.title.trim() || !draft.startAt || !draft.endAt || !!draftWindowError || draftStartPending || draftEndPending || saleBusy}
            className={BTN_PRIMARY}
          >
            {saveEdit.isPending ? 'Đang lưu…' : 'Lưu thay đổi'}
          </button>
          {draftWindowError && <p aria-live="polite" className="basis-full text-sm text-danger-fg">{draftWindowError}</p>}
          {saveEdit.isSuccess && !changed && <p role="status" className="basis-full text-sm text-success-fg">Đã lưu đợt giờ vàng.</p>}
          {!notStarted && (
            <p className="basis-full text-xs text-stone-600">
              Đợt đã bắt đầu: không đổi được giờ bắt đầu (khách đã thấy giá). Chỉ sửa được tên, giờ kết thúc hoặc tắt đợt.
            </p>
          )}
        </div>
        <div className="border-t border-stone-200 pt-3">
          <FlashSaleItemsPanel sale={sale} ended={state === 'ended'} deleting={delSale.isPending || delSale.isSuccess} onDirtyChange={setItemDirty} onBusyChange={setItemBusy} />
        </div>
      </div>
      {dialog}
    </SideDrawer>
  );
}

const withFlag = (set: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> => {
  if (set.has(id) === on) return set;
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
};

const EMPTY_ITEM = { variationId: '', flashPrice: '', quota: '', perUserLimit: '' };

function FlashSaleItemsPanel({
  sale,
  ended,
  deleting,
  onDirtyChange,
  onBusyChange,
}: {
  sale: AdminFlashSaleSummary;
  ended: boolean;
  /** Đợt đang bị xoá: ngừng hỏi chi tiết, kẻo lần làm mới sau khi xoá nhận 404. */
  deleting: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  // Item chỉ tải khi mở đợt; làm mới cả danh sách (số item) lẫn chi tiết sau mỗi thay đổi.
  const detail = useQuery({ queryKey: ['admin-flash-sales', 'detail', sale.id], queryFn: () => getFlashSale(sale.id), enabled: !deleting });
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
  const [dirtyOrders, setDirtyOrders] = useState<ReadonlySet<string>>(new Set());
  const [busyOrders, setBusyOrders] = useState<ReadonlySet<string>>(new Set());
  const markOrderDirty = useCallback((id: string, on: boolean) => setDirtyOrders((cur) => withFlag(cur, id, on)), []);
  const markOrderBusy = useCallback((id: string, on: boolean) => setBusyOrders((cur) => withFlag(cur, id, on)), []);
  const dirty = dirtyOrders.size > 0 || (!ended && Object.values(item).some((v) => v !== ''));
  const busy = busyOrders.size > 0 || addItem.isPending || delItem.isPending;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => onBusyChange(busy), [busy, onBusyChange]);

  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  if (detail.isError) return <LoadError message="Không tải được sản phẩm của đợt này." onRetry={() => detail.refetch()} />;
  if (!detail.data) return <ListSkeleton label="Đang tải sản phẩm của đợt" rows={2} className="h-12" />;

  return (
    <div>
      <h3 className="mb-1 text-sm font-medium text-stone-900">Sản phẩm trong đợt ({items.length})</h3>
      <div className="space-y-1">
        {items.map((it) => (
          <div key={it.id} className={`${LIST_ITEM_CLASS} flex-wrap`}>
            <span className="min-w-0 basis-full break-words">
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
            <FlashItemOrder
              key={`${it.id}:${it.sortOrder ?? 0}`}
              itemId={it.id}
              sortOrder={it.sortOrder}
              label={variationLabels.labelFor(it.variationId)}
              onSaved={() => settleWithin(refresh())}
              onDirtyChange={markOrderDirty}
              onBusyChange={markOrderBusy}
            />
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
              className="min-w-[14rem] flex-1 basis-full"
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
      {itemErr && <p role="alert" className="mt-1 text-sm text-danger-fg">{itemErr}</p>}
      {rowErr && <p role="alert" className="mt-1 text-sm text-danger-fg">{rowErr}</p>}
      {dialog}
    </div>
  );
}
