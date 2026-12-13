'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Camera, ScanLine, Trash2 } from 'lucide-react';
import { extractClaimCode } from '@tubutree/app-core/claim-code';
import { Button } from '@/components/mini/button';
import { CLAIM_BARCODE_FORMATS } from '@/components/points/claim-scan-button';
import { ApiError } from '@/lib/client-api';
import { useCameraAvailable, useCameraScan } from '@/lib/code-scan';
import { lookupPackingCode, type PackingLookupResult } from './packing-api';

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
  photosTitle: 'Ảnh đóng gói',
  photosAdd: 'Chụp ảnh',
  photosNote: 'Ảnh chỉ xem tạm trên máy này. Chưa lưu lên hệ thống.',
  photoRemove: 'Bỏ ảnh',
} as const;

const MAX_PHOTOS = 6;
const KIND_LABEL: Record<'ORDER' | 'EXTERNAL_ORDER', string> = { ORDER: 'Đơn web Tubu', EXTERNAL_ORDER: 'Đơn sàn' };

type Matched = Extract<PackingLookupResult, { result: 'MATCHED' }>;
type Phase = { kind: 'idle' } | { kind: 'loading' } | { kind: 'unmatched' } | { kind: 'disabled' } | { kind: 'failed' } | { kind: 'matched'; order: Matched };

export function PackingDesk() {
  const [value, setValue] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [scanning, setScanning] = useState(false);
  const [scanHint, setScanHint] = useState<string | null>(null);
  const [photos, setPhotos] = useState<{ id: number; url: string }[]>([]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const nextId = useRef(1);
  const urls = useRef<string[]>([]);
  const cameraOk = useCameraAvailable();

  useEffect(
    () => () => {
      urls.current.forEach((u) => URL.revokeObjectURL(u));
    },
    [],
  );

  async function search(raw: string) {
    const code = raw.trim();
    if (!code) return;
    setPhase({ kind: 'loading' });
    clearPhotos();
    try {
      const r = await lookupPackingCode(code);
      setPhase(r.result === 'MATCHED' ? { kind: 'matched', order: r } : { kind: 'unmatched' });
    } catch (e) {
      setPhase({ kind: e instanceof ApiError && e.status === 404 ? 'disabled' : 'failed' });
    }
  }

  function clearPhotos() {
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    urls.current = [];
    setPhotos([]);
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

  const addPhoto = (files: FileList | null) => {
    const picked = Array.from(files ?? []).slice(0, MAX_PHOTOS - photos.length);
    if (picked.length === 0) return;
    const added = picked.map((f) => {
      const url = URL.createObjectURL(f);
      urls.current.push(url);
      return { id: nextId.current++, url };
    });
    setPhotos((p) => [...p, ...added]);
  };

  const removePhoto = (id: number) => {
    setPhotos((p) => {
      const gone = p.find((x) => x.id === id);
      if (gone) {
        URL.revokeObjectURL(gone.url);
        urls.current = urls.current.filter((u) => u !== gone.url);
      }
      return p.filter((x) => x.id !== id);
    });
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
            <dd className="font-medium">{phase.order.status}</dd>
            {phase.order.channel && (
              <>
                <dt className="text-stone-600">Kênh</dt>
                <dd className="font-medium">{phase.order.channel}</dd>
              </>
            )}
            <dt className="text-stone-600">Số dòng hàng</dt>
            <dd className="font-medium tabular-nums">{phase.order.itemCount ?? 'Chưa rõ'}</dd>
          </dl>

          <div className="space-y-2 border-t border-stone-200 pt-3">
            <h2 className="text-sm font-semibold text-stone-800">{PACKING_COPY.photosTitle}</h2>
            <ul className="grid grid-cols-3 gap-2">
              {photos.map((p) => (
                <li key={p.id} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element -- ảnh blob cục bộ, next/image không đọc được */}
                  <img src={p.url} alt="Ảnh đóng gói" className="aspect-square w-full rounded-lg object-cover" />
                  <button
                    type="button"
                    onClick={() => removePhoto(p.id)}
                    aria-label={PACKING_COPY.photoRemove}
                    className="absolute right-1 top-1 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-stone-800"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            {photos.length < MAX_PHOTOS && (
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-800">
                <Camera className="h-4 w-4" aria-hidden />
                {PACKING_COPY.photosAdd}
                <input type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={(e) => { addPhoto(e.target.files); e.target.value = ''; }} />
              </label>
            )}
            <p className="text-xs text-stone-600">{PACKING_COPY.photosNote}</p>
          </div>
        </section>
      )}
    </div>
  );
}
