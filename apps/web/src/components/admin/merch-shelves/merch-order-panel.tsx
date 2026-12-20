'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AdminImage } from '@/components/admin/admin-image';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL, ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { formatVnRange } from '@/lib/admin-campaign-form';
import { ApiError } from '@/lib/client-api';
import { getMerchOrder, saveMerchOrder, type MerchOrderItem, type MerchOrderKind, type MerchOrderView } from './api';
import { movePin } from './editor';

const COPY: Record<MerchOrderKind, { noun: string; empty: string; hint: (n: number) => string }> = {
  home_banners: {
    noun: 'banner',
    empty: 'Chưa có banner Trang chủ nào đang chạy hoặc sắp chạy. Tạo ở tab Chiến dịch (vị trí Trang chủ).',
    hint: (n) => `Trang chủ hiện ${n} banner đầu đang chạy, hợp nhóm khách.`,
  },
  home_combos: {
    noun: 'combo',
    empty: 'Chưa có combo nào đang chạy hoặc sắp chạy. Tạo ở tab Combo.',
    hint: (n) => `Trang chủ hiện ${n} combo đầu đang chạy và còn đủ hàng.`,
  },
};
const AUDIENCE: Record<'NEW' | 'RETURNING', string> = { NEW: 'Khách mới', RETURNING: 'Khách quay lại' };

/** Mục nào nằm trong `limit` mục đang chạy đầu tiên (theo thứ tự đang xếp): mục sắp chạy không chiếm chỗ cho tới giờ chạy. */
export function homeSlots(items: readonly Pick<MerchOrderItem, 'live'>[], limit: number): boolean[] {
  let used = 0;
  return items.map((it) => {
    if (!it.live || used >= limit) return false;
    used += 1;
    return true;
  });
}

const sameOrder = (a: readonly MerchOrderItem[], b: readonly MerchOrderItem[]) => a.length === b.length && a.every((x, i) => x.id === b[i]?.id);

/**
 * Xếp thứ tự banner hoặc combo Trang chủ: kéo số thứ tự, bấm ↑/↓ hoặc phím mũi tên trên số thứ tự. Sửa trên bản nháp, bấm Lưu mới ghi; danh sách
 * bị đổi trong lúc xếp thì máy chủ trả 409 và admin tải lại. Thứ tự áp ngay khi lưu (không qua cờ): đây là cột thứ tự banner/combo vốn có.
 */
export function MerchOrderPanel({ kind }: { kind: MerchOrderKind }) {
  const qc = useQueryClient();
  const copy = COPY[kind];
  const query = useQuery({ queryKey: ['admin-merch-order', kind], queryFn: () => getMerchOrder(kind), gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const [loadedFrom, setLoadedFrom] = useState<MerchOrderView | null>(null);
  const [draft, setDraft] = useState<MerchOrderItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [announce, setAnnounce] = useState('');
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocus = useRef<string | null>(null);
  const dragFrom = useRef<number | null>(null);

  if (query.data && query.data !== loadedFrom) {
    setLoadedFrom(query.data);
    setDraft(query.data.items);
  }

  useEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    pendingFocus.current = null;
    handles.current.get(id)?.focus();
  }, [draft]);

  const view = query.data;
  const saved = view?.items ?? [];
  const dirty = !sameOrder(draft, saved);
  const slots = homeSlots(draft, view?.homeLimit ?? 0);

  const move = (from: number, to: number, focus: boolean) => {
    const item = draft[from];
    // Đang lưu: bản máy chủ trả về sẽ thay bản nháp, thao tác lúc này sẽ mất mà không báo.
    if (busy || !item || to < 0 || to >= draft.length || from === to) return;
    if (focus) pendingFocus.current = item.id;
    setDraft(movePin(draft, from, to));
    setMessage(null);
    setAnnounce(`Đã chuyển "${item.title}" tới vị trí ${to + 1} trên ${draft.length}.`);
  };

  const onSave = async () => {
    if (!view) return;
    setBusy(true);
    setMessage(null);
    try {
      const next = await saveMerchOrder(
        kind,
        view.version,
        draft.map((d) => d.id),
      );
      qc.setQueryData(['admin-merch-order', kind], next);
      setMessage({ tone: 'success', text: 'Đã lưu thứ tự. Khách thấy thứ tự mới trong khoảng một phút.' });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setConflict(true);
      else setMessage({ tone: 'danger', text: actionErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const reload = async () => {
    setConflict(false);
    setMessage(null);
    setLoadedFrom(null);
    await query.refetch();
  };

  if (query.isPending) return <ListSkeleton label={`Đang tải ${copy.noun}`} rows={3} />;
  if (query.isError) return <LoadError message={loadErrorText(query.error)} onRetry={reload} retrying={query.isFetching} />;

  return (
    <div className="space-y-3" data-testid="merch-order" data-kind={kind}>
      <p className="text-sm text-stone-600">{copy.hint(view!.homeLimit)} Kéo số thứ tự hoặc bấm ↑ ↓ để đổi chỗ.</p>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      {view!.truncated && <Notice tone="warning">Có hơn 40 {copy.noun}: chỉ xếp được 40 mục đầu, lưu xong các mục còn lại đứng sau. Tắt bớt mục cũ ở tab của nó.</Notice>}
      {conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-control border border-warning-fg bg-warning-bg px-3 py-2 text-sm text-warning-fg">
          <span className="min-w-0 flex-1 break-words">Danh sách vừa đổi (có người xếp lại hoặc sửa một mục). Tải lại để xem bản mới; thứ tự chưa lưu sẽ mất.</span>
          <button type="button" className={BTN_SECONDARY} onClick={() => void reload()}>
            Tải lại
          </button>
        </div>
      )}
      {message && (
        <Notice tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>
          {message.text}
        </Notice>
      )}

      {draft.length === 0 ? (
        <p data-testid="merch-order-empty" className="rounded-card border border-dashed border-stone-300 px-3 py-6 text-center text-sm text-stone-600">
          {copy.empty}
        </p>
      ) : (
        <ol className="space-y-2" aria-label={`Thứ tự ${copy.noun} Trang chủ`}>
          {draft.map((it, i) => (
            <li
              key={it.id}
              data-testid="merch-order-item"
              data-id={it.id}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const from = dragFrom.current;
                dragFrom.current = null;
                if (from !== null) move(from, i, false);
              }}
              className="flex flex-wrap items-center gap-2 rounded-card border border-stone-200 bg-stone-0 p-2"
            >
              <button
                type="button"
                ref={(el) => {
                  if (el) handles.current.set(it.id, el);
                  else handles.current.delete(it.id);
                }}
                draggable={!busy}
                onDragStart={(e) => {
                  dragFrom.current = i;
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', it.id);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                  e.preventDefault();
                  move(i, e.key === 'ArrowUp' ? i - 1 : i + 1, true);
                }}
                aria-label={`Đổi chỗ "${it.title}", đang ở vị trí ${i + 1} trên ${draft.length}. Bấm mũi tên lên hoặc xuống để chuyển.`}
                className="flex min-h-[44px] min-w-[44px] cursor-grab items-center justify-center rounded-control border border-stone-200 bg-stone-50 text-sm font-semibold text-stone-700 active:cursor-grabbing sm:min-h-9 sm:min-w-9"
              >
                {i + 1}
              </button>
              <div className="flex shrink-0 gap-1">
                {(it.images.length > 0 ? it.images : [null]).slice(0, kind === 'home_banners' ? 1 : 3).map((src, k) => (
                  <AdminImage
                    key={k}
                    src={src}
                    alt=""
                    className={`${kind === 'home_banners' ? 'h-10 w-20' : 'h-10 w-10'} rounded-control border border-stone-200 object-cover`}
                  />
                ))}
              </div>
              <div className="min-w-0 flex-1 basis-40">
                <p className="break-words text-sm font-medium text-stone-900">{it.title}</p>
                <p className="break-words text-xs text-stone-600">
                  {it.detail ? `${it.detail} · ` : ''}
                  {formatVnRange(it.startAt, it.endAt)}
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {slots[i] ? (
                    <ToneBadge tone="success">{`Trong ${view!.homeLimit} mục đầu`}</ToneBadge>
                  ) : it.live ? (
                    <ToneBadge tone="neutral">{`Sau ${view!.homeLimit} mục đầu`}</ToneBadge>
                  ) : (
                    <ToneBadge tone="info">Sắp chạy</ToneBadge>
                  )}
                  {it.audience && it.audience !== 'ALL' && <ToneBadge tone="neutral">{AUDIENCE[it.audience]}</ToneBadge>}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" className={BTN_SMALL} disabled={busy || i === 0} onClick={() => move(i, i - 1, false)} aria-label={`Đưa "${it.title}" lên`}>
                  ↑
                </button>
                <button type="button" className={BTN_SMALL} disabled={busy || i === draft.length - 1} onClick={() => move(i, i + 1, false)} aria-label={`Đưa "${it.title}" xuống`}>
                  ↓
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}

      {draft.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={BTN_PRIMARY} disabled={!dirty || busy || conflict} onClick={() => void onSave()}>
            {busy ? 'Đang lưu…' : 'Lưu thứ tự'}
          </button>
          <button
            type="button"
            className={BTN_SECONDARY}
            disabled={!dirty || busy}
            onClick={() => {
              setDraft(saved);
              setMessage(null);
            }}
          >
            Bỏ thay đổi
          </button>
          {dirty && <span className="text-xs text-stone-600">Có thay đổi chưa lưu</span>}
        </div>
      )}
    </div>
  );
}
