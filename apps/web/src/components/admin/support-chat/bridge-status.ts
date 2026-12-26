import { getSupportBridge, type SupportBridgeStatus } from '@/lib/admin-client';
import { isoToVnHHMM } from '@/lib/week';

/** Dùng chung cho thẻ ở Cấu hình và dòng báo ở Chat CSKH: cùng khoá nên nối lại xong là dòng báo tự mất. */
export const bridgeQuery = { queryKey: ['admin-support-bridge'], queryFn: getSupportBridge, refetchInterval: 30_000 };

/** Cùng ngưỡng với bridgeIsDown của API (STALE_AFTER_MS): dưới mức này là chập chờn ngắn, chưa báo động. */
const BRIDGE_DOWN_AFTER_MS = 10 * 60_000;

function downLongEnough(since: string | null): boolean {
  if (!since) return true;
  const at = new Date(since).getTime();
  return !Number.isFinite(at) || Date.now() - at > BRIDGE_DOWN_AFTER_MS;
}

/** Khách đang chat được mà tin không tới nhóm Zalo đủ lâu để phải báo động. */
export const bridgeIsDown = (s: SupportBridgeStatus): boolean => s.enabled && s.state !== 'CONNECTED' && downLongEnough(s.since);

/** " từ 10:05 (2 giờ trước)": thời lượng thô theo phút/giờ/ngày để chủ cửa hàng biết tin đã nằm chờ bao lâu. */
export function outageSince(since: string | null): string {
  if (!since) return '';
  const ms = Date.now() - new Date(since).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const min = Math.floor(ms / 60_000);
  const ago = min < 1 ? 'vừa mới' : min < 60 ? `${min} phút trước` : min < 1440 ? `${Math.floor(min / 60)} giờ trước` : `${Math.floor(min / 1440)} ngày trước`;
  return ` từ ${isoToVnHHMM(since)} (${ago})`;
}
