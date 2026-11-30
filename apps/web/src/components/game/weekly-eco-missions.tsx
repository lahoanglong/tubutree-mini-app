'use client';

import Link from 'next/link';
import { Check } from 'lucide-react';
import { weeklyEcoCopy, type WeeklyMission, type WeeklyMissionId } from '@tubutree/app-core/game-weekly-eco';
import { miniCard } from '@/components/loyalty/mini-surface';
import { useWeeklyEcoMissions } from './use-weekly-eco-missions';
import { ZALO_VERIFY_PATH, zaloVerifyCopy } from '@/lib/zalo-link';

export interface WeeklyEcoMissionsProps {
  streakDays: number | undefined;
  lastCheckInAt: string | null | undefined;
  /** Hôm nay đã tưới, điểm danh hay hứng sương (cùng nghĩa với `WeekRhythm`). */
  activeToday: boolean;
  /** Chạm ô nhiệm vụ chưa xong: tới nơi làm việc đó (Quét đơn sàn, Sảnh Game, nút chăm vườn). Ô đã xong không có hành động. */
  onGo: (id: WeeklyMissionId) => void;
}

/** Huy hiệu Xanh Tuần: chiếc lá trong vòng tròn xanh, vẽ bằng SVG (không emoji), chỉ hiện khi xong mọi nhiệm vụ trong tuần. Cùng hình với Mini App. */
function EcoBadge() {
  return (
    <svg viewBox="0 0 32 32" className="h-7 w-7 flex-none" data-testid="weekly-eco-badge" role="img" aria-label={weeklyEcoCopy.badgeAria}>
      <circle cx="16" cy="16" r="15" fill="var(--color-action-primary-bg)" />
      <path d="M8 23C8 14 14 8 24 8C24 18 18 24 8 23Z" fill="var(--color-text-inverse)" />
      <path d="M10.5 21.5L19 13" stroke="var(--color-action-primary-bg)" strokeWidth="1.6" strokeLinecap="round" fill="none" />
    </svg>
  );
}

const PILL = 'tubu-weco-pill flex flex-col justify-between gap-2 rounded-control border-0 p-2 text-left font-[inherit]';

/**
 * Tài khoản Email chưa là user thật: nhiệm vụ tuần không tính ván game, ô "Chơi game xanh" mời xác minh bằng Zalo ở trang hồ sơ (W75-01, PO 30/11)
 * thay cho số ván và thanh tiến độ.
 */
const VERIFY_ARIA = (label: string) => `${label}: ${zaloVerifyCopy.title}, bấm để xác minh bằng Zalo`;

function Pill({ m, onGo, needsPhone = false }: { m: WeeklyMission; onGo: (id: WeeklyMissionId) => void; needsPhone?: boolean }) {
  const body = (
    <>
      <span className="flex items-start gap-1 text-label font-semibold leading-tight text-stone-900 [text-wrap:balance]">
        {m.done && <Check size={14} aria-hidden="true" className="mt-px flex-none" />}
        {m.label}
      </span>
      {needsPhone ? (
        <span className="text-label font-semibold leading-tight text-forest-700" data-testid="weekly-eco-verify">
          {zaloVerifyCopy.title}
        </span>
      ) : (
        <span className="flex items-center gap-2">
          <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-stone-200" aria-hidden="true">
            <span className="block h-full rounded-full bg-forest-600" style={{ width: `${Math.round((m.progress / m.goal) * 100)}%` }} />
          </span>
          <span className="flex-none text-label tabular-nums text-stone-600">{weeklyEcoCopy.progress(m.progress, m.goal)}</span>
        </span>
      )}
    </>
  );
  if (needsPhone) {
    return (
      <li className="flex">
        <Link
          href={ZALO_VERIFY_PATH}
          className={`${PILL} tubu-press bg-forest-50 no-underline`}
          data-testid={`weekly-eco-${m.id}`}
          data-done="false"
          data-needs-phone="true"
          aria-label={VERIFY_ARIA(m.label)}
        >
          {body}
        </Link>
      </li>
    );
  }
  // Ô đã xong chỉ để xem: không nút, không hứa thêm một hành động nào.
  if (m.done) {
    return (
      <li className="flex">
        <div className={`${PILL} bg-[var(--color-bg-subtle)]`} data-testid={`weekly-eco-${m.id}`} data-done="true" role="img" aria-label={weeklyEcoCopy.itemAria(m)}>
          {body}
        </div>
      </li>
    );
  }
  return (
    <li className="flex">
      <button
        type="button"
        className={`${PILL} tubu-press cursor-pointer bg-forest-50`}
        data-testid={`weekly-eco-${m.id}`}
        data-done="false"
        aria-label={weeklyEcoCopy.itemAria(m)}
        onClick={() => onGo(m.id)}
      >
        {body}
      </button>
    </li>
  );
}

/**
 * Nhiệm vụ tuần ở đầu "Chăm vườn" (w60-01, cùng số đo với Mini App): ba ô trên một hàng (Quét đơn sàn 0/1, Chơi game xanh 0/3, Chăm cây 0/5; tắt quét đơn sàn thì còn hai ô),
 * mỗi ô là một nút một chạm tới nơi làm việc đó. Xong hết thì khối co về một dòng với huy hiệu Xanh Tuần. Tính hoàn toàn từ dữ liệu có sẵn (`game-weekly-eco` ở app-core), không có API riêng.
 */
export function WeeklyEcoMissions({ onGo, ...rhythm }: WeeklyEcoMissionsProps) {
  const eco = useWeeklyEcoMissions(rhythm);
  if (!eco.ready) return null;
  return (
    <section
      role="group"
      aria-label={weeklyEcoCopy.groupAria(eco.doneCount, eco.total)}
      className={`flex flex-col gap-2 px-4 py-3 ${miniCard}`}
      data-testid="weekly-eco"
      data-all-done={eco.allDone ? 'true' : 'false'}
    >
      <div className={`flex items-center justify-between gap-4 ${eco.allDone ? 'min-h-11' : 'min-h-7'}`}>
        <span className="inline-flex items-center gap-2">
          {eco.allDone && <EcoBadge />}
          <h2 className="m-0 text-label font-bold text-stone-600">{eco.allDone ? weeklyEcoCopy.badge : weeklyEcoCopy.title}</h2>
        </span>
        <span className="text-label tabular-nums text-stone-600">{weeklyEcoCopy.count(eco.doneCount, eco.total)}</span>
      </div>
      {!eco.allDone && (
        <ul className={`m-0 grid list-none gap-2 p-0 ${eco.total === 2 ? 'grid-cols-2' : 'grid-cols-3'}`} data-count={eco.total}>
          {eco.missions.map((m) => (
            <Pill key={m.id} m={m} onGo={onGo} needsPhone={m.id === 'play' && eco.playNeedsPhone} />
          ))}
        </ul>
      )}
    </section>
  );
}
