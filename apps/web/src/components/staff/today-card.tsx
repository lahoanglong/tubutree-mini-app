'use client';

import { useEffect, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { acceptLocationConsent, checkin, checkout, getLocationConsent, heartbeat, type AttendanceStatus } from '@tubutree/app-core/api/attendance';
import { attendanceStatusQuery } from '@tubutree/app-core/queries/attendance';
import { ApiError } from '@/lib/client-api';
import { coreHttp } from '@/lib/core-http';
import { getBrowserPosition } from '@/lib/browser-location';
import { isoToVnHHMM } from '@/lib/week';
import { ui } from '@/lib/guest-ui';
import { usePressLock } from '@/lib/use-press-lock';
import { skin } from '@/components/pro-shared/mini-skin';
import { Skeleton } from '@/components/ui/skeleton';
import { MiniAppOnlyNotice } from '@/components/mini-app-only-notice';
import { errText } from './staff-shell';

/** Nhịp heartbeat như Mini App (3 phút) và số nhịp lỗi liên tiếp tối đa trước khi dừng hẳn (không thử lại vô hạn). */
export const WEB_HEARTBEAT_MS = 3 * 60 * 1000;
export const WEB_HEARTBEAT_MAX_FAILS = 3;

/** Ca mở trên TAB NÀY (sessionStorage theo tab): chỉ tab đó được gửi heartbeat. Ca mở ở Mini App hay tab khác không bị web gửi vị trí máy tính vào. */
const OPENED_KEY = 'tt-web-checkin-session';
const rememberOpened = (id: string | null) => {
  try {
    if (id) window.sessionStorage.setItem(OPENED_KEY, id);
    else window.sessionStorage.removeItem(OPENED_KEY);
  } catch {
    /* trình duyệt chặn sessionStorage: không heartbeat, ca vẫn chạy tới hết ca */
  }
};
const openedHere = (id: string): boolean => {
  try {
    return window.sessionStorage.getItem(OPENED_KEY) === id;
  } catch {
    return false;
  }
};

const messageOf = (e: unknown) => (e instanceof Error && e.message ? e.message : errText(e));

/**
 * Heartbeat của ca đang mở trên web: mỗi 3 phút đọc vị trí rồi gửi. Máy chủ tự ra ca khi ra khỏi vùng (`closed`). Quá `WEB_HEARTBEAT_MAX_FAILS` nhịp lỗi
 * liên tiếp (mất vị trí, mất mạng, bị từ chối) thì DỪNG và báo một lần; nhịp thành công đặt lại bộ đếm. Rời trang hay ra ca thì dừng ngay.
 */
function useWebHeartbeat(openId: string | null, enabled: boolean, onClosed: (autoClosed: boolean) => void) {
  const [stopped, setStopped] = useState<string | null>(null);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  useEffect(() => {
    setStopped(null);
    if (!openId || !enabled || !openedHere(openId)) return;
    let alive = true;
    let fails = 0;
    const timer = setInterval(async () => {
      // Tab ẩn bị trình duyệt làm chậm/định vị lệch: bỏ nhịp này (máy chủ không tự đóng ca vì thiếu nhịp).
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const loc = await getBrowserPosition();
        if (!alive) return;
        const r = await heartbeat(coreHttp, loc);
        if (!alive) return;
        fails = 0;
        if (r.closed || r.open === false) {
          clearInterval(timer);
          onClosedRef.current(Boolean(r.closed));
        }
      } catch (e) {
        if (!alive) return;
        fails += 1;
        if (fails >= WEB_HEARTBEAT_MAX_FAILS) {
          clearInterval(timer);
          setStopped(`Không gửi được vị trí ${WEB_HEARTBEAT_MAX_FAILS} lần liền (${messageOf(e)}). Tải lại trang để tiếp tục, hoặc ra ca.`);
        }
      }
    }, WEB_HEARTBEAT_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [openId, enabled]);
  return stopped;
}

type Shift = AttendanceStatus['shifts'][number];

/** Các ca hôm nay chưa kết thúc (theo giờ đã duyệt nếu có), mỗi ca một nút Vào ca như Mini App: nhân viên tự chọn đúng ca mình vào. */
export function openableShifts(shifts: Shift[], now = Date.now()): Shift[] {
  return shifts.filter((s) => new Date(s.approvedEnd ?? s.endAt).getTime() > now);
}

function EnterShiftButton({ shift, disabled, onEnter }: { shift: Shift; disabled: boolean; onEnter: (id: string) => Promise<unknown> }) {
  const lock = usePressLock(() => onEnter(shift.id));
  return (
    <button type="button" onClick={lock.press} aria-busy={lock.busy || undefined} disabled={lock.busy || disabled} className={`${ui.btnPrimary} w-full`}>
      Vào ca {isoToVnHHMM(shift.approvedStart ?? shift.startAt)}–{isoToVnHHMM(shift.approvedEnd ?? shift.endAt)}
    </button>
  );
}

/**
 * Thẻ "Chấm công hôm nay". Mặc định (cờ `attendance.web_checkin_enabled` tắt, hoặc máy chủ không kiểm IP văn phòng) chỉ hiện trạng thái và chỉ dẫn mở Mini App.
 * Khi máy chủ báo `webCheckin`: nút Vào ca/Ra ca dùng vị trí trình duyệt, kèm heartbeat. Điều kiện IP/bán kính vẫn do máy chủ kiểm như Mini App:
 * ngoài Wi-Fi kho thì báo lỗi của máy chủ, không tự thử lại. Cờ đồng ý định vị (TB-24) bật thì hiện chữ đồng ý trước khi cho Vào ca.
 */
export function TodayCard() {
  const qc = useQueryClient();
  const statusQ = useQuery(attendanceStatusQuery(coreHttp));
  const open = statusQ.data?.openSession ?? null;
  const todayShifts = statusQ.data?.shifts ?? [];
  const webCheckin = statusQ.data?.webCheckin === true;
  const retry = usePressLock(() => statusQ.refetch());
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  const consentQ = useQuery({ queryKey: ['staff-location-consent'], queryFn: () => getLocationConsent(coreHttp), enabled: webCheckin, retry: false });
  const consentBlocks = consentQ.isSuccess && consentQ.data.required && !consentQ.data.accepted;
  const refresh = () => qc.invalidateQueries({ queryKey: ['attn-status'] });

  const accept = useMutation({
    mutationFn: () => acceptLocationConsent(coreHttp, consentQ.data!.textVersion),
    onSuccess: (data) => {
      qc.setQueryData(['staff-location-consent'], data);
      setNotice(null);
    },
    onError: (e) => {
      setNotice({ text: messageOf(e), tone: 'err' });
      void qc.invalidateQueries({ queryKey: ['staff-location-consent'] });
    },
  });
  const inM = useMutation({
    mutationFn: async (shiftId: string) => checkin(coreHttp, { shiftId, ...(await getBrowserPosition()) }),
    onSuccess: (data) => {
      rememberOpened(data.sessionId);
      setNotice({ text: 'Đã vào ca.', tone: 'ok' });
      return refresh();
    },
    onError: (e) => {
      setNotice({ text: messageOf(e), tone: 'err' });
      // Cờ đồng ý vừa bật khi tab đang mở: tải lại trạng thái đồng ý để hiện hộp đồng ý.
      if (e instanceof ApiError && e.code === 'staff_consent_required') void qc.invalidateQueries({ queryKey: ['staff-location-consent'] });
    },
  });
  const outM = useMutation({
    mutationFn: () => checkout(coreHttp),
    onSuccess: () => {
      rememberOpened(null);
      setNotice({ text: 'Đã ra ca.', tone: 'ok' });
      return refresh();
    },
    onError: (e) => {
      setNotice({ text: messageOf(e), tone: 'err' });
      // Ca đã đóng ở nơi khác (Mini App, admin, hết ca): tải lại để màn khớp thực tế.
      void refresh();
    },
  });
  const run = (m: () => Promise<unknown>) => {
    setNotice(null);
    return m().catch(() => undefined);
  };
  const outLock = usePressLock(() => run(() => outM.mutateAsync()));
  const acceptLock = usePressLock(() => run(() => accept.mutateAsync()));

  const heartbeatStopped = useWebHeartbeat(open?.id ?? null, webCheckin, (autoClosed) => {
    if (autoClosed) setNotice({ text: 'Đã tự ra ca (ra khỏi vùng công ty).', tone: 'ok' });
    rememberOpened(null);
    void refresh();
  });

  const enterable = openableShifts(todayShifts);

  return (
    <section aria-label="Chấm công hôm nay" className={`p-4 ${skin.card}`}>
      <div className="flex items-center gap-2">
        <MapPin className="h-5 w-5 text-forest-600" aria-hidden="true" />
        <h2 className={skin.cardTitle}>Chấm công hôm nay</h2>
      </div>

      {statusQ.isLoading && <Skeleton height={40} style={{ marginTop: 8 }} />}

      {statusQ.isError && !statusQ.data && (
        <div role="alert" className="mt-2">
          <p className={ui.error}>Không tải được trạng thái chấm công. {errText(statusQ.error)}</p>
          <button type="button" onClick={retry.press} aria-busy={retry.busy || undefined} aria-disabled={retry.busy || undefined} className={ui.btnText}>
            Tải lại trạng thái
          </button>
        </div>
      )}

      {statusQ.data && (
        <div className="mt-2 text-sm tabular-nums text-stone-800">
          {open ? (
            <p>
              Đang trong ca · vào lúc {isoToVnHHMM(open.checkinAt)}
              {open.isLate ? ' · đi trễ' : ''}
            </p>
          ) : todayShifts.length === 0 ? (
            <p className="text-stone-700">Hôm nay bạn không có ca đã duyệt.</p>
          ) : (
            <ul className="space-y-1">
              {todayShifts.map((s) => (
                <li key={s.id}>
                  Ca {isoToVnHHMM(s.approvedStart ?? s.startAt)}–{isoToVnHHMM(s.approvedEnd ?? s.endAt)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <p className="mt-2 text-xs text-stone-600">Cần ở đúng mạng WiFi công ty & trong vùng để chấm công.</p>

      {webCheckin && statusQ.data && (
        <div className="mt-3 grid gap-2" data-testid="web-checkin">
          {consentBlocks && consentQ.data && (
            <div className="rounded-control bg-stone-50 p-3" data-testid="web-checkin-consent">
              <p className="text-sm text-stone-800">{consentQ.data.text}</p>
              <button type="button" onClick={acceptLock.press} aria-busy={acceptLock.busy || undefined} disabled={acceptLock.busy} className={`${ui.btnPrimary} mt-2 w-full`}>
                Tôi đồng ý
              </button>
            </div>
          )}
          {open ? (
            <button type="button" onClick={outLock.press} aria-busy={outLock.busy || undefined} disabled={outLock.busy} className={`${ui.btnPrimary} w-full`}>
              Ra ca
            </button>
          ) : (
            enterable.map((sh) => <EnterShiftButton key={sh.id} shift={sh} disabled={consentBlocks || consentQ.isPending || inM.isPending} onEnter={(id) => run(() => inM.mutateAsync(id))} />)
          )}
          {notice && (notice.tone === 'err' ? <p role="alert" className={ui.error}>{notice.text}</p> : <p role="status" className="text-sm font-medium text-success-fg">{notice.text}</p>)}
          {heartbeatStopped && <p role="alert" className={ui.error}>{heartbeatStopped}</p>}
        </div>
      )}

      {statusQ.data && !webCheckin && (open || todayShifts.length > 0) && <MiniAppOnlyNotice miniappPath="/staff" compact />}
    </section>
  );
}
