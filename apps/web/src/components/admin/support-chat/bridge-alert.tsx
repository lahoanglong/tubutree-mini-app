'use client';

import { useQuery } from '@tanstack/react-query';
import type { SupportBridgeStatus } from '@/lib/admin-client';
import { BTN_LINK_DANGER, LoadError } from '../ui';
import { bridgeIsDown, bridgeQuery, outageSince } from './bridge-status';

function problemOf(s: SupportBridgeStatus): string | null {
  if (!s.enabled) return null;
  if (bridgeIsDown(s)) return `Mất kết nối Zalo${outageSince(s.since)}${s.waitingCount ? `, ${s.waitingCount} cuộc chat chờ chuyển` : ''}.`;
  if (s.state !== 'CONNECTED') return null;
  if (s.deaf) return 'Cầu nối không nhận được tin từ nhóm Zalo.';
  return s.lastError ? `Cầu nối Zalo báo lỗi: ${s.lastError}` : null;
}

/** Một dòng trên đầu Chat CSKH, chỉ có khi cầu nối Zalo hỏng. `onOpenBridge`: sang chỗ nối lại; không có quyền mở thì nói nhờ ai. */
export function BridgeAlert({ onOpenBridge }: { onOpenBridge?: () => void }) {
  const q = useQuery(bridgeQuery);
  const problem = q.data && problemOf(q.data);
  const loadError = q.isError && (
    <LoadError onRetry={() => q.refetch({ cancelRefetch: false })} retrying={q.isFetching}>
      Không tải được trạng thái cầu nối Zalo.
    </LoadError>
  );
  if (!problem) return loadError || null;
  return (
    <>
    {loadError}
    <div data-bridge-alert role="alert" className="flex items-center justify-between gap-2 rounded-control bg-danger-bg px-3 py-1 text-sm text-danger-fg">
      <span className="min-w-0 break-words py-1">
        {problem}
        {!onOpenBridge && ' Nhờ quản trị viên nối lại, trong lúc đó trả lời khách ở đây.'}
      </span>
      {onOpenBridge && (
        <button type="button" onClick={onOpenBridge} className={`${BTN_LINK_DANGER} shrink-0`}>
          Nối lại
        </button>
      )}
    </div>
    </>
  );
}
