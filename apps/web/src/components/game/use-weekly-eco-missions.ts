'use client';

import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { longestCareRun, mergeRunCounts, readCareBest, readRunCounts, recordCareBest, weeklyEco, type WeeklyEco } from '@tubutree/app-core/game-weekly-eco';
import { meQuery } from '@tubutree/app-core/queries/account';
import { externalClaimsQuery } from '@tubutree/app-core/queries/external-points';
import { gameArcadeStatusQuery } from '@tubutree/app-core/queries/game';
import { useAuth } from '@/lib/auth-context';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { needsPhoneForPlay } from '@/lib/play-account';
import { usePublicConfig } from '@/lib/use-public-config';
import { useWeekRhythm } from './use-week-rhythm';
import { weeklyEcoStorage } from './weekly-eco-storage';

/** `playNeedsPhone`: tài khoản đã đăng nhập nhưng không có SĐT hay Zalo thật (tài khoản Email): "Chơi game xanh" không tính, ô mời thêm SĐT. */
export type WeeklyEcoState = WeeklyEco & { ready: boolean; playNeedsPhone: boolean };

/** Cùng trang 1 và cỡ trang với `/quet-ma` (`CLAIM_HISTORY_PAGE_SIZE` ở app/quet-ma/claim-history.tsx): chung khoá cache nên không gọi API thêm và không làm đổi số dòng của trang đó. */
const CLAIMS_PAGE_SIZE = 10;

/**
 * Dữ liệu của khối Nhiệm vụ tuần (cùng việc với `use-weekly-eco-missions.ts` của Mini App): lượt quét đơn sàn từ lịch sử quét (chỉ khi cờ quét đơn sàn bật), số ván
 * mini game trong tuần từ bộ đếm trên máy theo thiết bị (ghi lúc ván được máy chủ nhận, `recordRunOnDevice`; đọc lại mỗi khi trạng thái mini game tải lại, vì lúc đó ván vừa gửi đã
 * làm mới truy vấn này) gộp max từng ngày với số ván máy chủ đã nhận của tài khoản (`weekRuns`, cùng truy vấn: ván chơi ở Mini App cũng tính), và số ngày chăm vườn liên tiếp từ các ô của dải Nhịp Sống Xanh (kèm kỷ lục của tuần nhớ trên máy, vì bỏ một ngày là các ô cũ hiện lại
 * "chưa làm"). Qua nửa đêm giờ VN các ô đổi nên tiến độ tính lại. `ready` false khi còn chờ cấu hình hay lịch sử quét: chưa đủ dữ liệu để biết có mấy ô và ô nào đã xong.
 */
export function useWeeklyEcoMissions(input: { streakDays: number | undefined; lastCheckInAt: string | null | undefined; activeToday: boolean }): WeeklyEcoState {
  const scope = useAuth().user?.id ?? 'anon';
  const authed = useAuthPhase() === 'authenticated';
  const cfg = usePublicConfig();
  const scanEnabled = cfg.isLoaded && cfg.loyalty?.marketplaceClaimEnabled === true;
  const { cells } = useWeekRhythm(input);
  const arcade = useQuery({ ...gameArcadeStatusQuery(coreHttp), enabled: authed });
  const claims = useQuery({ ...externalClaimsQuery(coreHttp, 1, CLAIMS_PAGE_SIZE), enabled: authed && scanEnabled, staleTime: 60_000 });
  // Chung khoá ['me'] với hồ sơ và màn quét đơn: thêm SĐT ở đó thì nhiệm vụ đổi ngay. Lỗi tải hồ sơ: không đoán, vẫn đọc bộ đếm như trước.
  // Không thử lại: khối chờ hồ sơ mới hiện, lỗi thì hiện ngay thay vì ẩn qua cả loạt thử lại mặc định.
  const me = useQuery({ ...meQuery(coreHttp), enabled: authed, staleTime: 60_000, retry: false });
  const playNeedsPhone = authed && needsPhoneForPlay(me.data);

  // `dataUpdatedAt` chỉ để đọc lại bộ đếm sau mỗi lần trạng thái mini game về. Tài khoản Email: nhiệm vụ tuần không tính ván của họ (luật riêng của
  // nhiệm vụ, máy chủ vẫn thưởng ván); bộ đếm theo thiết bị có thể còn ván của tài khoản khác trên cùng máy nên không đọc.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const runCounts = useMemo(() => (playNeedsPhone ? {} : mergeRunCounts(readRunCounts(weeklyEcoStorage()), arcade.data?.weekRuns)), [playNeedsPhone, arcade.dataUpdatedAt]);
  const careRun = longestCareRun(cells);
  useEffect(() => {
    recordCareBest(weeklyEcoStorage(), scope, new Date(), careRun);
  }, [scope, careRun]);
  // Đọc lại mỗi khi các ô đổi (qua ngày, qua tuần, bỏ một ngày): lần ghi ở hiệu ứng trên chạy trước các lần đổi đó.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const careBest = useMemo(() => readCareBest(weeklyEcoStorage(), scope, new Date()), [scope, cells]);
  const claimRows = claims.data?.data;
  const eco = useMemo(() => weeklyEco({ now: new Date(), scanEnabled, claims: claimRows, runCounts, cells, careBest }), [scanEnabled, claimRows, runCounts, cells, careBest]);
  const ready = cfg.isLoaded && !(authed && me.isPending) && !(authed && scanEnabled && claims.isPending);
  return useMemo(() => ({ ...eco, ready, playNeedsPhone }), [eco, ready, playNeedsPhone]);
}
