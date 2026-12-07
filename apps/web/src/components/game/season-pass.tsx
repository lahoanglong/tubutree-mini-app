import { Check, Lock, Star, Ticket } from 'lucide-react';
import type { SeasonPassReward, SeasonPassState, SeasonPassTier } from '@tubutree/app-core/api/game';
import { guestCheckInCopy } from '@tubutree/app-core/daily-check-in-guest-copy';
import { ProgressBar } from '@/components/ui/progress-bar';
import { ui } from '@/lib/guest-ui';
import { GuestPointsNote } from '@/components/loyalty/guest-points-note';
import { miniBtnSecondary } from '@/components/loyalty/mini-surface';
import { formatDrops, formatNumber, formatPoints } from './format';
import { GameCard } from './game-card';

type Track = 'free' | 'premium';

const xpText = (n: number) => `${formatNumber(n)} điểm kinh nghiệm`;
const rewardText = (r: SeasonPassReward) => (r.type === 'SEEDS' ? formatDrops(r.amount) : formatPoints(r.amount));

function ClaimedMark() {
  return (
    <div className="mt-1 flex items-center justify-center gap-1 text-caption text-stone-600">
      <Check className="h-4 w-4" aria-hidden="true" />
      Đã nhận
    </div>
  );
}

// Chặng Mùa (Season Pass) — ladder bậc XP theo điểm danh
export function SeasonPass({
  pass,
  claimPending,
  claimVariables,
  onClaim,
}: {
  pass: SeasonPassState;
  claimPending: boolean;
  claimVariables: { tier: number; track: Track } | undefined;
  onClaim: (tier: number, track: Track) => void;
}) {
  const tiers = pass.tiers ?? [];
  const xp = pass.xp ?? 0;
  const maxXp = tiers[tiers.length - 1]?.xpRequired ?? 1;
  const ppct = maxXp > 0 ? Math.min(100, Math.round((xp / maxXp) * 100)) : 0;
  // Khách vãng lai chưa nhận được Điểm Xanh: bậc thưởng điểm không hứa số điểm, không có nút nhận; bậc giọt nước giữ nguyên.
  const pointsHidden = (r: SeasonPassReward) => !!pass.pointsBlocked && r.type === 'POINTS';
  const showGuestNote = tiers.some((t) => pointsHidden(t.free) || pointsHidden(t.premium));
  const rewardLabel = (r: SeasonPassReward) => (pointsHidden(r) ? guestCheckInCopy.seasonPoints : rewardText(r));
  return (
    <GameCard title="Chặng Mùa" icon={Ticket}>
      <p className="text-caption text-stone-700">{`Điểm danh mỗi ngày để lên bậc mùa "${pass.seasonTitle ?? ''}"`}</p>
      <div className="mb-1 mt-2.5 flex justify-between text-caption tabular-nums">
        <span className="font-semibold text-forest-700">{xpText(xp)}</span>
        <span className="text-stone-600">{xpText(maxXp)}</span>
      </div>
      <ProgressBar value={ppct} max={100} ariaLabel="Tiến độ bậc mùa" />

      {!pass.premiumEligible && (
        <p className="mt-2 flex items-center gap-1.5 text-caption text-promo-fg">
          <Lock className="h-4 w-4 flex-none" aria-hidden="true" />
          Cần có gói định kỳ đã giao ít nhất một đơn để mở phần thưởng Cao cấp.
        </p>
      )}

      {showGuestNote && <GuestPointsNote margin="12px 0 0" />}

      <div className="mt-3 flex flex-col gap-2">
        {tiers.map((t: SeasonPassTier) => {
          const busy = (track: Track) => claimPending && claimVariables?.tier === t.tier && claimVariables?.track === track;
          const premiumLocked = !t.unlocked || !pass.premiumEligible;
          // Bậc đã mở mà thiếu gói định kỳ: nói đúng lý do ở nút (dòng gợi ý nằm đầu thẻ, xa các hàng bậc), cùng độ dài chữ "Chưa mở" nên không đổi bố cục.
          const needPlan = t.unlocked && !pass.premiumEligible;
          return (
            // Bậc khoá khác bậc mở bằng nền trắng + viền nét đứt, không làm mờ: chữ phải giữ ≥ 4,5:1.
            <div
              key={t.tier}
              className={`rounded-control border p-3 ${t.unlocked ? 'border-transparent bg-stone-50' : 'border-dashed border-[color:var(--color-border-strong)] bg-stone-0'}`}
            >
              <div className="mb-1 flex items-center justify-between text-caption">
                <span className="font-semibold text-stone-900">{`Bậc ${t.tier + 1}`}</span>
                <span className="text-stone-600">{xpText(t.xpRequired)}</span>
              </div>
              <div className="flex gap-2">
                <div className="min-w-0 flex-1 text-center">
                  <div className="text-caption text-stone-700">Miễn phí</div>
                  <div className="text-caption font-semibold text-forest-700">{rewardLabel(t.free)}</div>
                  {t.claimedFree ? (
                    <ClaimedMark />
                  ) : pointsHidden(t.free) ? null : (
                    <button
                      type="button"
                      disabled={!t.unlocked}
                      aria-busy={busy('free') || undefined}
                      aria-disabled={busy('free') || undefined}
                      onClick={() => {
                        if (busy('free')) return;
                        onClaim(t.tier, 'free');
                      }}
                      className={`${ui.btnPrimary} mt-1 w-full gap-1`}
                    >
                      {!t.unlocked && <Lock className="h-4 w-4" aria-hidden="true" />}
                      {t.unlocked ? 'Nhận' : 'Chưa mở'}
                    </button>
                  )}
                </div>
                <div className="min-w-0 flex-1 text-center">
                  <div className="flex items-center justify-center gap-1 text-caption text-honey-600">
                    <Star className="h-4 w-4" aria-hidden="true" />
                    Cao cấp
                  </div>
                  <div className="text-caption font-semibold text-honey-600">{rewardLabel(t.premium)}</div>
                  {t.claimedPremium ? (
                    <ClaimedMark />
                  ) : pointsHidden(t.premium) ? null : (
                    <button
                      type="button"
                      disabled={premiumLocked}
                      aria-label={needPlan ? 'Cần gói định kỳ để nhận phần thưởng Cao cấp' : undefined}
                      aria-busy={busy('premium') || undefined}
                      aria-disabled={busy('premium') || undefined}
                      onClick={() => {
                        if (busy('premium')) return;
                        onClaim(t.tier, 'premium');
                      }}
                      className={`${miniBtnSecondary} mt-1 w-full gap-1`}
                    >
                      {premiumLocked && <Lock className="h-4 w-4" aria-hidden="true" />}
                      {needPlan ? 'Cần gói' : premiumLocked ? 'Chưa mở' : 'Nhận'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </GameCard>
  );
}
