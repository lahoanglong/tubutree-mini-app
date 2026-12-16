import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MISSION_PATHS } from '@tubutree/app-core/game-mission-paths';
import type { WeeklyMissionId } from '@tubutree/app-core/game-weekly-eco';
import { GAME_CHECKIN_ANCHOR, extraPlotsVisible, type MissionTarget, type PrimaryWaterAction, gameNewbieCopy } from '@tubutree/app-core/game-newbie';
import { Page } from 'zmp-ui';
import { useSmartNavigate } from '../lib/smart-nav';
import type { HarvestCouponTerms, HarvestSpecies } from '../services/game-api';
import { SessionUnavailable, useLoginWithNotice } from '../components/ui/auth-gate';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { usePublicConfig } from '../hooks/use-public-config';
import { useAuthStore } from '../store/auth';
import { withReferral } from '../utils/share-link';
import { shareDescription, welcomeOfferOf } from '@tubutree/app-core/commerce/share-offer';
import { useCouponUse } from '../hooks/use-coupon-use';
import { ErrorState } from '../components/ui/empty-state';
import { Skeleton } from '../components/ui/skeleton';
import { PageHeader } from '../components/ui/page-header';
import { SegmentedTabs } from '../components/ui/segmented-tabs';
import { getErrorMessage, getLoadErrorMessage, isServerRejection } from '../services/api';
import { getDailyCheckInStatus, getLoyalty } from '../services/account-api';
import { shareLink } from '../services/zmp-bridge';
import { gardenPoints } from '@tubutree/app-core/points-lots';
import { MessagesSquare, Recycle } from 'lucide-react';
import { Text } from '../components/ui/text';
import { GameLoginGate, GameSkeleton } from '../components/game/game-states';
import { GardenHero } from '../components/game/garden-hero';
import { GameLinkRow } from '../components/game/game-link-row';
import { SeasonBanner } from '../components/game/season-banner';
import { TreeHealthAlert } from '../components/game/tree-health-alert';
import { StreakRepair } from '../components/game/streak-repair';
import { GardenDayActions, GardenRulesSheet } from '../components/game/garden-day-actions';
import { GuestBanner } from '../components/game/guest-banner';
import { TreeFund } from '../components/game/tree-fund';
import { EarnWaterSheet, type EarnQuizState } from '../components/game/earn-water-sheet';
import { isSameVNDay } from '../components/game/game-utils';
import { GardenPlots } from '../components/game/garden-plots';
import { MarketplacePointsNote } from '../components/game/marketplace-points-note';
import { SeasonPass } from '../components/game/season-pass';
import { CommunityGoal } from '../components/game/community-goal';
import { SpeciesCodex } from '../components/game/species-codex';
import { EcoImpact } from '../components/game/eco-impact';
import { LuckyWheelCard } from '../components/game/lucky-wheel-card';
import { QuizCard, type QuizReveal } from '../components/game/quiz-card';
import { MissionsCard } from '../components/game/missions-card';
import { WeeklyEcoMissions } from '../components/game/weekly-eco-missions';
import { ArcadeHub } from '../components/game/arcade-hub';
import { HarvestCelebration } from '../components/game/harvest-celebration';
import { WheelPrizeSheet } from '../components/game/wheel-prize-sheet';
import { GAME_TABS, GameTabPanel, useGameTab, type GameTabKey } from '../components/game/game-tabs';
import { useGameData } from '../components/game/use-game-data';
import { useWheelPrize } from '../components/game/use-wheel-prize';
import { useGameActions, type HarvestMeta, type HarvestReward } from '../components/game/use-game-actions';
import { SEASON_PASS_ENABLED } from '../utils/features';
import { useMiniToday } from '../hooks/use-mini-today';
import { SoundToggle } from '../components/game/sound-toggle';

export default function GamePage() {
  const phase = useAuthPhase();
  const login = useLoginWithNotice({ sessionErrorShown: true });
  const couponUse = useCouponUse();
  const navigate = useSmartNavigate();
  const publicConfig = usePublicConfig();
  const referralCode = useAuthStore((s) => s.user?.referralCode);
  const authed = phase === 'authenticated';

  const [tab, setTab] = useGameTab();
  const { profileQ, quizQ, quiz, missionsQ, missions, forest, community, codex, season, garden, gardenQ, seasonPass } =
    useGameData(authed, tab === 'garden');
  const { data: profile, isLoading, isError, error: profileError, refetch } = profileQ;

  // Quiz nhiều câu/ngày: theo dõi câu đã trả lời client-side để hiện câu kế tiếp (§6.7.8).
  const [answeredIds, setAnsweredIds] = useState<Set<string>>(new Set());
  const currentQuiz = quiz?.find((q) => !answeredIds.has(q.id));
  // Reveal "Bạn có biết…" sau khi trả lời, trước khi sang câu kế.
  const [reveal, setReveal] = useState<QuizReveal | null>(null);
  const [harvested, setHarvested] = useState(false);
  const [waterTick, setWaterTick] = useState(0);
  const [harvestCoupons, setHarvestCoupons] = useState<string[]>([]);
  const [harvestTerms, setHarvestTerms] = useState<HarvestCouponTerms[]>([]);
  const [harvestCert, setHarvestCert] = useState<string | null>(null);
  const [harvestSpecies, setHarvestSpecies] = useState<HarvestSpecies | null>(null);
  const [harvestPoints, setHarvestPoints] = useState<number | null>(null);
  const [harvestMeta, setHarvestMeta] = useState<HarvestMeta | null>(null);
  // Sheet "Kiếm nước": đích chung của mọi nút thiếu nước. `missing` = số giọt thiếu của nút đã mở nó (null: nút chính).
  const [earn, setEarn] = useState<{ open: boolean; missing: number | null }>({ open: false, missing: null });
  // Sheet ⓘ của Chăm vườn: luật chuỗi, vé giữ lửa, hứng sương và nước từ đơn hàng (w62-01 dời khỏi màn chính).
  const [rulesOpen, setRulesOpen] = useState(false);
  const loyaltyQ = useQuery({ queryKey: ['loyalty'], queryFn: getLoyalty, enabled: authed });
  // Nút điểm danh của Vườn theo trạng thái GỘP (Điểm Xanh + giọt nước): còn bấm được tới khi cả hai phần xong, để lần lỗi một phần bấm lại được.
  const checkInStatusQ = useQuery({ queryKey: ['loyalty-checkin'], queryFn: getDailyCheckInStatus, enabled: authed });
  const mini = useMiniToday(phase !== 'loading', authed);
  // Điểm dùng được (luật ở `gardenPoints`); chưa tải được thì null để nút vẫn bấm được (API là lưới an toàn).
  const { wheel: wheelPoints, fund: fundPoints, marketplaceNote } = gardenPoints(loyaltyQ.data);

  const { checkInM, dewM, freezeM, repairM, handleSpin, waterM, buyTreeM, unlockM, waterPlotM, claimPassM, claimMissionM, answerM } =
    useGameActions({
      onHarvest: (reward: HarvestReward | undefined, meta: HarvestMeta) => {
        setHarvestCoupons(meta.coupons);
        setHarvestTerms(reward?.couponTerms ?? []);
        setHarvestCert(reward?.certificate ?? null);
        setHarvestSpecies(reward?.species ?? null);
        setHarvestPoints(reward?.points ?? null);
        setHarvestMeta(meta);
        setHarvested(true); // mở modal celebration
      },
      onAnswered: (r, vars) => setReveal({ ...r, quizId: vars.id, choice: vars.choice }),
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
  const goMission = (target: MissionTarget) =>
    target === 'checkin' ? goTab('today', GAME_CHECKIN_ANCHOR) : navigate(MISSION_PATHS.miniapp[target]);
  // Nhiệm vụ tuần: quét đơn sàn mở tab gốc `/points/scan` kèm `from` để màn quét có nút lùi về Vườn; chơi game sang Sảnh Game; chăm cây cuộn tới hai nút chăm vườn.
  const goWeekly = (id: WeeklyMissionId) => {
    if (id === 'scan') navigate('/points/scan', { state: { from: '/game' } });
    else if (id === 'play') goTab('games');
    else goTab('today', GAME_CHECKIN_ANCHOR);
  };
  const shareHarvest = () => {
    const t = gameNewbieCopy.harvest;
    return shareLink({ title: t.shareTitle, description: shareDescription(t.shareDescription, welcomeOfferOf(publicConfig)), path: withReferral('/game', referralCode) }).catch(() => undefined);
  };
  const nextQuiz = () => {
    if (reveal) setAnsweredIds((prev) => new Set(prev).add(reveal.quizId));
    setReveal(null);
  };

  // Đang silent-login lúc mở app (restore chưa xong) → skeleton thay vì chớp cổng đăng nhập.
  const shell = (children: ReactNode) => (
    <Page className="tubu-nav-clear" style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title="Vườn Xanh" actions={<SoundToggle />} />
      {children}
    </Page>
  );
  if (phase === 'loading' || (authed && isLoading)) return shell(<GameSkeleton />);

  // Mất kết nối lúc khôi phục phiên: không phải khách — nói đúng vậy + Thử lại, không mời đăng nhập lại.
  if (phase === 'unavailable') return shell(<SessionUnavailable />);

  // Chỉ hiện cổng đăng nhập khi đã chắc chắn user chưa đăng nhập (status settled, không authenticated)
  // — trước đây gộp chung với nhánh loading khiến user đã logout/login lỗi bị kẹt mãi ở skeleton.
  if (!authed) return shell(<><GameLoginGate onLogin={() => login()} /><div style={{ padding: 'var(--space-stack-sm) var(--space-inset-page) 0' }}><ArcadeHub mini={mini.today} /></div></>);

  // Profile là dữ liệu chủ đạo của trang (streak/giọt nước/eco-impact) — lỗi thì phải báo rõ,
  // không để rơi xuống render với optional-chaining trông như "mất hết tiến độ".
  if (isError && !profile) return shell(<ErrorState message={getLoadErrorMessage(profileError)} onRetry={() => refetch()} />);

  const eco = profile?.ecoImpact;
  const checkedInToday = isSameVNDay(profile?.lastCheckInAt ?? null);
  // Gộp điểm + nước: nút chính chỉ chuyển sang "Nhận Điểm Xanh" khi trạng thái gộp báo còn thiếu (lastCheckInAt chỉ là phần nước); số nước hôm nay lấy từ đó (todayWater), chưa có thì suy từ hồ sơ.
  const dewToday = isSameVNDay(profile?.lastDewAt ?? null);
  const status = checkInStatusQ.data;
  const pointsPending = status ? !status.checkedInToday : false;
  const checkInSeeds = status && !status.waterDone ? status.todayWater : undefined;
  const dailyGain = checkInSeeds !== undefined ? (checkInSeeds > 0 ? checkInSeeds : null) : profile?.dailyLoginSeeds != null ? profile.dailyLoginSeeds + (profile.firstCheckinBonus ?? 0) : null;
  const quizState: EarnQuizState = quiz
    ? { status: 'ready', left: quiz.filter((q) => !answeredIds.has(q.id)).length }
    : quizQ.isError
      ? { status: 'error' }
      : { status: 'loading' };
  const earnError = checkInM.isError ? getErrorMessage(checkInM.error) : dewM.isError ? getErrorMessage(dewM.error) : null;
  const plotsOpen = garden ? extraPlotsVisible(eco?.treesPlanted, garden.plots.some((p) => !p.isHome)) : false;

  return shell(
    <>
      <div style={{ padding: '12px 16px 0', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <GuestBanner />

        {/* Điều hướng nội bộ: giữ thanh tab trong tầm tay khi cuộn hết khối dài của "Hôm nay".
            top = safe-top vì app immersive: dính mép 0 thì tab "Cộng đồng" nằm dưới status bar/capsule Zalo. */}
        <div className="sticky-below-back" style={{ position: 'sticky', top: 'var(--safe-top)', zIndex: 5, background: 'var(--color-bg-canvas)', padding: '4px 0' }}>
          <SegmentedTabs items={GAME_TABS.map((t) => ({ key: t.key, label: t.label }))} value={tab} onChange={(key) => setTab(key as GameTabKey)} />
        </div>

        {/* Chăm vườn: thẻ cây rồi hành động chính của ngày (tưới, điểm danh, nhiệm vụ) trong hai màn hình đầu. */}
        <GameTabPanel tab="today" active={tab === 'today'}>
          <GardenHero eco={eco} totalSeeds={profile?.totalSeeds} waterTick={waterTick} harvestReady={profile?.harvestReady} tankCapacity={profile?.tankCapacity} wilted={profile?.treeHealth === 'WILTED' || profile?.treeHealth === 'DEAD'}
            streakDays={status?.streakDays ?? profile?.streakDays} rhythm={{ lastCheckInAt: profile?.lastCheckInAt, activeToday: checkedInToday || dewToday || (status?.checkedInToday ?? false) }} />
          <TreeHealthAlert health={profile?.treeHealth} />

          {/* Hồi sinh chuỗi vừa mất (§streak-repair) — chỉ hiện trong cửa sổ hồi sinh */}
          {profile?.streakRepairable && (
            <StreakRepair
              brokenStreakDays={profile.brokenStreakDays}
              cost={profile.streakRepairCost}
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
              onRetryStatus={() => (checkInStatusQ.isFetching ? undefined : checkInStatusQ.refetch())}
              waterPending={waterM.isPending}
              checkInPending={checkInM.isPending || dewM.isPending}
              onClaim={claimDaily}
              onWater={(drops) => waterM.mutate(drops, { onSuccess: () => setWaterTick((k) => k + 1) })}
              onHarvest={() => waterM.mutate(0)}
              onEarn={openEarn}
              onRules={() => setRulesOpen(true)}
            />
          </div>

          <WeeklyEcoMissions streakDays={status?.streakDays ?? profile?.streakDays} lastCheckInAt={profile?.lastCheckInAt} activeToday={checkedInToday || dewToday || (status?.checkedInToday ?? false)} onGo={goWeekly} />

          <MissionsCard
            missions={missions}
            loading={missionsQ.isLoading} failed={missionsQ.isError}
            error={missionsQ.error} retrying={missionsQ.isFetching}
            onRetry={() => missionsQ.refetch()}
            streakDays={profile?.streakDays}
            claimPending={claimMissionM.isPending}
            claimVariables={claimMissionM.variables}
            onClaim={(code) => claimMissionM.mutate(code)}
            onGo={goMission}
          />

          {/* Lối vào Đổi rác lấy quà (spec 4.9) */}
          {publicConfig.waste.enabled && (
            <GameLinkRow
              icon={Recycle}
              title="Đổi rác lấy quà"
              badge="Mới"
              hint="Giọt nước dùng trong Vườn, Điểm Xanh dùng để mua sắm"
              onClick={() => navigate('/recycle')}
            />
          )}
        </GameTabPanel>

        {/* Sảnh Game: mọi game chơi được (hai game hành động, game mini, Chọn Chuẩn Xanh) trong một lưới thẻ; khối Vòng quay nằm ngay dưới. */}
        <GameTabPanel tab="games" active={tab === 'games'}>
          <ArcadeHub mini={mini.today} />
          {!mini.quiz && <div id="game-quiz">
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
          </div>}
          <div id="game-wheel" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-sm)' }}>
            <LuckyWheelCard
              cost={profile?.spinCostPoints ?? 10_000}
              bonusSpins={profile?.bonusSpins}
              points={wheelPoints}
              onEarnPoints={() => navigate('/loyalty')}
              onSpin={handleSpin}
              onResult={wheelPrize.onResult}
            />
            <MarketplacePointsNote note={marketplaceNote} />
          </div>
        </GameTabPanel>

        <GameTabPanel tab="garden" active={tab === 'garden'}>
          {/* Lô đất / mở rộng vườn (§6.7) — nhiều cây song song */}
          {garden === undefined && !gardenQ.isError && <Skeleton height={120} radius="var(--radius-card)" />}
          {garden === undefined && gardenQ.isError && (
            <ErrorState variant="inline" message={gameNewbieCopy.loadError.garden} onRetry={() => gardenQ.refetch()} retrying={gardenQ.isFetching} />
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

          {garden && !plotsOpen && (
            <Text variant="caption" tone="secondary" as="div">
              {gameNewbieCopy.plots.locked}
            </Text>
          )}

          {/* Sổ tay loài cây (Phase 3) — sưu tập khi thu hoạch */}
          {codex && codex.length > 0 && <SpeciesCodex codex={codex} />}

          {/* Tác động xanh (§6.7.7 — phần khả thi từ treesPlanted) */}
          <EcoImpact eco={eco} totalSeeds={profile?.totalSeeds} forest={forest} />

          <TreeFund
            treePointsPrice={profile?.treePointsPrice}
            points={fundPoints}
            onEarnPoints={() => navigate('/loyalty')}
            buyPending={buyTreeM.isPending}
            onBuy={(idempotencyKey) => buyTreeM.mutateAsync(idempotencyKey).then(() => true, isServerRejection)}
          />
          <MarketplacePointsNote note={marketplaceNote} />

          {/* Mốc cộng đồng góp quỹ trồng cây (Phase 2) — hồ giọt nước toàn cộng đồng */}
          {community?.goal && <CommunityGoal goal={community.goal} myDrops={community.myDrops} pct={community.pct} />}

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

          {/* Cộng đồng trong Mini App chỉ đọc (chính sách Zalo 4.6): không tặng nước bạn bè, không bảng xếp hạng người chơi, nên không có tab riêng. */}
          {/* Bảng tin cộng đồng (§6.14.12) */}
          <GameLinkRow
            icon={MessagesSquare}
            title={gameNewbieCopy.community.feedTitle}
            hint={gameNewbieCopy.community.feedHintReadOnly}
            onClick={() => navigate('/feed')}
          />
        </GameTabPanel>
      </div>
      {/* Hộp kết quả vòng quay: ngoài khối tab để vẫn hiện khi người chơi đã đổi tab trong lúc quay. */}
      <WheelPrizeSheet {...wheelPrize.sheet} onUseCoupon={() => navigate('/browse')} />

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
        onShop={() => navigate('/browse')}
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
        quiz={mini.quiz?.earn ?? quizState}
        onRetryQuiz={() => (quizQ.isFetching ? undefined : quizQ.refetch())}
        onGoQuiz={() => (mini.quiz ? (closeEarn(), navigate(mini.quiz.path)) : goTab('games', 'game-quiz'))}
        error={earnError}
      />

      {/* Harvest celebration */}
      <HarvestCelebration
        open={harvested}
        coupons={harvestCoupons}
        couponTerms={harvestTerms}
        guest={harvestMeta?.guest ?? false}
        onLogin={() => {
          setHarvested(false);
          return login();
        }}
        certificate={harvestCert}
        species={harvestSpecies}
        points={harvestPoints}
        sprout={harvestMeta?.sprout ?? false}
        couponCapped={harvestMeta?.couponCapped ?? null}
        nextTarget={harvestMeta?.nextTarget ?? null}
        onClose={() => setHarvested(false)}
        onUseCoupon={(code) => void couponUse.apply(code, () => setHarvested(false))}
        onShare={shareHarvest}
      />
    </>,
  );
}
