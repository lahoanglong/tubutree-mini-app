import { useQuery } from '@tanstack/react-query';
import type { LaunchWatchDTO } from '@tubutree/shared-types';
import { getLaunchWatch } from '@/lib/admin-client';
import { fraudAlerts, type FraudAlert } from './launch-watch-format';

export const LAUNCH_WATCH_KEY = ['admin-launch-watch'] as const;

/** Phễu Đổi rác, chống gian lận, đơn thứ hai và webhook bị từ chối đến từ một API chỉ ADMIN; các khối ở nhiều màn dùng chung bộ nhớ đệm. API giữ kết quả 60 giây. */
export const useLaunchWatch = ({ enabled = true, refetchInterval }: { enabled?: boolean; refetchInterval?: number } = {}) =>
  useQuery({ queryKey: LAUNCH_WATCH_KEY, queryFn: getLaunchWatch, staleTime: 60_000, enabled, refetchInterval });

/** Ô đỏ chống gian lận trong 72 giờ qua: việc đã qua thì tự rời Hôm nay và trang Cần xem. */
export const redFraudAlerts = (d: LaunchWatchDTO | undefined): FraudAlert[] => (d ? fraudAlerts(d.windows.h72.fraud).filter((a) => a.level === 'red') : []);
