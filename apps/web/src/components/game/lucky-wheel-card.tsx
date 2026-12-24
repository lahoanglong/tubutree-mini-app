import { FerrisWheel } from 'lucide-react';
import type { SpinResult } from '@tubutree/app-core/api/game';
import { GameCard } from './game-card';
import { WheelOfFortune } from './wheel';

export function LuckyWheelCard({
  cost,
  bonusSpins,
  points,
  onEarnPoints,
  onSpin,
  onResult,
}: {
  cost: number;
  bonusSpins?: number;
  points: number | null;
  onEarnPoints: () => void;
  onSpin: () => Promise<SpinResult>;
  onResult: (prize: SpinResult['prize'] | null, replayed?: boolean) => void;
}) {
  return (
    <GameCard title="Vòng quay may mắn" icon={FerrisWheel}>
      <WheelOfFortune cost={cost} bonusSpins={bonusSpins} points={points} onEarnPoints={onEarnPoints} onSpin={onSpin} onResult={onResult} />
    </GameCard>
  );
}
