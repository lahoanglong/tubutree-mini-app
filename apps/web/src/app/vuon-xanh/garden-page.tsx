'use client';

import { Suspense, createContext, useContext, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { smartPush } from '@/lib/root-link-guard';
import { MessagesSquare, Recycle } from 'lucide-react';
import { browserSessionStore, clearHubReturn, hasHubReturn } from '@tubutree/app-core/game-hub/hub-return';
import { GAME_SOCIAL_ON_WEB, SEASON_PASS_ENABLED } from '@tubutree/app-core/features';
import { MISSION_PATHS } from '@tubutree/app-core/game-mission-paths';
import type { WeeklyMissionId } from '@tubutree/app-core/game-weekly-eco';
import { GAME_CHECKIN_ANCHOR, extraPlotsVisible, gameNewbieCopy, type MissionTarget, type PrimaryWaterAction } from '@tubutree/app-core/game-newbie';
import { checkInQuery, loyaltyQuery } from '@tubutree/app-core/queries/loyalty';
import type { AnswerResult, HarvestSpecies } from '@tubutree/app-core/api/game';
import { useAuthPhase } from '@/lib/auth-phase';
import { useHydrated } from '@/lib/use-hydrated';
import { useLazyView } from '@/lib/use-lazy-view';
import { MD_UP, useMediaQuery } from '@/lib/use-media-query';
import { loginHref } from '@/lib/return-to';
import { NetworkError, refreshSession } from '@/lib/client-api';
import { coreHttp } from '@/lib/core-http';
import { gardenPoints } from '@tubutree/app-core/points-lots';
import { isWebRouteReady } from '@/lib/route-map';
import { usePublicConfig } from '@/lib/use-public-config';
import { useCouponUse } from '@/lib/use-coupon-use';
import { SessionUnavailable } from '@/components/login-required';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { SegmentedTabs, useTabParam } from '@/components/ui/segmented-tabs';
import { CommunityGoal } from '@/components/game/community-goal';
import { EcoImpact } from '@/components/game/eco-impact';
import { FriendGifts } from '@/components/game/friend-gifts';
import { GardenPlots } from '@/components/game/garden-plots';
import { GameLinkRow } from '@/components/game/game-link-row';
import { GameNoticeBar, useGameNotice } from '@/components/game/game-notice';
import { GameLoginGate, GameSkeleton } from '@/components/game/game-states';
import { GAME_TAB_KEYS, GAME_COL, GAME_TABS, GameCol, GameTabPanel, type GameTabKey } from '@/components/game/game-tabs';
import { GardenHero } from '@/components/game/garden-hero';
import { LuckyWheelCard } from '@/components/game/lucky-wheel-card';
import { MissionsCard } from '@/components/game/missions-card';
import { WeeklyEcoMissions } from '@/components/game/weekly-eco-missions';
import { QuizCard, type QuizReveal } from '@/components/game/quiz-card';
import { SeasonBanner } from '@/components/game/season-banner';
import { SeasonLeaderboard } from '@/components/game/season-leaderboard';
import { SeasonPass } from '@/components/game/season-pass';
import { SpeciesCodex } from '@/components/game/species-codex';
import { StreakRepair } from '@/components/game/streak-repair';
import { GardenDayActions, GardenRulesSheet } from '@/components/game/garden-day-actions';
import { TreeFund } from '@/components/game/tree-fund';
import { EarnWaterSheet, type EarnQuizState } from '@/components/game/earn-water-sheet';
import { isSameVNDay } from '@/components/game/game-utils';
import { TreeHealthAlert } from '@/components/game/tree-health-alert';
import { useGameActions, type HarvestMeta, type HarvestReward } from '@/components/game/use-game-actions';
import { useGameData } from '@/components/game/use-game-data';
import { useHeaderOffset } from '@/components/game/use-header-offset';
import { useWheelPrize } from '@/components/game/use-wheel-prize';
import { WeeklyLeaderboard } from '@/components/game/weekly-leaderboard';
import { WheelPrizeSheet } from '@/components/game/wheel-prize-sheet';
import { PAGE_WIDE } from '@/lib/page-frame';
import { actionErrorText, loadErrorText } from '@/lib/error-text';
import { albumQuery } from '@tubutree/app-core/game-album/api';
import { miniTodayQuery } from '@tubutree/app-core/game-mini/today';
import { matcherOn, matcherStatusQuery } from '@tubutree/app-core/game-mini/matcher-status';
import { miniEarnQuizLeft, miniPlayPath, playableToday } from '@tubutree/app-core/game-mini/format';
import type { MiniTodayResponse } from '@tubutree/shared-types';
import { SoundToggle } from '@/components/game/sound-toggle';
import { GardenPartError, GardenSessionLoading } from './garden-load-error';

// Chỉ vẽ khi có "Chơi hôm nay": chunk riêng để trang không nặng thêm khi cờ game mini hay cờ sổ tắt.
const AlbumLine = dynamic(() => import('@/components/game-album/album-line').then((m) => m.AlbumLine), { ssr: false });
// Hộp mừng thu hoạch chỉ hiện sau một lượt tưới chín cây: chunk riêng, tải ngay sau khi thân trang dựng xong nên có sẵn trước khi máy chủ
// trả kết quả thu hoạch. Hộp không vẽ gì khi đóng nên không cần khung chờ.
const loadHarvestCelebration = () => import('@/components/game/harvest-celebration').then((m) => m.HarvestCelebration);

// Sảnh Game nằm ở tab không mở sẵn (và dưới cổng đăng nhập với khách): chunk riêng khoảng 15 KB gzip, để tab Chăm vườn không chờ tải và dịch mã các game.
// Máy chủ không bao giờ vẽ sảnh (chỉ vẽ sau hydrate hoặc sau khi biết đã đăng nhập).
const ArcadeHub = dynamic(() => import('@/components/game/arcade-hub').then((m) => m.ArcadeHub), {
  ssr: false,
  loading: () => <ArcadeHubSkeleton />,
});

/** Số thẻ sảnh sẽ có và sảnh có dòng "chơi thử" của khách không: khung chờ đọc để cao đúng bằng sảnh thật. */
const HubShapeContext = createContext<{ cards: number; guest: boolean }>({ cards: 2, guest: false });

/**
 * Khung chờ của Sảnh Game cùng khuôn với sảnh thật (tiêu đề 44px, ô khung giờ thưởng 88px, lưới hai cột thẻ 234px ở điện thoại, 210px từ md, đo ở
 * 375/1280px): thẻ thật thay vào không đẩy khối dưới.
 */
function ArcadeHubSkeleton() {
  const { cards, guest } = useContext(HubShapeContext);
  const wide = useMediaQuery(MD_UP);
  return (
    <div aria-hidden="true" data-testid="arcade-hub-skeleton" className="flex flex-col gap-3">
      <Skeleton height={44} />
      <Skeleton height={88} rounded="rounded-card" />
      {guest && <Skeleton height={18} width="70%" />}
      <ul className="tubu-hub-grid">
        {Array.from({ length: cards }, (_, i) => (
          <li key={i}>
            <Skeleton height={wide ? 210 : 234} rounded="rounded-card" />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Hai game hành động luôn có; game mini của "Chơi hôm nay" khi máy chủ bật game mini, thẻ Chọn Chuẩn Xanh khi thêm cờ của nó (`buildHubCards`). Cờ Chọn
 * Chuẩn Xanh tải song song với chunk sảnh, sảnh chỉ dựng khi đã biết cờ: dựng sớm thì lưới thiếu một thẻ rồi mọc thêm một hàng, đẩy khối dưới hai lần.
 * Lúc chờ, khung tính cả thẻ đó (cờ đang bật ở bản chạy thật).
 */
function ArcadeHubSlot({ mini, guest = false }: { mini: MiniTodayResponse | null; guest?: boolean }) {
  const matcherStatus = useQuery({ ...matcherStatusQuery(coreHttp), enabled: mini !== null });
  const waiting = mini !== null && matcherStatus.isPending;
  const matcherCard = waiting || matcherOn(matcherStatus.data);
  const cards = 2 + (mini ? playableToday(mini).length + (matcherCard ? 1 : 0) : 0);
  return (
    <HubShapeContext.Provider value={{ cards, guest }}>
      {waiting ? <ArcadeHubSkeleton /> : <ArcadeHub mini={mini} />}
    </HubShapeContext.Provider>
  );
}

const TITLE = 'Vườn Xanh';
const WASTE_PATH = '/doi-rac';
const FEED_PATH = '/cong-dong';
const POINTS_PATH = '/tai-khoan/diem-xanh';

const errText = loadErrorText;

/** Game mini sau cờ `game.mini.enabled`: máy chủ trả 404 khi cờ tắt, lúc đó trang giữ nguyên khối đố vui và sảnh arcade cũ. */
const refreshMiniSession = () => refreshSession().then((o) => o.kind === 'ok');

function useMiniToday(authed: boolean, enabled = true) {
  const miniQ = useQuery({ ...miniTodayQuery(coreHttp, authed, authed ? refreshMiniSession : undefined), enabled });
  const { data } = miniQ;
  const mini: MiniTodayResponse | null = data && playableToday(data).length > 0 ? data : null;
  return { mini, miniQ };
}

function GameBody() {
  const router = useRouter();
  const publicConfig = usePublicConfig();
  const { notice, notify } = useGameNotice();
  const headerOffset = useHeaderOffset();
  const [tab, setTab] = useTabParam(GAME_TAB_KEYS, 'today');
  useEffect(() => {
    if (!hasHubReturn(browserSessionStore)) return;
    clearHubReturn(browserSessionStore);
    if (tab === 'today') setTab('games');
  }, [tab, setTab]);
  // Sheet "Kiếm nước": đích chung của mọi nút thiếu nước. `missing` = số giọt thiếu của nút đã mở nó (null: nút chính).
  const [earn, setEarn] = useState<{ open: boolean; missing: number | null }>({ open: false, missing: null });
  const [waterTick, setWaterTick] = useState(0);
  const couponUse = useCouponUse({ stayOnFailure: true });
  const { profileQ, quizQ, quiz, board, missionsQ, dailyQ, missions, forest, community, codex, season, seasonBoard, friends, garden, gardenQ, boardQ, seasonPass, quietParts } = useGameData(true, {
    garden: tab === 'garden',
    community: tab === 'community',
    friends: GAME_SOCIAL_ON_WEB && (tab === 'community' || earn.open),
    season: tab === 'community' || (!GAME_SOCIAL_ON_WEB && tab === 'garden'),
  });
  const { data: profile, isLoading, isError, error: profileError, refetch } = profileQ;

  // Quiz nhiều câu/ngày: theo dõi câu đã trả lời phía trình duyệt để hiện câu kế tiếp (§6.7.8).
  const [answeredIds, setAnsweredIds] = useState<Set<string>>(new Set());
  const currentQuiz = quiz?.find((q) => !answeredIds.has(q.id));
  // Reveal "Bạn có biết…" sau khi trả lời, trước khi sang câu kế.
  const [reveal, setReveal] = useState<QuizReveal | null>(null);

  // `id` tăng mỗi lần thu hoạch: chia sẻ của lần trước xong muộn không được lật cờ `shared` của lần mới.
  const [harvest, setHarvest] = useState<{ open: boolean; reward: HarvestReward | undefined; meta: HarvestMeta | null; shared: boolean; id: number }>({ open: false, reward: undefined, meta: null, shared: false, id: 0 });
  // Mã giảm giá của lượt thu hoạch chỉ hiện trong hộp này: tải hỏng thì thử lại ngay khi có lượt thu hoạch mới, hộp đang chờ mở hiện ra khi tải được.
  const HarvestCelebration = useLazyView(loadHarvestCelebration, harvest.id);
  // Sheet ⓘ của Chăm vườn: luật chuỗi, vé giữ lửa, hứng sương và nước từ đơn hàng (w62-01 dời khỏi màn chính).
  const [rulesOpen, setRulesOpen] = useState(false);
  const { data: loyalty } = useQuery(loyaltyQuery(coreHttp));
  // Nút điểm danh của Vườn theo trạng thái GỘP (Điểm Xanh + giọt nước): còn bấm được tới khi cả hai phần xong, để lần lỗi một phần bấm lại được.
  // staleTime như mọi nơi khác dùng chung khoá này (use-check-in, green-play-hub, nút chấm đáy): mount lại sau khi nạp lười không gọi GET /me/daily-check-in lần hai; điểm danh xong vẫn tải lại nhờ invalidateQueries.
  const checkInStatusQ = useQuery({ ...checkInQuery(coreHttp), staleTime: 60_000 });
  const { mini: miniToday, miniQ } = useMiniToday(true);
  // Cùng khoá với thẻ Chọn Chuẩn Xanh và dòng Sổ tay của Sảnh Game: chỉ để biết chúng hỏng, không gọi thêm.
  const matcherQ = useQuery({ ...matcherStatusQuery(coreHttp), enabled: miniToday !== null });
  const albumQ = useQuery({ ...albumQuery(coreHttp, true), enabled: miniToday !== null });
  // Đố Xanh có thể tắt riêng trong khi Đúng Thùng vẫn bật: khối đố vui cũ chỉ nhường chỗ khi chính Đố Xanh đang mở.
  const miniQuiz = miniToday?.games.some((g) => g.game === 'daily_quiz') ? miniToday : null;
  // Điểm dùng được: vòng quay chỉ trừ điểm thường chưa khoá, góp quỹ trừ thêm cả điểm quy đổi. Chưa tải được thì null để
  // nút vẫn bấm được (API là lưới an toàn).
  const { wheel: wheelPoints, fund: fundPoints, marketplaceNote } = gardenPoints(loyalty);

  const { checkInM, dewM, freezeM, repairM, giftM, handleSpin, waterM, buyTreeM, unlockM, waterPlotM, claimPassM, claimMissionM, answerM, shareHarvestM } = useGameActions({
    notify,
    onHarvest: (reward, meta) => setHarvest((h) => ({ open: true, reward, meta, shared: false, id: h.id + 1 })),
    onAnswered: (r: AnswerResult, vars) => setReveal({ ...r, quizId: vars.id, choice: vars.choice }),
  });
  const wheelPrize = useWheelPrize();
  const openEarn = (missing: number | null = null) => setEarn({ open: true, missing });
  const closeEarn = () => setEarn((e) => ({ ...e, open: false }));
  const goTab = (key: GameTabKey, scrollToId?: string) => {
    closeEarn();
    setTab(key);
    if (scrollToId) setTimeout(() => document.getElementById(scrollToId)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 60);
  };
  const claimDaily = (action: Extract<PrimaryWaterAction, { kind: 'claim' }>) =>
    checkInM.mutate(undefined, { onSuccess: () => action.withDew && dewM.mutate() });
  const goMission = (target: MissionTarget) => {
    if (target === 'checkin') goTab('today', GAME_CHECKIN_ANCHOR);
    else router.push(MISSION_PATHS.web[target]);
  };
  // Nhiệm vụ tuần: quét đơn sàn sang `/quet-ma`; chơi game sang Sảnh Game; chăm cây cuộn tới hai nút chăm vườn.
  const goWeekly = (id: WeeklyMissionId) => {
    if (id === 'scan') router.push('/quet-ma');
    else if (id === 'play') goTab('games');
    else goTab('today', GAME_CHECKIN_ANCHOR);
  };
  const shareToCommunity = () => {
    const sentFor = harvest.id;
    // Một khoá chung cho mọi lần thu hoạch là đúng: máy chủ dựng bài từ số cây hiện tại của khách (mỗi mức một bài), không nhận mã lần thu hoạch.
    shareHarvestM.mutate(undefined, { onSuccess: () => setHarvest((h) => (h.id === sentFor ? { ...h, shared: true } : h)) });
  };
  const nextQuiz = () => {
    if (reveal) setAnsweredIds((prev) => new Set(prev).add(reveal.quizId));
    setReveal(null);
  };

  if (isLoading) return <GameSkeleton />;
  // Hồ sơ là dữ liệu chủ đạo của trang (chuỗi/giọt nước/tác động xanh): lỗi thì báo rõ, không dựng với số 0 trông như "mất hết tiến độ".
  // Mất mạng từ trước khi mở trang thì truy vấn bị treo (`paused`), không thành lỗi, nhưng khách cũng chưa có gì để xem.
  if (!profile && (isError || profileQ.fetchStatus === 'paused')) return <ErrorState message={errText(profileError ?? new NetworkError(false))} onRetry={() => refetch()} />;

  const eco = profile?.ecoImpact;
  const checkedInToday = isSameVNDay(profile?.lastCheckInAt ?? null);
  // Gộp điểm + nước: nút chính chỉ chuyển sang "Nhận Điểm Xanh" khi trạng thái gộp báo thật sự còn thiếu (lastCheckInAt chỉ là phần nước).
  const pointsPending = checkInStatusQ.data ? !checkInStatusQ.data.checkedInToday : false;
  const dewToday = isSameVNDay(profile?.lastDewAt ?? null);
  // Nước của lần điểm danh hôm nay lấy từ trạng thái gộp (đã gồm thưởng mốc, quà lần đầu, quà quay lại, cắt theo bình); chưa có thì suy từ hồ sơ.
  const status = checkInStatusQ.data;
  const checkInSeeds = status && !status.waterDone ? status.todayWater : undefined;
  const dailyGain = checkInSeeds !== undefined ? (checkInSeeds > 0 ? checkInSeeds : null) : profile?.dailyLoginSeeds != null ? profile.dailyLoginSeeds + (profile.firstCheckinBonus ?? 0) : null;
  const quizState: EarnQuizState = miniQuiz
    ? { status: 'ready', left: miniEarnQuizLeft(miniQuiz) }
    : quiz
    ? { status: 'ready', left: quiz.filter((q) => !answeredIds.has(q.id)).length }
    : quizQ.isError
      ? { status: 'error' }
      : { status: 'loading' };
  const earnError = checkInM.isError ? actionErrorText(checkInM.error) : dewM.isError ? actionErrorText(dewM.error) : null;
  const plotsOpen = garden ? extraPlotsVisible(eco?.treesPlanted, garden.plots.some((p) => !p.isHome)) : false;
  const wasteLink = publicConfig.waste.enabled && isWebRouteReady(WASTE_PATH);
  const feedLink = isWebRouteReady(FEED_PATH);
  // Mùa, Chặng Mùa và lối vào bảng tin: ở tab Cộng đồng khi tab đó bật, còn không thì cuối tab Vườn như Mini App.
  const seasonBlocks = (
    <>
      {/* Banner mùa/sự kiện (Phase 4) */}
      {season && <SeasonBanner season={season} />}

      {/* Chặng Mùa (Season Pass) — ladder bậc XP theo điểm danh */}
      {SEASON_PASS_ENABLED && seasonPass?.active && seasonPass.tiers && seasonPass.tiers.length > 0 && (
        <SeasonPass
          pass={seasonPass}
          claimPending={claimPassM.isPending}
          claimVariables={claimPassM.variables}
          onClaim={(tier, track) => claimPassM.mutate({ tier, track })}
        />
      )}
    </>
  );
  const feedRow = feedLink && <GameLinkRow icon={MessagesSquare} title="Bảng tin cộng đồng" hint="Khoe thành tích xanh & cổ vũ nhau trồng cây" href={FEED_PATH} />;
  const harvestSpecies: HarvestSpecies | null = harvest.reward?.species ?? null;
  const closeHarvest = () => {
    couponUse.cancel();
    setHarvest((h) => ({ ...h, open: false }));
  };
  // navigator.clipboard không có ở ngữ cảnh không bảo mật và vài WebView: ném đồng bộ, nên bọc try/catch chứ không chỉ .catch.
  const copyCoupon = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      notify('Đã sao chép mã giảm giá', 'success');
    } catch {
      notify(`Không sao chép được — mã của bạn: ${code}`, 'error');
    }
  };

  return (
    <>
      <div className="flex flex-col gap-3">
        {/* Dính dưới thanh đầu trang của site để thanh tab còn trong tầm tay khi cuộn hết khối dài của "Chăm vườn". */}
        <div className="sticky-below-back sticky z-10 bg-stone-25 py-1" style={{ top: headerOffset }}>
          <SegmentedTabs items={GAME_TABS.map((t) => ({ key: t.key, label: t.label }))} value={tab} onChange={setTab} label="Vườn Xanh" />
        </div>
        <GardenPartError key={tab} parts={tab === 'today' ? [missionsQ, dailyQ] : tab === 'games' ? [miniQ, matcherQ, albumQ] : quietParts} />

        <GameTabPanel tab="today" active={tab === ('today' satisfies GameTabKey)} layout="split">
          <GameCol place={GAME_COL.top}>
          <GardenHero
            eco={eco}
            totalSeeds={profile?.totalSeeds}
            waterTick={waterTick}
            streakDays={status?.streakDays ?? profile?.streakDays}
            rhythm={{ lastCheckInAt: profile?.lastCheckInAt, activeToday: checkedInToday || dewToday || (status?.checkedInToday ?? false) }}
            harvestReady={profile?.harvestReady}
            tankCapacity={profile?.tankCapacity}
            wilted={profile?.treeHealth === 'WILTED' || profile?.treeHealth === 'DEAD'}
          />

          <TreeHealthAlert health={profile?.treeHealth} />

          {/* Hồi sinh chuỗi vừa mất (§streak-repair) — chỉ hiện trong cửa sổ hồi sinh */}
          {profile?.streakRepairable && (
            <StreakRepair brokenStreakDays={profile.brokenStreakDays} cost={profile.streakRepairCost}
              totalSeeds={profile.totalSeeds}
              pending={repairM.isPending}
              onRepair={() => repairM.mutate()}
              onNeedWater={openEarn}
            />
          )}

          {/* Hai nút màu của ngày + viên chuỗi; mọi chữ luật nằm trong sheet ⓘ. Nhiệm vụ "điểm danh" cuộn tới đây. */}
          <div id={GAME_CHECKIN_ANCHOR}>
            <GardenDayActions
              profile={profile}
              streakDays={status?.streakDays ?? profile?.streakDays}
              pointsPending={pointsPending}
              pointsBlocked={!!status?.pointsBlocked}
              checkInSeeds={checkInSeeds}
              statusError={checkInStatusQ.isError}
              onRetryStatus={() => checkInStatusQ.refetch()}
              waterPending={waterM.isPending}
              checkInPending={checkInM.isPending || dewM.isPending}
              onClaim={claimDaily}
              onWater={(drops) => waterM.mutate(drops, { onSuccess: () => setWaterTick((k) => k + 1) })}
              onHarvest={() => waterM.mutate(0)}
              onEarn={openEarn}
              onRules={() => setRulesOpen(true)}
            />
          </div>
          </GameCol>

          <GameCol place={GAME_COL.side}>
          <WeeklyEcoMissions
            streakDays={status?.streakDays ?? profile?.streakDays}
            lastCheckInAt={profile?.lastCheckInAt}
            activeToday={checkedInToday || dewToday || (status?.checkedInToday ?? false)}
            onGo={goWeekly}
          />
          <div className="empty:hidden">
          <MissionsCard
            missions={missions}
            streakDays={profile?.streakDays}
            claimPending={claimMissionM.isPending}
            claimVariables={claimMissionM.variables}
            onClaim={(code) => claimMissionM.mutate(code)}
            onGo={goMission}
          />
          </div>
          </GameCol>

          <GameCol place={GAME_COL.bottom}>
          {/* Lối vào Đổi rác lấy quà (spec 4.9): chỉ khi chương trình bật và trang đổi rác đã có trên web */}
          {wasteLink && (
            <div>
              <GameLinkRow icon={Recycle} title="Đổi rác lấy quà" badge="Mới" hint="Giọt nước dùng trong Vườn, Điểm Xanh dùng để mua sắm" href={WASTE_PATH} />
            </div>
          )}
          </GameCol>
        </GameTabPanel>

        {/* Sảnh Game: mọi game chơi được (hai game hành động, game mini, Chọn Chuẩn Xanh) trong một lưới thẻ, như Mini App; khối Vòng quay nằm ngay dưới. */}
        <GameTabPanel tab="games" active={tab === 'games'}>
          <div className="flex flex-col gap-3">
            <ArcadeHubSlot mini={miniToday} />
            {miniToday && <AlbumLine />}
          </div>

          {!miniQuiz && (
            <div id="game-quiz">
              <QuizCard
                quiz={quiz}
                currentQuiz={currentQuiz}
                answeredCount={answeredIds.size}
                reveal={reveal}
                pending={answerM.isPending}
                onAnswer={(id, choice) => answerM.mutate({ id, choice })}
                onNext={nextQuiz}
                loadError={quizQ.isError}
                onRetry={() => quizQ.refetch()}
                answeredToday={profile?.quizAnsweredToday}
              />
            </div>
          )}

          <div id="game-wheel">
          <LuckyWheelCard
            cost={profile?.spinCostPoints ?? 10_000}
            bonusSpins={profile?.bonusSpins}
            points={wheelPoints}
            onEarnPoints={() => router.push(POINTS_PATH)}
            onSpin={handleSpin}
            onResult={wheelPrize.onResult}
          />
          {marketplaceNote && (
            <p data-testid="marketplace-points-note" className="mt-2 text-caption text-stone-700">
              {marketplaceNote}
            </p>
          )}
          </div>

        </GameTabPanel>

        <GameTabPanel tab="garden" active={tab === 'garden'}>
          {/* Lô đất / mở rộng vườn (§6.7) — nhiều cây song song */}
          {garden === undefined && !gardenQ.isError && <Skeleton height={120} rounded="rounded-card" />}
          {garden === undefined && gardenQ.isError && (
            <ErrorState message={gameNewbieCopy.loadError.garden} retryLabel={gameNewbieCopy.loadError.retry} onRetry={() => gardenQ.refetch()} />
          )}
          {garden && plotsOpen && (
            <GardenPlots
              garden={garden}
              totalSeeds={profile?.totalSeeds ?? 0}
              onNeedWater={openEarn}
              waterPlotPending={waterPlotM.isPending}
              waterPlotVariables={waterPlotM.variables}
              onWaterPlot={(plotId) => waterPlotM.mutate(plotId)}
              unlockPending={unlockM.isPending}
              onUnlock={(slot) => unlockM.mutate(slot)}
            />
          )}

          {garden && !plotsOpen && <p className="text-caption text-stone-700">{gameNewbieCopy.plots.locked}</p>}

          {/* Sổ tay loài cây (Phase 3) — sưu tập khi thu hoạch */}
          {codex && codex.length > 0 && <SpeciesCodex codex={codex} />}

          {/* Tác động xanh (§6.7.7 — phần khả thi từ treesPlanted) */}
          <EcoImpact eco={eco} totalSeeds={profile?.totalSeeds} forest={forest} />

          <TreeFund
            treePointsPrice={profile?.treePointsPrice}
            points={fundPoints}
            onEarnPoints={() => router.push(POINTS_PATH)}
            buyPending={buyTreeM.isPending}
            onBuy={(idempotencyKey) => buyTreeM.mutateAsync(idempotencyKey).then(() => true, () => false)}
          />
          {marketplaceNote && (
            <p data-testid="marketplace-points-note" className="text-caption text-stone-700">
              {marketplaceNote}
            </p>
          )}

          {/* Mốc cộng đồng góp quỹ trồng cây (Phase 2) — hồ giọt nước toàn cộng đồng */}
          {community?.goal && <CommunityGoal goal={community.goal} myDrops={community.myDrops} pct={community.pct} />}

          {!GAME_SOCIAL_ON_WEB && (
            <>
              {seasonBlocks}
              {/* Bảng tin cộng đồng (§6.14.12): chỉ khi trang đã có trên web */}
              {feedRow}
            </>
          )}
        </GameTabPanel>

        {GAME_SOCIAL_ON_WEB && (
          <GameTabPanel tab="community" active={tab === 'community'}>
            {seasonBlocks}

            {/* Tặng nước bạn bè (social) */}
            {friends && friends.length > 0 && (
              <FriendGifts friends={friends} onGift={(recipientId) => giftM.mutate(recipientId)} />
            )}

            <WeeklyLeaderboard board={board} failed={boardQ.isError} onRetry={() => boardQ.refetch()} />

            {seasonBoard && seasonBoard.length > 0 && <SeasonLeaderboard rows={seasonBoard} />}

            {/* Bảng tin cộng đồng (§6.14.12): chỉ khi trang đã có trên web */}
            {feedRow}
          </GameTabPanel>
        )}
      </div>

      {/* Hộp kết quả vòng quay: ngoài khối tab để vẫn hiện khi khách đã đổi tab trong lúc quay. */}
      <WheelPrizeSheet {...wheelPrize.sheet} onUseCoupon={() => smartPush(router, '/san-pham')} />

      <GardenRulesSheet
        open={rulesOpen}
        onClose={() => setRulesOpen(false)}
        profile={profile}
        status={status}
        freezePending={freezeM.isPending}
        dewPending={dewM.isPending}
        onBuyFreeze={() => freezeM.mutate()}
        onCollectDew={() => dewM.mutate()}
        onNeedWater={openEarn}
        shopHref="/san-pham"
      />

      <EarnWaterSheet
        open={earn.open}
        onClose={closeEarn}
        totalSeeds={profile?.totalSeeds ?? 0}
        missing={earn.missing}
        checkedInToday={checkedInToday}
        dewToday={dewToday}
        checkInGain={dailyGain}
        dewGain={profile?.dewSeeds ?? null}
        checkInPending={checkInM.isPending}
        dewPending={dewM.isPending}
        onCheckIn={() => checkInM.mutate()}
        onDew={() => dewM.mutate()}
        quiz={quizState}
        onRetryQuiz={() => quizQ.refetch()}
        onGoQuiz={() => {
          if (!miniQuiz) return goTab('games', 'game-quiz');
          closeEarn();
          router.push(miniPlayPath.web('daily_quiz'));
        }}
        hasFriends={GAME_SOCIAL_ON_WEB && (friends?.length ?? 0) > 0}
        onGoFriends={() => goTab('community')}
        error={earnError}
      />

      {HarvestCelebration && (
        <HarvestCelebration
          open={harvest.open}
          coupons={harvest.meta?.coupons ?? []}
          couponTerms={harvest.reward?.couponTerms}
          guest={harvest.meta?.guest ?? false}
          onLogin={() => {
            closeHarvest();
            router.push(loginHref('/vuon-xanh'));
          }}
          points={harvest.reward?.points ?? null}
          sprout={harvest.meta?.sprout ?? false}
          canShare={harvest.meta?.canShare ?? true}
          couponCapped={harvest.meta?.couponCapped ?? null}
          nextTarget={harvest.meta?.nextTarget ?? null}
          certificate={harvest.reward?.certificate ?? null}
          species={harvestSpecies}
          onClose={closeHarvest}
          shared={harvest.shared}
          sharing={shareHarvestM.isPending}
          onShare={shareToCommunity}
          onCopyCoupon={(code) => void copyCoupon(code)}
          couponNotice={couponUse.notice}
          onCouponCart={() => {
            closeHarvest();
            couponUse.toCart();
          }}
          couponUsing={Boolean(couponUse.usingCode)}
          onUseCoupon={(code) => void couponUse.use(code, closeHarvest)}
        />
      )}
      <GameNoticeBar notice={notice} />
    </>
  );
}

export default function GamePage() {
  const phase = useAuthPhase();
  // Bản dựng sẵn cho khách (app/vuon-xanh/khach) chỉ đưa khối giới thiệu vào HTML đầu (phần tử LCP); sảnh trò chơi vẽ theo giờ trên máy khách
  // và "Chơi hôm nay" chờ dữ liệu, nên vẽ sau hydrate như bản thường để HTML máy chủ không lệch. Cũng chỉ tải "Chơi hôm nay" sau hydrate: lượt
  // hydrate của bản dựng sẵn là nhánh khách cả với máy còn cờ phiên (sẽ thành khung chờ ngay sau đó), không gọi API cho nhánh sắp bỏ.
  const hydrated = useHydrated();
  const { mini: guestMini, miniQ: guestMiniQ } = useMiniToday(false, phase === 'guest' && hydrated);
  return (
    <main className={`${PAGE_WIDE} py-6 max-md:pt-0`}>
      <PageHeader title={TITLE} backHref="/" actions={<SoundToggle />} />
      <div className="mt-4">
        {phase === 'loading' && <GardenSessionLoading />}
        {phase === 'unavailable' && <SessionUnavailable />}
        {phase === 'guest' && (
          <div className="flex flex-col gap-3">
            <GameLoginGate returnTo="/vuon-xanh" />
            <GardenPartError parts={[guestMiniQ]} />
            {hydrated && <ArcadeHubSlot mini={guestMini} guest />}
          </div>
        )}
        {phase === 'authenticated' && (
          <Suspense fallback={<GameSkeleton />}>
            <GameBody />
          </Suspense>
        )}
      </div>
    </main>
  );
}
