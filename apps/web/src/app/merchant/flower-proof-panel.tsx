'use client';

import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera } from 'lucide-react';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { signedUploadEndpoint, signedUploadFields } from '@tubutree/app-core/review-upload-sign';
import { addFlowerProof, listFlowerProofs, signFlowerProof } from '@/lib/merchant-client';
import { readAndCompressImage } from '@/lib/image-compress';
import { formatDateTime } from '@/lib/format-date';
import { actionErrorText } from '@/lib/error-text';
import { withDeadline } from '@/lib/with-deadline';
import { BTN_XS_SECONDARY, FIELD_XS, ToneBadge } from '@/components/admin/ui';

/** Bằng ảnh đại diện và ảnh đánh giá (`cloudinary-upload.ts`): đủ cho ảnh đã nén qua 3G yếu. */
const UPLOAD_TIMEOUT_MS = 120_000;

const DECISION_LABEL = { APPROVED: 'Khách đã duyệt', CHANGE_REQUEST: 'Khách muốn chỉnh' } as const;

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body = ''] = dataUrl.split(',');
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: /data:([^;]+)/.exec(head ?? '')?.[1] ?? 'image/jpeg' });
}

/** Nén ảnh, tải thẳng lên Cloudinary bằng chữ ký riêng của gian hàng, rồi báo máy chủ lưu URL (máy chủ chỉ nhận URL do chính gian hàng tải cho chính đơn này). */
async function uploadFlowerProof(orderId: string, file: File, note: string) {
  const sig = await signFlowerProof(orderId);
  if (!sig.enabled) throw new Error('Chưa cấu hình lưu ảnh. Báo Tubu Tree giúp bạn nhé.');
  const blob = dataUrlToBlob(await readAndCompressImage(file));
  const form = new FormData();
  Object.entries(signedUploadFields(sig)).forEach(([k, v]) => form.append(k, v));
  form.append('file', blob, 'flower-proof.jpg');
  const secureUrl = await withDeadline(UPLOAD_TIMEOUT_MS, async (signal) => {
    const res = await fetch(signedUploadEndpoint(sig), { method: 'POST', body: form, signal });
    return res.ok ? ((await res.json()) as { secure_url?: unknown }).secure_url : null;
  }).catch((e: unknown) => {
    if ((e as { name?: unknown } | null)?.name === 'AbortError') return null;
    throw e;
  });
  if (typeof secureUrl !== 'string') throw new Error('Tải ảnh lên chưa được, bạn thử lại nhé.');
  return addFlowerProof(orderId, secureUrl, note);
}

/**
 * Khối "Ảnh bó hoa" ở thẻ đơn của gian hàng Hoa: chụp/chọn ảnh bó hoa thật trước khi giao, khách thấy ngay ở trang theo dõi đơn và duyệt hoặc góp ý.
 * Hiện góp ý của khách trên ảnh mới nhất để gian hàng chỉnh rồi tải ảnh mới. Phía khách: `apps/web/src/components/orders/flower-proof-card.tsx`.
 */
export function FlowerProofPanel({ orderId, canUpload }: { orderId: string; canUpload: boolean }) {
  const qc = useQueryClient();
  const key = ['merchant-flower-proof', orderId];
  const q = useQuery({ queryKey: key, queryFn: () => listFlowerProofs(orderId), staleTime: 15_000 });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const proofs = q.data ?? [];
  const latest = proofs[0];
  if (!canUpload && proofs.length === 0) return null;

  const onFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      qc.setQueryData(key, await uploadFlowerProof(orderId, file, note.trim()));
      setNote('');
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : actionErrorText(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div data-testid="flower-proof-panel" className="mt-3 rounded-control border border-stone-200 bg-stone-50 p-3">
      <p className="text-xs font-medium text-stone-700">Ảnh bó hoa gửi khách xem</p>
      {latest && (
        <div className="mt-2 flex items-start gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- ảnh Cloudinary do chính gian hàng tải */}
          <img src={latest.url} alt="Ảnh bó hoa mới nhất" loading="lazy" onError={hideBrokenImage} className="h-20 w-20 flex-none rounded-control object-cover" />
          <div className="min-w-0 text-xs text-stone-700">
            <p>Gửi lúc {formatDateTime(latest.createdAt)}</p>
            {latest.decision ? (
              <p className="mt-1">
                <ToneBadge tone={latest.decision === 'APPROVED' ? 'success' : 'warning'}>{DECISION_LABEL[latest.decision]}</ToneBadge>
              </p>
            ) : (
              <p className="mt-1 text-stone-500">Chờ khách xem</p>
            )}
            {latest.decision === 'CHANGE_REQUEST' && latest.feedback && <p className="mt-1 font-medium text-stone-900">“{latest.feedback}”</p>}
          </div>
        </div>
      )}
      {canUpload && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 text-xs font-medium text-stone-700">
            Ghi chú cho khách (không bắt buộc)
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Bó hoa hồng kem, gói giấy kraft" className={`mt-1 w-full ${FIELD_XS}`} />
          </label>
          <input ref={input} type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Chọn ảnh bó hoa" onChange={(e) => void onFile(e.target.files?.[0])} />
          <button type="button" aria-disabled={busy || undefined} onClick={() => !busy && input.current?.click()} className={`${BTN_XS_SECONDARY} aria-disabled:opacity-50`}>
            <Camera className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            {busy ? 'Đang gửi…' : latest ? 'Gửi ảnh mới' : 'Chụp và gửi ảnh'}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-danger-fg">
          {error}
        </p>
      )}
    </div>
  );
}
