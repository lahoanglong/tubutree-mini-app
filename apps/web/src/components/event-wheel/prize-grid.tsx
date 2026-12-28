import Link from 'next/link';
import { prizeTiles, wheelTaskCopy, type PrizeTile } from '@tubutree/app-core/commerce/wheel-tasks';
import type { WheelState } from '@tubutree/app-core/api/event-wheel';
import { PrizeGlyph, PrizeThumb } from './wheel-face';
import { taskCard, taskTitle } from './task-row';

function Tile({ tile, id }: { tile: PrizeTile; id: string }) {
  return (
    <>
      <span className="block aspect-square w-full overflow-hidden rounded-xl">
        {tile.type === 'PHYSICAL_GIFT' ? (
          <PrizeThumb url={tile.imageUrl} px={160} />
        ) : (
          <span className="flex h-full w-full items-center justify-center bg-[var(--color-bg-subtle)]">
            <svg viewBox="-26 -26 52 52" aria-hidden="true" className="h-3/5 w-3/5">
              <PrizeGlyph type={tile.type} r={24} id={id} />
            </svg>
          </span>
        )}
      </span>
      <span className="mt-1.5 line-clamp-2 min-h-10 text-sm leading-5 text-[color:var(--color-text-primary)]">{tile.label}</span>
    </>
  );
}

/** Lưới "Giải thưởng": mỗi quà một thẻ có hình, chạm mở trang món. */
export function PrizeGrid({ state }: { state: Pick<WheelState, 'prizes' | 'milestones'> }) {
  const tiles = prizeTiles(state);
  if (tiles.length === 0) return null;
  return (
    <section aria-label={wheelTaskCopy.prizes} className={taskCard}>
      <h3 className={taskTitle}>{wheelTaskCopy.prizes}</h3>
      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map((t, i) => (
          <li key={t.label} className="min-w-0">
            {t.slug ? (
              <Link href={`/san-pham/${encodeURIComponent(t.slug)}`} prefetch={false} className="tubu-press block rounded-xl">
                <Tile tile={t} id={`wf-tile-${i}`} />
              </Link>
            ) : (
              <Tile tile={t} id={`wf-tile-${i}`} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
