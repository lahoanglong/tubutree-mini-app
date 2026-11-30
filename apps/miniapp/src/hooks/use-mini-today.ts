import { useQuery } from '@tanstack/react-query';
import { miniTodayQuery } from '@tubutree/app-core/game-mini/today';
import { miniEarnQuizLeft, miniPlayPath, playableToday } from '@tubutree/app-core/game-mini/format';
import type { EarnQuizState } from '../components/game/earn-water-sheet';
import { refreshAccessToken } from '../services/api';
import { coreHttp } from '../services/core-http';

const refreshSession = () => refreshAccessToken().then(Boolean);

/**
 * Lượt game mini hôm nay cho trang Vườn Xanh. Máy chủ trả 404 khi `game.mini.enabled` tắt: `today` là null và trang giữ khối đố vui, sảnh arcade
 * cũ. `quiz` chỉ có khi chính Đố Xanh đang mở (Đố Xanh tắt riêng được trong khi Đúng Thùng vẫn bật): lúc đó Đố Xanh thay khối đố vui cũ, cả ở sheet
 * Kiếm nước.
 */
export function useMiniToday(enabled: boolean, authed: boolean) {
  const { data } = useQuery({ ...miniTodayQuery(coreHttp, authed, refreshSession), enabled });
  const today = data && playableToday(data).length > 0 ? data : null;
  const quizOpen = today?.games.some((g) => g.game === 'daily_quiz') ?? false;
  const earn: EarnQuizState | null = today && quizOpen ? { status: 'ready', left: miniEarnQuizLeft(today) } : null;
  return { today, quiz: earn && { earn, path: miniPlayPath.miniapp('daily_quiz') } };
}
