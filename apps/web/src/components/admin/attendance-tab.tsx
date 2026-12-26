'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listLiveAttendance, manualCheckout, type LiveAttendance } from '@/lib/admin-client';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { useConfirm } from './confirm-dialog';
import { StaffCard } from './staff-list';
import { BTN_XS_DANGER, Notice, ToneBadge, LoadError } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { useLockedMutation } from '@/components/game/use-locked-mutation';

/** Giờ của một mốc trong ca; khác ngày của ca (quên ra ca từ hôm trước, ca qua đêm) thì kèm cả ngày. */
const at = (iso: string, day: string) => {
  const full = formatDateTime(iso);
  return full.endsWith(day) ? full.slice(0, 5) : full;
};

/** Nhân viên đang trong ca + nút "Chốt ra ca" cho người quên ra ca (ADMINOPS-17). Lương ngày đó tự tính lại. */
export function AttendanceTab() {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const q = useQuery({ queryKey: ['admin-attendance-live'], queryFn: listLiveAttendance, refetchInterval: 60_000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-attendance-live'] });
  // Chốt ra ca đổi giờ ra và lương ngày: một việc mỗi lúc (khoá ref, `isPending` chỉ đúng sau lần vẽ kế) và giữ khoá tới khi danh sách mới về
  // (tối đa `settleWithin`) để dòng vừa chốt không còn nút bấm lại được. Phiên đã đóng (400/404: nhân viên tự ra ca, tự đóng) thì tải lại rồi mới nhả.
  const close = useLockedMutation({
    mutationFn: (id: string) => manualCheckout(id),
    onSuccess: () => {
      setMsg({ tone: 'success', text: 'Đã chốt ra ca và tính lại lương ngày đó.' });
      return settleWithin(refresh());
    },
    onError: (e) => {
      setMsg({ tone: 'danger', text: actionErrorText(e) });
      return reloadWhenStale(e, refresh);
    },
  });

  const ask = async (s: LiveAttendance) => {
    if (close.isPending) return;
    const who = s.shift.staff?.fullName ?? s.shift.staff?.phone ?? 'nhân viên';
    const ok = await confirm({
      title: 'Chốt ra ca?',
      message: `Ghi giờ ra ca của ${who} là bây giờ (vào ca ${formatDateTime(s.checkinAt)}). Lương ngày ${formatDate(s.shift.workDate)} được tính lại; tháng đã chốt lương thì không chốt được.`,
      confirmLabel: 'Chốt ra ca',
      tone: 'danger',
    });
    if (ok) close.mutate(s.id);
  };

  return (
    <div className="space-y-3">
      {dialog}
      <h2 className="sr-only">Đang trong ca</h2>
      {msg && (
        <Notice tone={msg.tone} role={msg.tone === 'danger' ? 'alert' : 'status'}>
          {msg.text}
        </Notice>
      )}
      {q.isLoading && <p className="text-sm text-stone-500">Đang tải…</p>}
      {q.isError && <LoadError onRetry={() => q.refetch({ cancelRefetch: false })} retrying={q.isFetching}>Không tải được danh sách chấm công.</LoadError>}
      {q.data?.length === 0 && <p className="text-sm text-stone-500">Không có ai đang trong ca.</p>}
      <ul className="grid gap-2 lg:grid-cols-2">
        {q.data?.map((s) => {
          const day = formatDate(s.shift.workDate);
          const outside = s.outOfRangeCount > 0;
          return (
            <StaffCard
              key={s.id}
              name={s.shift.staff?.fullName ?? 'Nhân viên'}
              side={outside ? <ToneBadge tone="danger">Ngoài vùng {s.outOfRangeCount} nhịp</ToneBadge> : s.isLate ? <ToneBadge tone="warning">Đi trễ</ToneBadge> : undefined}
              sub={
                <>
                  {s.shift.staff?.phone && `${s.shift.staff.phone} · `}ca {formatDateTime(s.shift.approvedStart ?? s.shift.startAt).slice(0, 5)}–
                  {formatDateTime(s.shift.approvedEnd ?? s.shift.endAt).slice(0, 5)} ngày {day} · vào {at(s.checkinAt, day)}
                  {outside && s.isLate && <span className="text-warning-fg"> · Đi trễ</span>} · nhịp cuối {at(s.lastHeartbeatAt, day)}
                </>
              }
              actions={
                <button
                  type="button"
                  aria-busy={(close.isPending && close.variables === s.id) || undefined}
                  aria-disabled={close.isPending || undefined}
                  onClick={() => void ask(s)}
                  className={`${BTN_XS_DANGER} aria-disabled:opacity-60`}
                >
                  Chốt ra ca
                </button>
              }
            />
          );
        })}
      </ul>
    </div>
  );
}
