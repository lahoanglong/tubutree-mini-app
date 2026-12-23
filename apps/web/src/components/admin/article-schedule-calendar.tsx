'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { actionErrorText } from '@/lib/admin-error-text';
import { addDaysKey, dayOfMonth, dowLabel, isoToVnHHMM, mondayKeyOf, shortDayLabel, vnDateKey, vnDateTimeISO, weekDayKeys } from '@/lib/week';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { VnDateTimeInput } from '@/components/admin/vn-date-input';
import { BTN_XS_DANGER, BTN_XS_PRIMARY, BTN_XS_SECONDARY, FIELD_XS, ToneBadge } from '@/components/admin/ui';
import { ARTICLES_KEY, isScheduledArticle, publishArticle, unpublishArticle, type AdminArticleRow } from './articles-api';

const WEEKS = 4;
/** Màn mở lâu: bấm "Huỷ hẹn" khi bài đã lên thì không gỡ hộ, vì người bấm chỉ định huỷ một lịch chưa chạy. */
export const ALREADY_LIVE = 'Bài đã tới giờ và đang hiện với khách. Mở bài rồi bấm "Gỡ bài" nếu muốn ẩn.';

/** "yyyy-mm-ddTHH:mm" (giờ VN, giá trị của `VnDateTimeInput`) ↔ ISO. Không dùng `new Date(chuỗi)` vì nó hiểu theo múi giờ của máy admin. */
export const localToIso = (local: string): string => vnDateTimeISO(local.slice(0, 10), local.slice(11, 16));
export const isoToLocal = (iso: string): string => `${vnDateKey(new Date(iso))}T${isoToVnHHMM(iso)}`;

/** Lịch 4 tuần từ Thứ 2 tuần này: ngày nào đã có bài (đang hiện hoặc hẹn giờ), ngày nào còn trống. Bấm một ngày để xem bài, ADMIN đổi giờ hoặc huỷ hẹn. */
export function ArticleScheduleCalendar({ rows, role, onOpen }: { rows: readonly AdminArticleRow[]; role: 'ADMIN' | 'STAFF'; onOpen: (id: string) => void }) {
  const today = vnDateKey(new Date());
  const [picked, setPicked] = useState(today);
  const start = mondayKeyOf(new Date());
  const days = Array.from({ length: WEEKS }, (_, w) => weekDayKeys(addDaysKey(start, w * 7))).flat();

  const byDay = new Map<string, AdminArticleRow[]>();
  for (const a of rows) {
    if (a.status !== 'PUBLISHED' || !a.publishedAt) continue;
    const key = vnDateKey(new Date(a.publishedAt));
    byDay.set(key, [...(byDay.get(key) ?? []), a]);
  }
  const empty = days.filter((d) => d >= today && !byDay.has(d)).length;
  const list = [...(byDay.get(picked) ?? [])].sort((a, b) => a.publishedAt!.localeCompare(b.publishedAt!));

  return (
    <section aria-label="Lịch đăng" className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">Lịch đăng 4 tuần</h2>
        <p className="text-xs text-stone-600">{empty > 0 ? `Còn ${empty} ngày trống` : 'Ngày nào cũng có bài'}</p>
      </div>
      <div className="mt-3 grid grid-cols-7 gap-1">
        {days.slice(0, 7).map((d) => (
          <span key={d} aria-hidden="true" className="text-center text-xs text-stone-600">
            {dowLabel(d)}
          </span>
        ))}
        {days.map((d) => {
          const count = byDay.get(d)?.length ?? 0;
          const past = d < today;
          const state = count > 0 ? `${count} bài` : past ? '' : 'Trống';
          return (
            <button
              key={d}
              type="button"
              data-day={d}
              aria-pressed={picked === d}
              aria-label={`${dowLabel(d)} ${shortDayLabel(d)}${d === today ? ', hôm nay' : ''}: ${count > 0 ? `${count} bài` : 'trống'}`}
              onClick={() => setPicked(d)}
              className={`flex min-h-[48px] flex-col items-center justify-center rounded-control border text-[11px] ${
                count > 0 ? 'border-transparent bg-success-bg text-success-fg' : past ? 'border-transparent text-stone-500' : 'border-dashed border-stone-450 text-stone-600'
              } ${picked === d ? 'ring-2 ring-forest-600' : ''}`}
            >
              <span className={`text-sm ${d === today ? 'font-bold underline' : 'font-medium'}`}>{dayOfMonth(d)}</span>
              <span>{state}</span>
            </button>
          );
        })}
      </div>

      <h3 className="mt-3 text-xs font-medium text-stone-700">
        {dowLabel(picked)} {shortDayLabel(picked)}
      </h3>
      {list.length === 0 ? (
        <p className="mt-1 text-sm text-stone-600">
          Chưa có bài.{role === 'ADMIN' && picked >= today ? ' Mở một bài ở bảng "Bài viết" rồi chọn ngày này ở ô "Hẹn giờ đăng".' : ''}
        </p>
      ) : (
        <ul className="divide-y divide-stone-100">
          {list.map((a) => (
            <DayRow key={a.id} a={a} canEdit={role === 'ADMIN'} onOpen={() => onOpen(a.id)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function DayRow({ a, canEdit, onOpen }: { a: AdminArticleRow; canEdit: boolean; onOpen: () => void }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [when, setWhen] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [wentLive, setWentLive] = useState(false);
  const scheduled = isScheduledArticle(a);
  const run = useMutation({
    mutationFn: (at: string | null) => (at ? publishArticle(a.id, [], a.updatedAt, localToIso(at)) : unpublishArticle(a.id)),
    onSuccess: () => setWhen(null),
    // Cả khi lỗi: bài vừa bị người khác sửa hay đã tới giờ thì lịch phải hiện bản mới.
    onSettled: () => qc.invalidateQueries({ queryKey: ARTICLES_KEY }),
  });
  const passed = !!when && Date.parse(localToIso(when)) <= Date.now();

  const onCancel = async () => {
    if (!(await confirm({ title: 'Huỷ hẹn giờ đăng?', message: 'Bài về nháp và không tự đăng nữa.', confirmLabel: 'Huỷ hẹn', tone: 'danger' }))) return;
    if (isScheduledArticle(a)) run.mutate(null);
    else setWentLive(true);
  };

  return (
    <li className="py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium tabular-nums text-stone-900">{isoToVnHHMM(a.publishedAt!)}</span>
        <button type="button" onClick={onOpen} className="min-h-[44px] min-w-0 flex-1 break-words text-left text-sm text-stone-900 underline-offset-2 hover:underline sm:min-h-0">
          {a.title}
        </button>
        <ToneBadge tone={scheduled ? 'info' : 'success'}>{scheduled ? 'Hẹn giờ' : 'Đang đăng'}</ToneBadge>
      </div>
      {scheduled && canEdit && (
        <div className="mt-1 flex flex-wrap items-start gap-2">
          {when === null ? (
            <>
              <button type="button" className={BTN_XS_SECONDARY} disabled={run.isPending} onClick={() => setWhen(isoToLocal(a.scheduledAt!))}>
                Đổi giờ
              </button>
              <button type="button" className={BTN_XS_DANGER} disabled={run.isPending} onClick={() => void onCancel()}>
                Huỷ hẹn
              </button>
            </>
          ) : (
            <>
              <VnDateTimeInput value={when} onChange={setWhen} onPendingChange={setTyping} ariaLabel="Giờ đăng mới" className={FIELD_XS} disabled={run.isPending} />
              <button type="button" className={BTN_XS_PRIMARY} disabled={!when || typing || passed || run.isPending} onClick={() => run.mutate(when)}>
                {run.isPending ? 'Đang lưu…' : 'Lưu giờ'}
              </button>
              <button type="button" className={BTN_XS_SECONDARY} disabled={run.isPending} onClick={() => setWhen(null)}>
                Thôi
              </button>
            </>
          )}
        </div>
      )}
      {passed && <p className="mt-1 text-xs text-danger-fg">Giờ này đã qua. Chọn giờ khác.</p>}
      {(run.isError || wentLive) && (
        <p role="alert" className="mt-1 text-xs text-danger-fg">
          {wentLive ? ALREADY_LIVE : actionErrorText(run.error)}
        </p>
      )}
      {dialog}
    </li>
  );
}
