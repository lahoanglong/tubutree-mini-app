'use client';

import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, PackageCheck, ScanLine } from 'lucide-react';
import { extractClaimCode } from '@tubutree/app-core/claim-code';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { Button } from '@/components/mini/button';
import { CLAIM_BARCODE_FORMATS } from '@/components/points/claim-scan-button';
import { invalidateInbox, updateOrderStatus } from '@/lib/admin-client';
import { actionErrorText } from '@/lib/admin-error-text';
import { ApiError } from '@/lib/client-api';
import { useCameraAvailable, useCameraScan } from '@/lib/code-scan';
import { ORDER_STATUS_LABELS } from '@/lib/export-csv';
import { ORDER_STATUS_LABEL as EXTERNAL_STATUS_LABELS } from '@/lib/external-claims';
import { PackingPhotoError, listPackingPhotos, lookupPackingCode, uploadPackingPhoto, type PackingLookupResult, type PackingPhoto } from './packing-api';

export const PACKING_COPY = {
  inputLabel: 'Mã đơn hoặc mã vận đơn',
  inputHint: 'Quét bằng súng, camera, hoặc gõ mã',
  lookup: 'Tra mã',
  scan: 'Quét bằng camera',
  scanStop: 'Tắt camera',
  looking: 'Đang tra…',
  unmatched: 'Không thấy đơn với mã này. Kiểm tra lại mã trên phiếu.',
  disabled: 'Màn đóng gói đang tắt. Báo quản trị bật khi cần.',
  failed: 'Không tra được. Thử lại.',
  noCode: 'Không đọc được mã. Quét lại hoặc gõ tay.',
  itemsTitle: 'Món trong đơn',
  giftTag: 'Quà tặng',
  packDone: 'Đã đóng gói',
  photosTitle: 'Ảnh đóng gói',
  photosAdd: 'Chụp ảnh',
  photosNote: 'Ảnh tự lưu vào đơn ngay sau khi chụp. Mỗi đơn tối đa 10 ảnh.',
  photoUploading: 'Đang lưu ảnh…',
  photoSaved: 'Đã lưu ảnh vào đơn.',
  photoFailUpload: 'Chưa lưu được ảnh. Kiểm tra mạng rồi chụp lại.',
  photoFailSave: 'Ảnh đã tải lên nhưng chưa ghi được vào đơn. Chụp lại.',
  photoFailFull: 'Đơn này đã đủ 10 ảnh.',
  photoFailUnconfigured: 'Chưa bật được lưu ảnh. Báo quản trị.',
  photosLoadFailed: 'Không tải được ảnh đã lưu.',
} as const;

const MAX_PHOTOS = 10;
const KIND_LABEL: Record<'ORDER' | 'EXTERNAL_ORDER', string> = { ORDER: 'Đơn web Tubu', EXTERNAL_ORDER: 'Đơn sàn' };

/** Máy chủ từ chối vì đơn đã đổi ở nơi khác: tra lại để màn hiện đúng trạng thái mới. */
const STALE_ORDER_STATUSES: readonly number[] = [400, 404, 409];

type Matched = Extract<PackingLookupResult, { result: 'MATCHED' }>;
const statusLabel = (o: Matched) => (o.kind === 'ORDER' ? ORDER_STATUS_LABELS : EXTERNAL_STATUS_LABELS)[o.status] ?? o.status;
type Phase = { kind: 'idle' } | { kind: 'loading' } | { kind: 'unmatched' } | { kind: 'disabled' } | { kind: 'failed' } | { kind: 'matched'; order: Matched };

export function PackingDesk() {
  const [value, setValue] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [scanning, setScanning] = useState(false);
  const [scanHint, setScanHint] = useState<string | null>(null);
  const [photos, setPhotos] = useState<PackingPhoto[]>([]);
  const [pending, setPending] = useState(0);
  const [photoMsg, setPhotoMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  // Đơn đang hiện: bài tải ảnh/danh sách về muộn của đơn trước không được chen vào đơn mới.
  const activeCode = useRef<string | null>(null);
  const [packMsg, setPackMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  // Đơn bấm "Đã đóng gói" bị từ chối khi nhân viên đã quét sang đơn khác: phải báo, không thì gói bị gửi đi mà đơn chưa đổi. Tra lại đơn đó thì hết báo.
  const [missedPacks, setMissedPacks] = useState<{ code: string; text: string }[]>([]);
  const lookupTurn = useRef(0);
  const searchedValue = useRef('');
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraOk = useCameraAvailable();
  const qc = useQueryClient();

  const pack = useLockedMutation(
    {
      mutationFn: (code: string) => updateOrderStatus(code, 'PACKED'),
      onSuccess: (_order, code) => {
        void invalidateInbox(qc);
        void qc.invalidateQueries({ queryKey: ['admin-orders'] });
        if (activeCode.current !== code) return;
        setPhase((p) => (p.kind === 'matched' ? { kind: 'matched', order: { ...p.order, status: 'PACKED', canPack: false, blockReason: null } } : p));
        setPackMsg({ tone: 'ok', text: `Đã đóng gói đơn ${code}. Quét đơn tiếp theo.` });
        setValue((v) => (v === searchedValue.current ? '' : v));
        // Bàn có súng quét: con trỏ về lại ô mã để quét tiếp. Điện thoại thì không, vì bàn phím bật lên che màn hình.
        if (window.matchMedia?.('(pointer: fine)').matches) inputRef.current?.focus();
      },
      onError: async (e, code) => {
        if (activeCode.current !== code) {
          setMissedPacks((m) => [...m.filter((x) => x.code !== code), { code, text: actionErrorText(e) }]);
          return;
        }
        setPackMsg({ tone: 'error', text: actionErrorText(e) });
        if (!(e instanceof ApiError) || !STALE_ORDER_STATUSES.includes(e.status)) return;
        const fresh = await lookupPackingCode(code).catch(() => null);
        if (fresh?.result === 'MATCHED' && activeCode.current === code) setPhase({ kind: 'matched', order: fresh });
      },
    },
    (code) => code,
  );

  async function search(raw: string) {
    const code = raw.trim();
    if (!code) return;
    searchedValue.current = raw;
    const turn = ++lookupTurn.current;
    setPackMsg(null);
    setPhase({ kind: 'loading' });
    activeCode.current = null;
    setPhotos([]);
    setPending(0);
    setPhotoMsg(null);
    try {
      const r = await lookupPackingCode(code);
      if (turn !== lookupTurn.current) return;
      if (r.result !== 'MATCHED') {
        setPhase({ kind: 'unmatched' });
        return;
      }
      activeCode.current = r.code;
      setMissedPacks((m) => m.filter((x) => x.code !== r.code));
      setPhase({ kind: 'matched', order: r });
      listPackingPhotos(r.code).then(
        (list) => {
          if (activeCode.current === r.code) setPhotos(list);
        },
        () => {
          if (activeCode.current === r.code) setPhotoMsg({ tone: 'error', text: PACKING_COPY.photosLoadFailed });
        },
      );
    } catch (e) {
      if (turn !== lookupTurn.current) return;
      setPhase({ kind: e instanceof ApiError && e.status === 404 ? 'disabled' : 'failed' });
    }
  }

  useCameraScan({
    open: scanning,
    videoRef,
    formats: CLAIM_BARCODE_FORMATS,
    onValues: (values) => {
      for (const v of values) {
        const parsed = extractClaimCode(v);
        if (parsed.kind === 'code' && parsed.code) {
          setScanning(false);
          setScanHint(null);
          setValue(parsed.code);
          void search(parsed.code);
          return true;
        }
      }
      setScanHint(PACKING_COPY.noCode);
      return false;
    },
    onError: () => {
      setScanning(false);
      setScanHint(PACKING_COPY.noCode);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void search(value);
  };

  const addPhotos = async (files: FileList | null, code: string) => {
    const picked = Array.from(files ?? []).slice(0, Math.max(0, MAX_PHOTOS - photos.length - pending));
    if (picked.length === 0) return;
    setPhotoMsg(null);
    setPending((n) => n + picked.length);
    // Lần lượt từng ảnh: không dội nhiều lượt ký cùng lúc, và ảnh lỗi không làm mất ảnh đã lưu.
    for (const f of picked) {
      try {
        const saved = await uploadPackingPhoto(code, f);
        if (activeCode.current !== code) return;
        setPhotos((p) => (p.some((x) => x.id === saved.id) ? p : [...p, saved]));
        setPhotoMsg({ tone: 'ok', text: PACKING_COPY.photoSaved });
      } catch (e) {
        if (activeCode.current !== code) return;
        const reason = e instanceof PackingPhotoError ? e.reason : 'upload';
        setPhotoMsg({
          tone: 'error',
          text: reason === 'unconfigured' ? PACKING_COPY.photoFailUnconfigured : reason === 'full' ? PACKING_COPY.photoFailFull : reason === 'save' ? PACKING_COPY.photoFailSave : PACKING_COPY.photoFailUpload,
        });
      } finally {
        if (activeCode.current === code) setPending((n) => Math.max(0, n - 1));
      }
    }
  };

  const message = phase.kind === 'unmatched' ? PACKING_COPY.unmatched : phase.kind === 'disabled' ? PACKING_COPY.disabled : phase.kind === 'failed' ? PACKING_COPY.failed : null;

  return (
    <div className="space-y-4" data-packing-desk>
      <form onSubmit={submit} className="space-y-2">
        <label htmlFor="packing-code" className="block text-sm font-semibold text-stone-800">
          {PACKING_COPY.inputLabel}
        </label>
        <input
          id="packing-code"
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={PACKING_COPY.inputHint}
          autoFocus
          autoComplete="off"
          autoCapitalize="characters"
          enterKeyHint="search"
          maxLength={64}
          className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-base"
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={phase.kind === 'loading' || value.trim() === ''}>
            {phase.kind === 'loading' ? PACKING_COPY.looking : PACKING_COPY.lookup}
          </Button>
          {cameraOk && (
            <Button variant="secondary" icon={ScanLine} onPress={() => setScanning((s) => !s)}>
              {scanning ? PACKING_COPY.scanStop : PACKING_COPY.scan}
            </Button>
          )}
        </div>
      </form>

      {scanning && (
        <div className="overflow-hidden rounded-xl bg-stone-900">
          <video ref={videoRef} muted playsInline className="aspect-[4/3] w-full object-cover" aria-label="Khung quét mã" />
        </div>
      )}
      {scanHint && (
        <p role="status" className="text-sm text-stone-700">
          {scanHint}
        </p>
      )}
      {missedPacks.map((m) => (
        <p key={m.code} role="alert" className="break-words rounded-xl bg-danger-bg px-3 py-2 text-sm font-medium text-danger-fg">
          Đơn {m.code} chưa đóng gói được: {m.text} Quét lại đơn này.
        </p>
      ))}
      {message && (
        <p role="status" className="rounded-xl bg-stone-100 px-3 py-2 text-sm text-stone-800">
          {message}
        </p>
      )}

      {phase.kind === 'matched' && (
        <section aria-label="Đơn vừa tra" className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4" data-packing-order>
          <div>
            <p className="text-xs font-medium text-stone-600">{KIND_LABEL[phase.order.kind]}</p>
            <p className="break-all font-display text-lg font-semibold tabular-nums">{phase.order.code}</p>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            <dt className="text-stone-600">Trạng thái</dt>
            <dd className="font-medium">{statusLabel(phase.order)}</dd>
            {phase.order.channel && (
              <>
                <dt className="text-stone-600">Kênh</dt>
                <dd className="font-medium">{phase.order.channel}</dd>
              </>
            )}
            {!phase.order.items && (
              <>
                <dt className="text-stone-600">Số dòng hàng</dt>
                <dd className="font-medium tabular-nums">{phase.order.itemCount ?? 'Chưa rõ'}</dd>
              </>
            )}
          </dl>

          {phase.order.blockReason && (
            <p role="alert" className="rounded-xl bg-danger-bg px-3 py-2 text-sm font-medium text-danger-fg">
              {phase.order.blockReason}
            </p>
          )}

          {phase.order.items && phase.order.items.length > 0 && (
            <div className="border-t border-stone-200 pt-3">
              <h2 className="text-sm font-semibold text-stone-800">
                {PACKING_COPY.itemsTitle} ({phase.order.items.reduce((sum, i) => sum + i.quantity, 0)})
              </h2>
              <ul className="mt-1 divide-y divide-stone-100" data-packing-items>
                {phase.order.items.map((i, n) => (
                  <li key={n} className="flex items-start gap-3 py-2">
                    <span className="min-w-[2.5rem] shrink-0 text-lg font-bold tabular-nums leading-6 text-stone-900">{i.quantity}×</span>
                    <span className="min-w-0 flex-1 break-words text-base leading-6 text-stone-900">
                      {i.name}
                      {i.variant && <span className="block text-sm text-stone-600">{i.variant}</span>}
                    </span>
                    {i.gift && <span className="shrink-0 rounded-full bg-success-bg px-2 text-xs font-medium leading-6 text-success-fg">{PACKING_COPY.giftTag}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-2 border-t border-stone-200 pt-3">
            <h2 className="text-sm font-semibold text-stone-800">{PACKING_COPY.photosTitle}</h2>
            <ul className="grid grid-cols-3 gap-2">
              {photos.map((p) => (
                <li key={p.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- ảnh Cloudinary của đơn, hiển thị nguyên bản */}
                  <img src={p.url} alt="Ảnh đóng gói" className="aspect-square w-full rounded-lg object-cover" loading="lazy" onError={hideBrokenImage} />
                </li>
              ))}
            </ul>
            {photos.length + pending < MAX_PHOTOS && (
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-800">
                <Camera className="h-4 w-4" aria-hidden />
                {pending > 0 ? PACKING_COPY.photoUploading : PACKING_COPY.photosAdd}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  multiple
                  disabled={pending > 0}
                  className="sr-only"
                  onChange={(e) => {
                    const files = e.target.files;
                    e.target.value = '';
                    void addPhotos(files, phase.order.code);
                  }}
                />
              </label>
            )}
            {photoMsg && (
              <p role={photoMsg.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${photoMsg.tone === 'error' ? 'text-danger-fg' : 'text-success-fg'}`}>
                {photoMsg.text}
              </p>
            )}
            <p className="text-xs text-stone-600">{PACKING_COPY.photosNote}</p>
          </div>

          {(phase.order.canPack || packMsg) && (
            <div className="sticky bottom-0 z-10 -mx-4 -mb-4 space-y-2 rounded-b-2xl border-t border-stone-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {packMsg && (
                <p role={packMsg.tone === 'error' ? 'alert' : 'status'} className={`text-sm font-medium ${packMsg.tone === 'error' ? 'text-danger-fg' : 'text-success-fg'}`}>
                  {packMsg.text}
                </p>
              )}
              {phase.order.canPack && (
                <Button
                  fullWidth
                  size="lg"
                  icon={PackageCheck}
                  loading={pack.isPending && pack.variables === phase.order.code}
                  onPress={() => {
                    setPackMsg(null);
                    pack.mutate(phase.order.code);
                  }}
                >
                  {PACKING_COPY.packDone}
                </Button>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
