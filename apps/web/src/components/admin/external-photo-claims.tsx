'use client';

import { useState } from 'react';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { formatVnNumber } from '@tubutree/app-core/number-format';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  approveExternalPhotoClaim,
  getExternalPhotoClaimPhotos,
  invalidateInbox,
  listExternalPhotoClaims,
  rejectExternalPhotoClaim,
  type AdminExternalPhotoClaimListResponse,
  type AdminExternalPhotoClaimRow,
  type ExternalPhotoVoidCode,
} from '@/lib/admin-client';
import { CopyButton } from '@/components/copy-button';
import { formatDateTime } from '@/lib/format-date';
import { useConfirm } from './confirm-dialog';
import { BTN_XS_DANGER, BTN_XS_PRIMARY, BTN_XS_SECONDARY, FIELD_XS, LoadError, Notice, ToneBadge } from './ui';

export const PHOTO_CHANNEL_LABEL: Record<AdminExternalPhotoClaimRow['channel'], string> = {
  shopee: 'Shopee',
  tiktok: 'TikTok Shop',
  lazada: 'Lazada',
  other: 'Sàn khác',
};

/** Nhãn lý do từ chối cho nhân viên chọn; câu gửi khách do máy chủ chọn theo mã (không gửi chữ gõ tự do). */
export const PHOTO_VOID_LABEL: Record<ExternalPhotoVoidCode, string> = {
  UNCLEAR_PHOTO: 'Ảnh không rõ mã hoặc trạng thái đơn',
  NOT_DELIVERED: 'Đơn chưa giao thành công, đã huỷ hoặc hoàn',
  NOT_TUBU: 'Đơn không có sản phẩm Tubu Tree',
  DUPLICATE: 'Đã tích trước đó',
  TOO_OLD: 'Đơn quá hạn tích điểm',
};

const errCode = (e: unknown): string | null => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c : null;
};
const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : 'Thao tác thất bại, thử lại sau.');

/** Điểm gợi ý = tỉ lệ đơn sàn × giá trị đơn, làm tròn xuống (1 điểm = 1đ), cùng công thức máy chủ. */
export function suggestPoints(orderValue: number | null, earnPct: number): number | null {
  if (orderValue === null || !(orderValue > 0)) return null;
  return Math.floor((orderValue * earnPct) / 100);
}

const parseIntInput = (raw: string): number | null => {
  const digits = raw.replace(/[.,\s]/g, '');
  if (!/^\d{1,10}$/.test(digits)) return null;
  const n = Number(digits);
  return n > 0 ? n : null;
};

/**
 * R52: yêu cầu tích điểm bằng ảnh đơn (sàn chưa nối Pancake). Mỗi dòng: sao chép mã và SĐT, mở link tra vận đơn (nếu biết mẫu), xem ảnh to,
 * nhập giá trị đơn để có điểm gợi ý, nhập điểm rồi duyệt; hoặc từ chối theo lý do có sẵn. Điểm vượt mức thường gặp phải xác nhận lần hai.
 */
export function ExternalPhotoClaimsSection({ canAct }: { canAct: boolean }) {
  const list = useQuery({ queryKey: ['admin-external-photo-claims', 'REVIEW'], queryFn: () => listExternalPhotoClaims('REVIEW') });
  const rows = list.data?.data ?? [];
  if (list.isSuccess && list.data.reviewCount === 0) return null;
  return (
    <section className="space-y-2 rounded-card border border-warning-fg bg-stone-0 p-3" data-photo-claims aria-label="Ảnh đơn chờ duyệt">
      <h3 className="text-sm font-semibold text-stone-900">
        Ảnh đơn chờ duyệt (sàn chưa nối Pancake)
        {list.data && (
          <span data-photo-count className="ml-2 rounded-full bg-warning-fg px-1.5 text-xs tabular-nums text-stone-0">
            {list.data.reviewCount}
          </span>
        )}
      </h3>
      <p className="text-xs text-stone-600">
        Mã đơn không có trên Pancake nên khách gửi ảnh đơn. Sao chép mã, tra trên trang quản lý sàn, nhập giá trị đơn và số điểm rồi duyệt. Khách chưa có tài
        khoản thì điểm được giữ và cộng khi khách đăng nhập bằng đúng SĐT.
      </p>
      {list.isLoading && <p className="text-sm text-stone-500">Đang tải…</p>}
      {list.isError && (
        <LoadError onRetry={() => void list.refetch()} retrying={list.isFetching}>
          Không tải được ảnh đơn chờ duyệt.
        </LoadError>
      )}
      {list.data && (
        <ul className="space-y-2">
          {rows.map((r) => (
            <PhotoClaimRow key={r.id} row={r} canAct={canAct} limits={list.data} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** R61 E3: ảnh tải khi nhân viên bấm xem (danh sách chỉ có số ảnh), mỗi dòng một lần gọi. */
function PhotoStrip({ id, count, onZoom }: { id: string; count: number; onZoom: (src: string) => void }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['admin-external-photo-claim-photos', id], queryFn: () => getExternalPhotoClaimPhotos(id), enabled: open, staleTime: 10 * 60_000 });
  if (count === 0) return <p className="text-xs text-stone-500">Ảnh đã được xoá sau hạn giữ.</p>;
  if (!open) {
    return (
      <button type="button" className={BTN_XS_SECONDARY} onClick={() => setOpen(true)} data-photo-load>
        Xem {count} ảnh đơn
      </button>
    );
  }
  if (q.isError) return <LoadError onRetry={() => void q.refetch()} />;
  if (!q.data) return <p className="text-xs text-stone-500">Đang tải ảnh…</p>;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Ảnh đơn">
      {q.data.photos.map((src, i) => (
        <li key={i}>
          <button type="button" onClick={() => onZoom(src)} className="block h-20 w-20 overflow-hidden rounded-control border border-stone-200 bg-stone-100" aria-label={`Xem to ảnh ${i + 1}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={`Ảnh đơn ${i + 1}`} onError={hideBrokenImage} className="h-full w-full object-cover" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function PhotoClaimRow({ row: r, canAct, limits }: { row: AdminExternalPhotoClaimRow; canAct: boolean; limits: AdminExternalPhotoClaimListResponse }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [orderValue, setOrderValue] = useState('');
  const [points, setPoints] = useState('');
  const [note, setNote] = useState('');
  const [voidCode, setVoidCode] = useState<ExternalPhotoVoidCode | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const value = parseIntInput(orderValue);
  const suggested = suggestPoints(value, limits.earnPct);
  const mayAct = canAct && !r.own && !done;

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['admin-external-photo-claims'] }), invalidateInbox(qc)]);

  const approve = async () => {
    const p = parseIntInput(points);
    if (p === null) return setError('Nhập số điểm (số nguyên lớn hơn 0).');
    if (p > limits.hardCapPoints) return setError(`Số điểm vượt trần ${formatVnNumber(limits.hardCapPoints)} điểm cho một đơn.`);
    setBusy(true);
    setError(null);
    const body = { points: p, ...(value !== null ? { orderValue: value } : {}), ...(note.trim() ? { staffNote: note.trim() } : {}) };
    try {
      let res;
      try {
        res = await approveExternalPhotoClaim(r.id, body);
      } catch (e) {
        if (errCode(e) !== 'POINTS_CONFIRM_REQUIRED') throw e;
        const ok = await confirm({ title: 'Xác nhận số điểm', message: `${errText(e)} Cộng ${formatVnNumber(p)} điểm cho mã ${r.code}?`, confirmLabel: 'Cộng điểm' });
        if (!ok) return;
        res = await approveExternalPhotoClaim(r.id, { ...body, confirmHigh: true });
      }
      setDone(res.state === 'CREDITED' ? `Đã cộng ${formatVnNumber(res.points)} điểm.` : `Đã duyệt ${formatVnNumber(res.points)} điểm, giữ chờ khách đăng nhập.`);
      await refresh();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    if (!voidCode) return setError('Chọn lý do từ chối.');
    const ok = await confirm({ title: 'Từ chối yêu cầu', message: `Từ chối mã ${r.code}: ${PHOTO_VOID_LABEL[voidCode]}. Khách sẽ nhận câu báo theo lý do này.`, confirmLabel: 'Từ chối', tone: 'danger' });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await rejectExternalPhotoClaim(r.id, voidCode, note.trim() || undefined);
      setDone('Đã từ chối.');
      await refresh();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="space-y-2 rounded-control border border-stone-200 p-3" data-photo-claim={r.id}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <ToneBadge tone="neutral">{PHOTO_CHANNEL_LABEL[r.channel]}</ToneBadge>
        <span className="font-mono font-semibold text-stone-900" data-photo-code>
          {r.code}
        </span>
        <CopyButton text={r.code} label="Sao chép mã" />
        <span className="tabular-nums text-stone-700" data-photo-phone>
          {r.phone}
        </span>
        {!r.phoneMasked && <CopyButton text={r.phone} label="Sao chép SĐT" />}
        {r.lookupUrl && (
          <a href={r.lookupUrl} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-forest-700 underline underline-offset-2">
            Tra vận đơn
          </a>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
        <span>Gửi lúc {formatDateTime(r.createdAt)}</span>
        <ToneBadge tone={r.member ? 'success' : 'warning'}>{r.member ? 'Đã là thành viên' : 'Chưa có tài khoản: điểm giữ chờ đăng nhập'}</ToneBadge>
      </div>
      {r.autoClaimed && <Notice tone="warning">Mã này đã về Pancake và đã có yêu cầu tích tự động. Từ chối với lý do “Đã tích trước đó”.</Notice>}
      {r.own && <Notice tone="warning">Đây là yêu cầu của chính bạn (cùng tài khoản hoặc SĐT): người khác phải duyệt.</Notice>}
      {/* Ảnh đơn chỉ vai duyệt mở được (máy chủ chặn Kế toán): vai chỉ xem không có nút tải ảnh. */}
      {canAct && <PhotoStrip id={r.id} count={r.photoCount} onZoom={setZoom} />}
      {done ? (
        <p role="status" className="text-sm font-medium text-success-fg">
          {done}
        </p>
      ) : (
        canAct && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs text-stone-700">
                Giá trị đơn (đ)
                <input inputMode="numeric" maxLength={10} value={orderValue} onChange={(e) => setOrderValue(e.target.value)} className={`${FIELD_XS} mt-1 block w-32 tabular-nums`} disabled={!mayAct || busy} />
              </label>
              <label className="text-xs text-stone-700">
                Số điểm cộng
                <input inputMode="numeric" maxLength={8} value={points} onChange={(e) => setPoints(e.target.value)} className={`${FIELD_XS} mt-1 block w-28 tabular-nums`} disabled={!mayAct || busy} data-photo-points />
              </label>
              {suggested !== null && (
                <button type="button" className={BTN_XS_SECONDARY} onClick={() => setPoints(String(suggested))} disabled={!mayAct || busy} data-photo-suggest>
                  Dùng gợi ý {formatVnNumber(suggested)} điểm ({limits.earnPct}%)
                </button>
              )}
              <button type="button" className={BTN_XS_PRIMARY} onClick={() => void approve()} disabled={!mayAct || busy || r.autoClaimed} data-photo-approve>
                Duyệt &amp; cộng điểm
              </button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <select aria-label="Lý do từ chối" value={voidCode} onChange={(e) => setVoidCode(e.target.value as ExternalPhotoVoidCode | '')} className={FIELD_XS} disabled={!mayAct || busy}>
                <option value="">Chọn lý do từ chối…</option>
                {(Object.keys(PHOTO_VOID_LABEL) as ExternalPhotoVoidCode[]).map((k) => (
                  <option key={k} value={k}>
                    {PHOTO_VOID_LABEL[k]}
                  </option>
                ))}
              </select>
              <button type="button" className={BTN_XS_DANGER} onClick={() => void reject()} disabled={!mayAct || busy} data-photo-reject>
                Từ chối
              </button>
              <input aria-label="Ghi chú nội bộ" placeholder="Ghi chú nội bộ (khách không thấy)" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={`${FIELD_XS} w-full sm:w-72`} disabled={!mayAct || busy} />
            </div>
          </div>
        )
      )}
      {error && (
        <p role="alert" className="text-xs text-danger-fg">
          {error}
        </p>
      )}
      {zoom && (
        <div role="dialog" aria-modal="true" aria-label="Ảnh đơn phóng to" className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/80 p-4" onClick={() => setZoom(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom} alt="Ảnh đơn phóng to" onError={hideBrokenImage} className="max-h-full max-w-full rounded-control object-contain" />
          <button type="button" onClick={() => setZoom(null)} className={`${BTN_XS_SECONDARY} absolute right-4 top-4`}>
            Đóng
          </button>
        </div>
      )}
      {dialog}
    </li>
  );
}
