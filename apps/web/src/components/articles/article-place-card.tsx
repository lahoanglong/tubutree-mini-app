import type { CSSProperties } from 'react';
import type { PublicPlace } from '@tubutree/shared-types';
import { fillLazyCopy } from '@tubutree/app-core/commerce/web-lazy-copy';
import { formatDate } from '@/lib/format-date';
import { ArticleImage } from './article-image';

const type = (v: string, weight?: number): CSSProperties => ({
  fontSize: `var(--type-${v}-size)`,
  lineHeight: `var(--type-${v}-lh)`,
  fontWeight: weight ?? (`var(--type-${v}-weight)` as unknown as number),
});
const LINE: CSSProperties = { ...type('body-md'), color: 'var(--color-text-secondary)', margin: 'var(--space-stack-xs) 0 0' };

/** Địa điểm giữa bài Cẩm nang, chỗ của đoạn `{{place:<slug>}}`: chỉ chữ biên tập và nút mở Google Maps, không điểm sao hay đánh giá của Google. */
export function ArticlePlaceCard({ place }: { place: PublicPlace }) {
  return (
    <section
      data-testid="article-place"
      aria-label={place.name}
      style={{ margin: 'var(--space-stack-lg) 0 0', padding: 'var(--space-inline-md)', border: '1px solid var(--color-border-subtle)', borderRadius: 'var(--radius-card)' }}
    >
      {place.photoUrl && (
        <ArticleImage
          src={place.photoUrl}
          alt={place.name}
          loading="lazy"
          decoding="async"
          style={{ display: 'block', width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 'var(--radius-media)', background: 'var(--color-bg-media)', marginBottom: 'var(--space-stack-md)' }}
        />
      )}
      <h3 style={{ ...type('title-sm', 700), fontFamily: 'var(--font-ui)', color: 'var(--color-text-primary)', margin: 0 }}>{place.name}</h3>
      <p style={LINE}>
        {place.kind} · {place.area}
      </p>
      <p style={{ ...LINE, color: 'var(--color-text-primary)' }}>{place.note}</p>
      {place.openingHours && <p style={LINE}>{fillLazyCopy('guide.placeHours', { hours: place.openingHours })}</p>}
      {place.stale && (
        <p data-testid="article-place-stale" style={{ ...LINE, ...type('caption') }}>
          {fillLazyCopy('guide.placeChecked', { date: formatDate(place.checkedAt) })}
        </p>
      )}
      <a
        href={place.mapsUrl}
        target="_blank"
        rel="nofollow noopener noreferrer"
        aria-label={`${fillLazyCopy('guide.placeMaps')}: ${place.name}`}
        className="mt-3 inline-flex min-h-11 items-center justify-center rounded-control bg-[var(--color-action-secondary-bg)] px-4 text-sm font-semibold text-[color:var(--color-action-secondary-fg)]"
      >
        {fillLazyCopy('guide.placeMaps')}
      </a>
    </section>
  );
}
