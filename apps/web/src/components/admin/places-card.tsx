'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ARTICLE_SLUG_RE, articleSlugFromTitle, placeClaimReport, type PlaceCheckStatus } from '@tubutree/shared-types';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { copyText } from '@/lib/copy-text';
import { formatDate } from '@/lib/format-date';
import { useToastedMessage, type AdminMsg } from '@/components/admin/admin-toast';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_XS_DANGER, BTN_XS_PRIMARY, BTN_XS_SECONDARY, chipClass, Field, INPUT_CLASS, ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';
import { ClaimsPanel } from './article-claims-panel';
import { checkPlace, createPlace, listAdminPlaces, PLACES_KEY, removePlace, restorePlace, updatePlace, type AdminPlace, type PlaceInput, type PlaceSave, type PlaceView } from './articles-api';

/** Trần khớp `modules/places/dto/place.dto.ts` của API (spec `input-limits.spec.ts` đối chiếu từng ô). */
const NAME_MAX = 120;
const SLUG_MAX = 80;
const AREA_MAX = 120;
const KIND_MAX = 60;
const NOTE_MAX = 600;
const HOURS_MAX = 160;
const PHOTO_MAX = 2000;
const GOOGLE_ID_MAX = 255;
const PAGE_SIZE = 20;
const DEFAULT_CHECK_DAYS = 90;

const EMPTY: PlaceInput = { slug: '', name: '', area: '', kind: '', note: '', openingHours: '', photoUrl: '', googlePlaceId: '' };

const VIEWS: readonly (readonly [PlaceView, string])[] = [
  ['all', 'Tất cả'],
  ['due', 'Cần kiểm lại'],
  ['deleted', 'Đã xoá'],
];

const STATUS: Record<PlaceCheckStatus, { tone: 'success' | 'warning' | 'neutral'; label: string }> = {
  fresh: { tone: 'success', label: 'Còn hạn' },
  due: { tone: 'warning', label: 'Quá hạn kiểm' },
  unchecked: { tone: 'neutral', label: 'Chưa kiểm' },
};

const lower = (s: string) => s.trim().toLowerCase();
const tagOf = (slug: string) => `<p>{{place:${slug}}}</p>`;

const toInput = (p: AdminPlace): PlaceInput => ({
  slug: p.slug,
  name: p.name,
  area: p.area,
  kind: p.kind,
  note: p.note,
  openingHours: p.openingHours ?? '',
  photoUrl: p.photoUrl ?? '',
  googlePlaceId: p.googlePlaceId ?? '',
});

const checkLine = (p: AdminPlace): string =>
  p.checkedAt ? `Kiểm ${formatDate(p.checkedAt)}${p.checkedByName ? ` bởi ${p.checkedByName}` : ''} · hạn ${formatDate(p.expiresAt)}` : 'Khách chưa thấy cho tới khi có người kiểm';

/**
 * Bảng "Địa điểm" của Cẩm nang (chỉ khi cờ `articles.places_enabled` bật). Chữ hiện công khai ngay nên chỉ quản trị viên ghi; nhân viên xem và chép thẻ vào bài.
 * Sửa chữ không đặt lại ngày kiểm: ngày chỉ đổi khi có người bấm "Đã kiểm hôm nay".
 */
export function PlacesCard({ role }: { role: 'ADMIN' | 'STAFF' }) {
  const isAdmin = role === 'ADMIN';
  const qc = useQueryClient();
  const { confirm, askWithChoice, dialog } = useConfirm();
  const [view, setView] = useState<PlaceView>('all');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AdminPlace | 'new' | null>(null);
  const [msg, setMsg] = useState<AdminMsg | null>(null);
  const shown = useToastedMessage(msg);
  const list = useQuery({ queryKey: [...PLACES_KEY, view, page], queryFn: () => listAdminPlaces({ view, page, limit: PAGE_SIZE }) });

  const act = useMutation({
    mutationFn: ({ run }: { run: () => Promise<unknown>; done: string }) => run(),
    onSuccess: async (_, { done }) => {
      await qc.invalidateQueries({ queryKey: PLACES_KEY });
      setMsg({ ok: true, text: done });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const onCheck = async (p: AdminPlace) => {
    const a = await askWithChoice({
      title: `Đã kiểm "${p.name}"?`,
      message: 'Xác nhận tên, khu vực, ghi chú và giờ mở cửa vẫn đúng. Khách sẽ thấy địa điểm này trong bài.',
      confirmLabel: 'Đã kiểm hôm nay',
      select: {
        label: 'Kiểm lại sau',
        emptyLabel: `${DEFAULT_CHECK_DAYS} ngày`,
        options: [
          { value: '30', label: '30 ngày' },
          { value: '180', label: '180 ngày' },
        ],
      },
    });
    if (a) act.mutate({ run: () => checkPlace(p.id, Number(a.choice) || DEFAULT_CHECK_DAYS), done: `Đã ghi ngày kiểm cho "${p.name}".` });
  };

  const onRemove = async (p: AdminPlace) => {
    const ok = await confirm({ title: `Xoá "${p.name}"?`, message: 'Địa điểm biến khỏi mọi bài đang dùng thẻ này sau vài phút. Khôi phục được ở mục Đã xoá.', confirmLabel: 'Xoá', tone: 'danger' });
    if (ok) act.mutate({ run: () => removePlace(p.id), done: `Đã xoá "${p.name}".` });
  };

  const onCopy = async (p: AdminPlace) => {
    const ok = await copyText(tagOf(p.slug));
    setMsg(ok ? { ok: true, text: 'Đã chép thẻ. Dán vào một dòng riêng trong nội dung bài.' } : { ok: false, text: `Trình duyệt chặn sao chép. Gõ tay: ${tagOf(p.slug)}` });
  };

  const total = list.data?.meta.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pastEnd = list.data !== undefined && page > lastPage;
  useEffect(() => {
    if (pastEnd) setPage(lastPage);
  }, [pastEnd, lastPage]);

  if (editing) return <PlaceEditor place={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />;

  const dueCount = list.data?.dueCount ?? 0;

  return (
    <section aria-label="Danh sách địa điểm" className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">Địa điểm</h2>
        {isAdmin && (
          <button type="button" className={BTN_PRIMARY} onClick={() => setEditing('new')}>
            Thêm địa điểm
          </button>
        )}
      </div>
      {!isAdmin && <p className="mt-2 text-xs text-stone-600">Chỉ quản trị viên thêm và sửa địa điểm. Bạn chép thẻ để chèn vào bài.</p>}
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Lọc địa điểm">
        {VIEWS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={view === key}
            className={chipClass(view === key)}
            onClick={() => {
              setView(key);
              setPage(1);
            }}
          >
            {key === 'due' && dueCount > 0 ? `${label} (${dueCount})` : label}
          </button>
        ))}
      </div>
      {shown && (
        <Notice tone={shown.ok ? 'success' : 'danger'} role={shown.ok ? 'status' : 'alert'}>
          {shown.text}
        </Notice>
      )}
      <div className="mt-3">
        {list.isPending ? (
          <ListSkeleton label="Đang tải danh sách địa điểm" />
        ) : list.isError ? (
          <LoadError message={loadErrorText(list.error)} onRetry={() => list.refetch()} retrying={list.isFetching} />
        ) : list.data.data.length === 0 ? (
          <p className="text-sm text-stone-600">{view === 'due' ? 'Không có địa điểm nào cần kiểm lại.' : view === 'deleted' ? 'Chưa xoá địa điểm nào.' : 'Chưa có địa điểm nào.'}</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {list.data.data.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <div className="min-w-0 flex-1 basis-60">
                  <p className="break-words text-sm font-medium text-stone-900">{p.name}</p>
                  <p className="break-words text-xs text-stone-600">
                    {p.kind} · {p.area}
                  </p>
                  <p className="break-words text-xs text-stone-600">{checkLine(p)}</p>
                </div>
                {!p.deletedAt && <ToneBadge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</ToneBadge>}
                <div className="flex flex-wrap gap-2">
                  {p.deletedAt ? (
                    isAdmin && (
                      <button type="button" className={BTN_XS_SECONDARY} disabled={act.isPending} onClick={() => act.mutate({ run: () => restorePlace(p.id), done: `Đã khôi phục "${p.name}".` })}>
                        Khôi phục
                      </button>
                    )
                  ) : (
                    <>
                      {isAdmin && (
                        <button type="button" className={p.status === 'fresh' ? BTN_XS_SECONDARY : BTN_XS_PRIMARY} disabled={act.isPending} onClick={() => void onCheck(p)}>
                          Đã kiểm
                        </button>
                      )}
                      <button type="button" className={BTN_XS_SECONDARY} onClick={() => void onCopy(p)}>
                        Chép thẻ
                      </button>
                      {isAdmin && (
                        <>
                          <button type="button" className={BTN_XS_SECONDARY} onClick={() => setEditing(p)}>
                            Sửa
                          </button>
                          <button type="button" className={BTN_XS_DANGER} disabled={act.isPending} onClick={() => void onRemove(p)}>
                            Xoá
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {(lastPage > 1 || page > 1) && (
        <div className="mt-3 flex items-center gap-2 text-xs text-stone-600">
          <button type="button" className={BTN_XS_SECONDARY} disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>
            Trang trước
          </button>
          <span>
            {page}/{lastPage}
          </span>
          <button type="button" className={BTN_XS_SECONDARY} disabled={page >= lastPage} onClick={() => setPage((n) => n + 1)}>
            Trang sau
          </button>
        </div>
      )}
      {dialog}
    </section>
  );
}

function PlaceEditor({ place, onClose }: { place: AdminPlace | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<PlaceInput>(place ? toInput(place) : EMPTY);
  const [slugTouched, setSlugTouched] = useState(place !== null);
  const [msg, setMsg] = useState<AdminMsg | null>(null);
  const shown = useToastedMessage(msg);
  const [ack, setAck] = useState<ReadonlySet<string>>(new Set());
  const set = (patch: Partial<PlaceInput>) => setForm((f) => ({ ...f, ...patch }));
  const toggleAck = (word: string, on: boolean) =>
    setAck((cur) => {
      const next = new Set(cur);
      if (on) next.add(lower(word));
      else next.delete(lower(word));
      return next;
    });

  // Cùng bộ lọc 2 mức với máy chủ; xác nhận không lưu lại nên mỗi lần lưu phải tích lại, như chủ đề.
  const report = useMemo(
    () => placeClaimReport({ placeName: form.name, area: form.area, kind: form.kind, note: form.note, openingHours: form.openingHours }),
    [form.name, form.area, form.kind, form.note, form.openingHours],
  );
  const unacked = report.warn.filter((w) => !ack.has(lower(w)));

  const save = useMutation({
    mutationFn: (body: PlaceSave) => (place ? updatePlace(place.id, body) : createPlace(body)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: PLACES_KEY });
      onClose();
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const slugOk = ARTICLE_SLUG_RE.test(form.slug);
  const filled = [form.name, form.area, form.kind, form.note].every((v) => v.trim() !== '');
  const canSave = filled && slugOk && !save.isPending && report.block.length === 0 && unacked.length === 0;
  const slugChanged = place !== null && form.slug !== place.slug;

  return (
    <section aria-label={place ? 'Sửa địa điểm' : 'Thêm địa điểm'} className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">{place ? 'Sửa địa điểm' : 'Thêm địa điểm'}</h2>
        <button type="button" className={BTN_SECONDARY} onClick={onClose}>
          ← Về danh sách
        </button>
      </div>
      <p className="mt-2 text-xs text-stone-600">Chỉ ghi điều Tubu tự kiểm. Không chép điểm sao, lời đánh giá hay ảnh từ Google.</p>
      <form
        className="mt-3 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) save.mutate({ ...form, warnAck: report.warn.filter((w) => ack.has(lower(w))) });
        }}
      >
        <Field label="Tên địa điểm">
          <input
            className={INPUT_CLASS}
            value={form.name}
            maxLength={NAME_MAX}
            onChange={(e) => {
              const name = e.target.value;
              set(slugTouched ? { name } : { name, slug: articleSlugFromTitle(name).slice(0, SLUG_MAX).replace(/-+$/, '') });
            }}
            required
          />
        </Field>
        <Field label="Slug (dùng trong thẻ)" hint={slugChanged ? 'Đổi slug thì thẻ cũ trong bài ngừng hiện. Sửa lại thẻ trong bài.' : slugOk || form.slug === '' ? tagOf(form.slug || '…') : 'Chỉ chữ thường không dấu, số và dấu gạch nối.'}>
          <input
            className={INPUT_CLASS}
            value={form.slug}
            maxLength={SLUG_MAX}
            onChange={(e) => {
              setSlugTouched(true);
              set({ slug: e.target.value.trim().toLowerCase() });
            }}
            aria-invalid={!slugOk && form.slug !== ''}
            required
          />
        </Field>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Khu vực" hint="Vd: Phường 1, Đà Lạt. Dùng cùng tên để mở Google Maps.">
            <input className={INPUT_CLASS} value={form.area} maxLength={AREA_MAX} onChange={(e) => set({ area: e.target.value })} required />
          </Field>
          <Field label="Loại" hint="Vd: Chợ, Cửa hàng nông sản.">
            <input className={INPUT_CLASS} value={form.kind} maxLength={KIND_MAX} onChange={(e) => set({ kind: e.target.value })} required />
          </Field>
        </div>
        <Field label="Ghi chú của Tubu" hint={`${form.note.length}/${NOTE_MAX} ký tự.`}>
          <textarea className={INPUT_CLASS} rows={3} value={form.note} maxLength={NOTE_MAX} onChange={(e) => set({ note: e.target.value })} required />
        </Field>
        <Field label="Giờ mở cửa tự kiểm (không bắt buộc)">
          <input className={INPUT_CLASS} value={form.openingHours} maxLength={HOURS_MAX} onChange={(e) => set({ openingHours: e.target.value })} placeholder="6:00 đến 18:00 mỗi ngày" />
        </Field>
        <Field label="Ảnh Tubu tự chụp (link https, không bắt buộc)">
          <input className={INPUT_CLASS} type="url" inputMode="url" value={form.photoUrl} maxLength={PHOTO_MAX} onChange={(e) => set({ photoUrl: e.target.value })} placeholder="https://…" />
        </Field>
        <Field label="Mã địa điểm Google (không bắt buộc)" hint="Chỉ để nút Mở Google Maps trỏ đúng chỗ.">
          <input className={INPUT_CLASS} value={form.googlePlaceId} maxLength={GOOGLE_ID_MAX} onChange={(e) => set({ googlePlaceId: e.target.value.trim() })} placeholder="ChIJ…" />
        </Field>
        <ClaimsPanel block={report.block} warn={report.warn} acked={ack} canAck onToggle={toggleAck} verb="lưu" />
        {shown && (
          <Notice tone={shown.ok ? 'success' : 'danger'} role={shown.ok ? 'status' : 'alert'}>
            {shown.text}
          </Notice>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={BTN_PRIMARY} disabled={!canSave}>
            {save.isPending ? 'Đang lưu…' : 'Lưu địa điểm'}
          </button>
        </div>
      </form>
    </section>
  );
}
