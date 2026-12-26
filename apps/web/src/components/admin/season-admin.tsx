'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createAdminSeason, deleteAdminSeason, listAdminSeasons, type AdminSeason } from '@/lib/admin-client';
import { formatDate } from '@/lib/format-date';
import { useConfirm } from './confirm-dialog';
import { SideDrawer } from './side-drawer';
import { VnDateInput } from './vn-date-input';
import { BTN_PRIMARY, BTN_XS_DANGER, INPUT_CLASS, Field, LoadError, ListSkeleton } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';

const STATUS_TEXT: Record<AdminSeason['status'], string> = { ACTIVE: 'Đang chạy', UPCOMING: 'Sắp tới', ENDED: 'Đã hết hạn' };

/** Ngày chọn trên ô ngày là ngày giờ VN: bắt đầu từ 00:00, kết thúc hết 23:59:59 ngày đó. */
export const seasonDayStart = (day: string) => new Date(`${day}T00:00:00+07:00`).toISOString();
export const seasonDayEnd = (day: string) => new Date(`${day}T23:59:59+07:00`).toISOString();

/** Mùa Vườn Xanh: khách chỉ thấy mùa đang chạy. Tạo mùa mới ở đây khi mùa cũ hết hạn. */
export function SeasonAdmin({ adding, onCloseAdd }: { adding: boolean; onCloseAdd: () => void }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const seasonsQ = useQuery({ queryKey: ['admin-seasons'], queryFn: listAdminSeasons });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => deleteAdminSeason(id),
    onMutate: () => setMsg(null),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-seasons'] }),
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  useEffect(() => {
    if (adding) setMsg(null);
  }, [adding]);
  const running =seasonsQ.data?.some((s) => s.status === 'ACTIVE');

  return (
    <section aria-labelledby="seasons-h" className="space-y-2">
      <h2 id="seasons-h" className="sr-only">Mùa Vườn Xanh</h2>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
          {msg.text}
        </p>
      )}
      {seasonsQ.isLoading && <ListSkeleton label="Đang tải danh sách mùa" rows={2} className="h-14" />}
      {seasonsQ.isError && <LoadError onRetry={() => void seasonsQ.refetch()} retrying={seasonsQ.isFetching}>Không tải được danh sách mùa.</LoadError>}
      {seasonsQ.data && !running && <p className="text-sm text-warning-fg">Hiện không có mùa nào đang chạy, khách không thấy banner mùa.</p>}
      <ul className="space-y-2">
        {seasonsQ.data?.map((s) => (
          <li key={s.id} data-season={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-stone-200 bg-stone-0 px-3 py-2 text-sm">
            <div className="min-w-0">
              <div className="font-medium text-stone-900">{s.name}</div>
              <div className="text-xs text-stone-600">
                {formatDate(s.startAt)} – {formatDate(s.endAt)} · {STATUS_TEXT[s.status]}
                {[s.theme, s.region].filter(Boolean).length > 0 ? ` · ${[s.theme, s.region].filter(Boolean).join(' · ')}` : ''}
              </div>
            </div>
            {s.status === 'UPCOMING' && (
              <button type="button" className={BTN_XS_DANGER} disabled={remove.isPending} onClick={() => void confirm(`Xoá mùa "${s.name}"?`).then((ok) => ok && remove.mutate(s.id))}>
                Xoá
              </button>
            )}
          </li>
        ))}
      </ul>
      {adding && (
        <NewSeason
          onClose={onCloseAdd}
          onCreated={() => {
            setMsg({ ok: true, text: 'Đã tạo mùa.' });
            onCloseAdd();
          }}
        />
      )}
      {dialog}
    </section>
  );
}

function NewSeason({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: '', theme: '', region: '', start: '', end: '' });
  const [err, setErr] = useState<string | null>(null);
  const [startPending, setStartPending] = useState(false);
  const [endPending, setEndPending] = useState(false);
  const valid = f.name.trim() !== '' && f.start !== '' && f.end !== '' && f.end >= f.start && !startPending && !endPending;
  const create = useMutation({
    mutationFn: () =>
      createAdminSeason({ name: f.name.trim(), theme: f.theme.trim() || null, region: f.region.trim() || null, startAt: seasonDayStart(f.start), endAt: seasonDayEnd(f.end) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-seasons'] });
      onCreated();
    },
    onError: (e) => setErr(actionErrorText(e)),
  });

  return (
    <SideDrawer
      title="Thêm mùa"
      dirty={!create.isPending && Object.values(f).some((v) => v !== '')}
      onClose={() => {
        if (!create.isPending) onClose();
      }}
    >
      <div className="space-y-3">
        <p className="text-xs text-stone-600">Khách chỉ thấy mùa trong khoảng ngày đã chọn. Hai mùa không được trùng ngày.</p>
        <Field label="Tên mùa">
          <input name="season-name" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={INPUT_CLASS} />
        </Field>
        <Field label="Chủ đề (tuỳ chọn)">
          <input name="season-theme" maxLength={120} value={f.theme} onChange={(e) => setF({ ...f, theme: e.target.value })} className={INPUT_CLASS} />
        </Field>
        <Field label="Khu vực (tuỳ chọn)">
          <input name="season-region" maxLength={80} value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} className={INPUT_CLASS} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Từ ngày">
            <VnDateInput ariaLabel="Từ ngày" value={f.start} onChange={(v) => setF({ ...f, start: v })} onPendingChange={setStartPending} className={INPUT_CLASS} />
          </Field>
          <Field label="Đến hết ngày">
            <VnDateInput ariaLabel="Đến hết ngày" value={f.end} min={f.start || undefined} onChange={(v) => setF({ ...f, end: v })} onPendingChange={setEndPending} className={INPUT_CLASS} />
          </Field>
        </div>
        {f.start && f.end && f.end < f.start && <p className="text-xs text-warning-fg">Ngày kết thúc phải từ ngày bắt đầu trở đi.</p>}
        {err && <p role="alert" className="text-xs text-danger-fg">{err}</p>}
        <button type="button" className={`${BTN_PRIMARY} w-full`} disabled={!valid || create.isPending} onClick={() => { setErr(null); create.mutate(); }}>
          {create.isPending ? 'Đang tạo…' : 'Tạo mùa'}
        </button>
      </div>
    </SideDrawer>
  );
}
