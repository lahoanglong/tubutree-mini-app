'use client';

import { useQuery } from '@tanstack/react-query';
import { dailyMissionsQuery } from '@tubutree/app-core/engagement/daily-api';
import { SEASON_PASS_ENABLED } from '@tubutree/app-core/features';
import {
  gameBoardQuery,
  gameCollectionQuery,
  gameCommunityQuery,
  gameForestQuery,
  gameFriendsQuery,
  gameGardenQuery,
  gameMissionsQuery,
  gameProfileQuery,
  gameQuizQuery,
  gameSeasonBoardQuery,
  gameSeasonPassQuery,
  gameSeasonQuery,
} from '@tubutree/app-core/queries/game';
import { coreHttp } from '@/lib/core-http';

/**
 * Mọi truy vấn của trang Vườn Xanh, cùng khoá `['game', ...]` với Mini App: `refresh()` ở use-game-actions invalidate
 * theo tiền tố nên đổi tên khoá phải đổi cả hai nơi. Bảng xếp hạng và mùa là dữ liệu công khai nên chạy cả khi chưa đăng
 * nhập; phần còn lại cần phiên. Chặng Mùa chỉ gọi API khi cờ SEASON_PASS_ENABLED bật. Dữ liệu của tab Vườn và tab Cộng đồng
 * chỉ tải khi mở tab đó (mở game chỉ cần hồ sơ, câu đố, nhiệm vụ); truy vấn tắt vẫn trả dữ liệu đã có trong cache.
 * `season` (mùa và Chặng Mùa) mặc định đi theo tab Cộng đồng; khi tab đó ẩn thì mùa nằm ở tab Vườn như Mini App nên trang truyền riêng.
 */
export function useGameData(authed: boolean, tabs: { garden: boolean; community: boolean; friends: boolean; season?: boolean }) {
  const seasonTab = tabs.season ?? tabs.community;
  const profileQ = useQuery({ ...gameProfileQuery(coreHttp), enabled: authed });
  const quizQ = useQuery({ ...gameQuizQuery(coreHttp), enabled: authed });
  const quiz = quizQ.data;
  const missionsQ = useQuery({ ...gameMissionsQuery(coreHttp), enabled: authed });
  // Thẻ Nhiệm vụ tự đọc cùng khoá này để vẽ phần Hôm nay; ở đây chỉ để biết nó hỏng.
  const dailyQ = useQuery({ ...dailyMissionsQuery(coreHttp), enabled: authed });
  const forestQ = useQuery({ ...gameForestQuery(coreHttp), enabled: authed && tabs.garden });
  const boardQ = useQuery({ ...gameBoardQuery(coreHttp), enabled: tabs.community });
  const board = boardQ.data;
  const communityQ = useQuery({ ...gameCommunityQuery(coreHttp), enabled: authed && tabs.garden });
  const codexQ = useQuery({ ...gameCollectionQuery(coreHttp), enabled: authed && tabs.garden });
  const seasonQ = useQuery({ ...gameSeasonQuery(coreHttp), enabled: seasonTab });
  const seasonBoardQ = useQuery({ ...gameSeasonBoardQuery(coreHttp), enabled: tabs.community });
  const friendsQ = useQuery({ ...gameFriendsQuery(coreHttp), enabled: authed && tabs.friends });
  const gardenQ = useQuery({ ...gameGardenQuery(coreHttp), enabled: authed && tabs.garden });
  const garden = gardenQ.data;
  const seasonPassQ = useQuery({ ...gameSeasonPassQuery(coreHttp), enabled: authed && seasonTab && SEASON_PASS_ENABLED });

  // Các khối tự ẩn khi thiếu dữ liệu và không có lời báo lỗi riêng, theo tab đang mở (hồ sơ, đố vui, lô vườn, bảng tuần tự báo trong khối của mình).
  const quietParts = [
    ...(tabs.garden ? [forestQ, communityQ, codexQ] : []),
    ...(seasonTab ? [seasonQ, seasonPassQ] : []),
    ...(tabs.community ? [seasonBoardQ, friendsQ] : []),
  ];

  return {
    profileQ,
    quizQ,
    quiz,
    board,
    missionsQ,
    dailyQ,
    missions: missionsQ.data,
    forest: forestQ.data,
    community: communityQ.data,
    codex: codexQ.data,
    season: seasonQ.data,
    seasonBoard: seasonBoardQ.data,
    friends: friendsQ.data,
    garden,
    gardenQ,
    boardQ,
    seasonPass: seasonPassQ.data,
    quietParts,
  };
}
