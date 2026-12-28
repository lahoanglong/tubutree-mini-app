import type { WheelState } from '@tubutree/app-core/api/event-wheel';
import { prizeTiles, wheelTaskCopy, type PrizeTile } from '@tubutree/app-core/commerce/wheel-tasks';
import { Heading, Text } from '../ui/text';
import { plainList, taskCard } from './task-row';
import { PrizeGlyph, PrizeThumb } from './wheel-face';

/** Nút trần bọc ảnh và tên món: chạm mở trang món. */
export const bareButton = { display: 'block', width: '100%', margin: 0, padding: 0, border: 0, background: 'none', color: 'inherit', font: 'inherit', textAlign: 'left' } as const;

function Tile({ tile, id }: { tile: PrizeTile; id: string }) {
  return (
    <>
      <span style={{ display: 'block', width: '100%', aspectRatio: '1', borderRadius: '.75rem', overflow: 'hidden', background: 'var(--color-bg-subtle)' }}>
        {tile.type === 'PHYSICAL_GIFT' ? (
          <PrizeThumb url={tile.imageUrl} px={160} />
        ) : (
          <svg viewBox="-43 -43 86 86" aria-hidden="true" style={{ display: 'block', width: '100%', height: '100%' }}>
            <PrizeGlyph type={tile.type} r={24} id={id} />
          </svg>
        )}
      </span>
      <Text variant="body-sm" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', marginTop: '.375rem' }}>
        {tile.label}
      </Text>
    </>
  );
}

/** Lưới "Giải thưởng": mỗi quà một thẻ có hình, chạm mở trang món. */
export function PrizeGrid({ state, onOpen }: { state: Pick<WheelState, 'prizes' | 'milestones'>; onOpen: (slug: string) => void }) {
  const tiles = prizeTiles(state);
  if (tiles.length === 0) return null;
  return (
    <section aria-label={wheelTaskCopy.prizes} style={taskCard}>
      <Heading variant="title-sm" font="ui">{wheelTaskCopy.prizes}</Heading>
      <ul style={{ ...plainList, marginTop: '.75rem', display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '.75rem' }}>
        {tiles.map((t, i) => (
          <li key={t.label}>
            {t.slug ? (
              <button type="button" className="tubu-press-card" style={bareButton} onClick={() => onOpen(t.slug!)}>
                <Tile tile={t} id={`wf-tile-${i}`} />
              </button>
            ) : (
              <Tile tile={t} id={`wf-tile-${i}`} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
