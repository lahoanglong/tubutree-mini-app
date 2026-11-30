import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { longestCareRun, mergeRunCounts, readCareBest, readRunCounts, recordCareBest, weeklyEco, type WeeklyEco } from '@tubutree/app-core/game-weekly-eco';
import { externalClaimsQuery } from '@tubutree/app-core/queries/external-points';
import { useRealUser } from '../../hooks/use-real-user';
import { usePublicConfig } from '../../hooks/use-public-config';
import { arcadeStatusQuery } from '../../services/arcade-api';
import { coreHttp } from '../../services/core-http';
import { useAuthStore } from '../../store/auth';
import { browserStorage } from '../../utils/recently-viewed';
import { useWeekRhythm } from './use-week-rhythm';

export type WeeklyEcoState = WeeklyEco & { ready: boolean };

/** Cùng trang 1 và cỡ trang với màn Quét đơn sàn (`PAGE_SIZE` ở pages/external-points.tsx): chung khoá cache nên không gọi API thêm và không làm đổi số dòng của màn đó. */
const CLAIMS_PAGE_SIZE = 10;

/**
 * Dữ liệu của khối Nhiệm vụ tuần (cùng việc với `use-weekly-eco-missions.ts` của web): lượt quét đơn sàn từ lịch sử quét (chỉ khi cờ quét đơn sàn bật), số ván
 * mini game trong tuần từ bộ đếm trên máy theo thiết bị (ghi lúc ván được máy chủ nhận, `recordWeeklyRun`; đọc lại mỗi khi trạng thái mini game tải lại, vì lúc đó ván vừa gửi đã
 * làm mới truy vấn này) gộp max từng ngày với số ván máy chủ đã nhận của tài khoản (`weekRuns`, cùng truy vấn: ván chơi trên web cũng tính), và số ngày chăm vườn liên tiếp từ các ô của dải Nhịp Sống Xanh (kèm kỷ lục của tuần nhớ trên máy, vì bỏ một ngày là các ô cũ hiện lại
 * "chưa làm"). Qua nửa đêm giờ VN các ô đổi nên tiến độ tính lại. `ready` false khi còn chờ cấu hình hay lịch sử quét: chưa đủ dữ liệu để biết có mấy ô và ô nào đã xong.
 */
export function useWeeklyEcoMissions(input: { streakDays: number | undefined; lastCheckInAt: string | null | undefined; activeToday: boolean }): WeeklyEcoState {
  const userId = useAuthStore((s) => s.user?.id);
  const scope = userId ?? 'anon';
  const real = useRealUser();
  const cfg = usePublicConfig();
  const scanEnabled = cfg.isLoaded && cfg.loyalty?.marketplaceClaimEnabled === true;
  const { cells } = useWeekRhythm(input);
  const arcade = useQuery({ ...arcadeStatusQuery, enabled: real, staleTime: 30_000 });
  const claims = useQuery({ ...externalClaimsQuery(coreHttp, 1, CLAIMS_PAGE_SIZE), enabled: real && scanEnabled, staleTime: 60_000 });

  // `dataUpdatedAt` chỉ để đọc lại bộ đếm (và `weekRuns` vừa về) sau mỗi lần trạng thái mini game về.
  const runCounts = useMemo(() => mergeRunCounts(readRunCounts(browserStorage()), arcade.data?.weekRuns), [arcade.dataUpdatedAt]);
  const careRun = longestCareRun(cells);
  useEffect(() => {
    recordCareBest(browserStorage(), scope, new Date(), careRun);
  }, [scope, careRun]);
  // Đọc lại mỗi khi các ô đổi (qua ngày, qua tuần, bỏ một ngày): lần ghi ở hiệu ứng trên chạy trước các lần đổi đó.
  const careBest = useMemo(() => readCareBest(browserStorage(), scope, new Date()), [scope, cells]);
  const claimRows = claims.data?.data;
  const eco = useMemo(() => weeklyEco({ now: new Date(), scanEnabled, claims: claimRows, runCounts, cells, careBest }), [scanEnabled, claimRows, runCounts, cells, careBest]);
  const ready = cfg.isLoaded && !(real && scanEnabled && claims.isPending);
  return useMemo(() => ({ ...eco, ready }), [eco, ready]);
}
