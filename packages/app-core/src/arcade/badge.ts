import { fillArc } from '../arcade-game-copy';
import { arcadeWindowAt, nextArcadeWindowStart, type ArcadeWindowId } from './arcade-config';

export function arcadeWindowBadge(now: Date): { activeWindow: ArcadeWindowId | null; label: string; hint: string } {
  const activeWindow = arcadeWindowAt(now);
  const hint = activeWindow ? `arcade.badge.active.${activeWindow}` : `arcade.badge.next.${arcadeWindowAt(nextArcadeWindowStart(now))}`;
  return { activeWindow, label: fillArc('arcade.badge.label'), hint: fillArc(hint) };
}
