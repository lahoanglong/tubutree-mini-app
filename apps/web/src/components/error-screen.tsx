'use client';

import { ERROR_GENERIC } from '@tubutree/app-core/error-generic';
import { useChunkRecovery } from '@/lib/use-chunk-recovery';
import { useClientErrorReport } from '@/lib/use-client-error-report';
import { DEFAULT_HOTLINE, hotlineTelHref } from '@/lib/support-hotline-default';
import { BTN_PRIMARY } from '@/lib/btn-primary';
import { TriangleAlertIcon } from '@/components/triangle-alert-icon';

/**
 * Mã tham chiếu ngắn từ `error.digest` của Next (khớp dòng log máy chủ), để khách đọc cho hỗ trợ. Chỉ nhận chữ số/chữ/gạch; rỗng, thiếu hay lạ thì không in gì (không bao giờ in "undefined").
 */
function errorReference(digest: unknown): string | null {
  return typeof digest === 'string' && /^[\w-]{1,64}$/.test(digest) ? digest.slice(0, 10) : null;
}

/**
 * Thân trang lỗi của app/error.tsx và app/global-error.tsx. Hai khung lỗi gốc nằm trong JS tải lần đầu của MỌI trang và mỗi khung là một chunk riêng
 * (webpack chép mô-đun dùng chung nhỏ hơn ngưỡng tách chunk vào từng chunk), nên tệp này chỉ nhập mô-đun nhỏ: câu lỗi từ `error-generic` (không
 * phải cả `client-copy`), lớp nút từ `btn-primary` (không phải cả bảng `ui`), icon vẽ sẵn thay cho lucide. Dòng hỗ trợ dùng hotline mặc định (không đọc cấu hình: khung lỗi gốc
 * không có QueryClientProvider, và không kéo react-query hay lucide vào chunk này).
 */
export function ErrorScreen({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Lỗi chunk: tải lại một lần nếu còn mạng; không thì hiện nút "Tải lại trang" (reset không cứu được vì lời hứa lỗi được giữ lại).
  const { chunkError, hold, message } = useChunkRecovery(error);
  useClientErrorReport(error, hold);
  if (hold) return null;
  const reference = errorReference(error.digest);
  return (
    <main data-page-error className="mx-auto max-w-3xl px-4 py-24 text-center">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-card bg-warning-bg text-warning-fg shadow-card">
        <TriangleAlertIcon />
      </div>
      <h1 className="mt-5 font-display text-2xl font-semibold text-stone-900">Có chút trục trặc</h1>
      <p className="mt-2 text-stone-700">{message ?? ERROR_GENERIC}</p>
      <button type="button" onClick={() => (chunkError ? location.reload() : reset())} className={`${BTN_PRIMARY} mt-6`}>
        {chunkError ? 'Tải lại trang' : 'Thử lại'}
      </button>
      <p className="mt-6 text-sm text-stone-600">
        Cần hỗ trợ?{' '}
        <a href={hotlineTelHref(DEFAULT_HOTLINE)} className="inline-flex min-h-11 items-center whitespace-nowrap px-2 font-semibold tabular-nums text-forest-700 underline">
          {`Gọi ${DEFAULT_HOTLINE}`}
        </a>
      </p>
      {reference && <p className="mt-1 text-xs text-stone-500">{`Mã tham chiếu: ${reference}`}</p>}
    </main>
  );
}
