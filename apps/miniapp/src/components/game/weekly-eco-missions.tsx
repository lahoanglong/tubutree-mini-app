import { Check } from 'lucide-react';
import { weeklyEcoCopy, type WeeklyMission, type WeeklyMissionId } from '@tubutree/app-core/game-weekly-eco';
import { Text } from '../ui/text';
import { useWeeklyEcoMissions } from './use-weekly-eco-missions';
import '../../css/weekly-eco.css';

export interface WeeklyEcoMissionsProps {
  streakDays: number | undefined;
  lastCheckInAt: string | null | undefined;
  /** Hôm nay đã tưới, điểm danh hay hứng sương (cùng nghĩa với `WeekRhythm`). */
  activeToday: boolean;
  /** Chạm ô nhiệm vụ chưa xong: tới nơi làm việc đó (Quét đơn sàn, Sảnh Game, nút chăm vườn). Ô đã xong không có hành động. */
  onGo: (id: WeeklyMissionId) => void;
}

/** Huy hiệu Xanh Tuần: chiếc lá trong vòng tròn xanh, vẽ bằng SVG (không emoji), chỉ hiện khi xong mọi nhiệm vụ trong tuần. */
function EcoBadge() {
  return (
    <svg viewBox="0 0 32 32" className="tubu-weco-badge" data-testid="weekly-eco-badge" role="img" aria-label={weeklyEcoCopy.badgeAria}>
      <circle cx="16" cy="16" r="15" fill="var(--color-action-primary-bg)" />
      <path d="M8 23C8 14 14 8 24 8C24 18 18 24 8 23Z" fill="var(--color-text-inverse)" />
      <path d="M10.5 21.5L19 13" stroke="var(--color-action-primary-bg)" strokeWidth="1.6" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function Pill({ m, onGo }: { m: WeeklyMission; onGo: (id: WeeklyMissionId) => void }) {
  const body = (
    <>
      <span className="tubu-weco-label">
        {m.done && <Check size={14} aria-hidden="true" className="tubu-weco-check" />}
        {m.label}
      </span>
      <span className="tubu-weco-meter">
        <span className="tubu-weco-track" aria-hidden="true">
          <span className="tubu-weco-fill" style={{ width: `${Math.round((m.progress / m.goal) * 100)}%` }} />
        </span>
        <span className="tubu-weco-count">{weeklyEcoCopy.progress(m.progress, m.goal)}</span>
      </span>
    </>
  );
  // Ô đã xong chỉ để xem: không nút, không hứa thêm một hành động nào.
  if (m.done) {
    return (
      <li>
        <div className="tubu-weco-pill" data-testid={`weekly-eco-${m.id}`} data-done="true" role="img" aria-label={weeklyEcoCopy.itemAria(m)}>
          {body}
        </div>
      </li>
    );
  }
  return (
    <li>
      <button type="button" className="tubu-weco-pill tubu-press" data-testid={`weekly-eco-${m.id}`} data-done="false" aria-label={weeklyEcoCopy.itemAria(m)} onClick={() => onGo(m.id)}>
        {body}
      </button>
    </li>
  );
}

/**
 * Nhiệm vụ tuần ở đầu "Chăm vườn" (w60-01): ba ô trên một hàng (Quét đơn sàn 0/1, Chơi game xanh 0/3, Chăm cây 0/5; tắt quét đơn sàn thì còn hai ô), mỗi ô là một
 * nút một chạm tới nơi làm việc đó. Xong hết thì khối co về một dòng với huy hiệu Xanh Tuần. Tính hoàn toàn từ dữ liệu có sẵn (`game-weekly-eco` ở app-core), không có API riêng.
 */
export function WeeklyEcoMissions({ onGo, ...rhythm }: WeeklyEcoMissionsProps) {
  const eco = useWeeklyEcoMissions(rhythm);
  if (!eco.ready) return null;
  return (
    <section role="group" aria-label={weeklyEcoCopy.groupAria(eco.doneCount, eco.total)} className="tubu-weco" data-testid="weekly-eco" data-all-done={eco.allDone ? 'true' : 'false'}>
      <div className="tubu-weco-head">
        <span className="tubu-weco-title">
          {eco.allDone && <EcoBadge />}
          <Text variant="label" tone="secondary" as="h2" style={{ fontWeight: 700 }}>
            {eco.allDone ? weeklyEcoCopy.badge : weeklyEcoCopy.title}
          </Text>
        </span>
        <Text variant="label" tone="secondary" as="span" numeric>
          {weeklyEcoCopy.count(eco.doneCount, eco.total)}
        </Text>
      </div>
      {!eco.allDone && (
        <ul className="tubu-weco-list" data-count={eco.total}>
          {eco.missions.map((m) => (
            <Pill key={m.id} m={m} onGo={onGo} />
          ))}
        </ul>
      )}
    </section>
  );
}
