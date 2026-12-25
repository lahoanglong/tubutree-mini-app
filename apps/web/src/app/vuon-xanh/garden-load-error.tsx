'use client';

import { useEffect, useState } from 'react';
import { errorStatus } from '@tubutree/app-core/api/error-status';
import { AuthLoading } from '@/components/login-required';
import { ErrorState } from '@/components/ui/error-state';
import { usePressLock } from '@/lib/use-press-lock';

interface PartQuery {
  data: unknown;
  isError: boolean;
  error: unknown;
  fetchStatus: string;
  refetch: () => Promise<unknown>;
}

/** 404 là phần đó đang tắt cờ ở máy chủ, không phải lỗi. `paused`: mất mạng thì React Query treo truy vấn chờ mạng chứ không báo lỗi. */
const broken = (q: PartQuery) => q.data === undefined && (q.fetchStatus === 'paused' || (q.isError && errorStatus(q.error) !== 404));

/**
 * Các khối phụ của Vườn tự ẩn khi không có dữ liệu, nên tải hỏng thì trông như không có gì. Một dòng chung cho mọi khối của tab đang mở; bấm chỉ tải lại phần hỏng.
 * Luôn nằm trong cây: truy vấn đang tải lại không còn là lỗi, dòng ở lại nhờ `busy` để khách thấy đang thử.
 */
export function GardenPartError({ parts }: { parts: readonly PartQuery[] }) {
  const failed = parts.filter(broken);
  const { press, busy } = usePressLock(() => Promise.all(failed.map((q) => q.refetch())));
  if (failed.length === 0 && !busy) return null;
  return (
    <div role="alert" data-testid="garden-part-error" className="flex items-center justify-between gap-3 rounded-control bg-warning-bg pl-3 text-sm text-warning-fg">
      <span>Một phần Vườn Xanh chưa tải được.</span>
      <button
        type="button"
        onClick={press}
        aria-busy={busy || undefined}
        aria-disabled={busy || undefined}
        className="min-h-11 flex-none px-3 font-semibold underline underline-offset-2 aria-disabled:opacity-60"
      >
        Thử lại
      </button>
    </div>
  );
}

/** Một lượt gọi API chờ tối đa 20 giây (`REQUEST_TIMEOUT_MS`); khôi phục phiên có thể gọi vài lượt nối nhau nên khung chờ kéo dài hơn một phút. */
const SESSION_SLOW_MS = 20_000;

/** Khung chờ lúc khôi phục phiên; quá lâu thì nói ra và cho tải lại trang. */
export function GardenSessionLoading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SESSION_SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return slow ? <ErrorState onRetry={() => window.location.reload()} /> : <AuthLoading />;
}
