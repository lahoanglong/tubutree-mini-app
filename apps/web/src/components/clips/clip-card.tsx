import Link from 'next/link';
import { clipLabel, formatClipDuration, type ClipCard as Clip } from '@tubutree/app-core/api/clips';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ArticleImage } from '@/components/articles/article-image';
import { clipPath } from '@/lib/clips';

const CLAMP = (lines: number) => ({ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden' });

/** Thẻ một video ở lưới "Video mẹo": ảnh bìa dọc 9:16 kèm độ dài, tiêu đề 2 dòng. Cả thẻ là một link tới trang xem video. */
export function ClipCard({ clip, priority = false }: { clip: Clip; priority?: boolean }) {
  const title = clipLabel(clip) || fillCopy('clip.title');
  return (
    <Link href={clipPath(clip.id)} data-testid="clip-card" aria-label={fillCopy('clip.openAria', { title })} className="group flex min-h-11 flex-col gap-2 rounded-card">
      <div className="relative" style={{ aspectRatio: '9 / 16', borderRadius: 'var(--radius-media)', background: 'var(--color-bg-media)', overflow: 'hidden' }}>
        <ArticleImage
          src={clip.posterUrl}
          alt=""
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }}
        />
        <span
          className="absolute bottom-2 right-2 px-2"
          style={{ borderRadius: 'var(--radius-pill)', background: 'var(--color-bg-scrim)', color: 'var(--color-text-inverse)', fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)' }}
        >
          {formatClipDuration(clip.durationSec)}
        </span>
      </div>
      <h3
        className="group-hover:underline"
        style={{ ...CLAMP(2), margin: 0, fontFamily: 'var(--font-ui)', fontSize: 'var(--type-title-sm-size)', lineHeight: 'var(--type-title-sm-lh)', fontWeight: 700, color: 'var(--color-text-primary)' }}
      >
        {title}
      </h3>
    </Link>
  );
}

/** Lưới thẻ video: 2 cột ở điện thoại, 3 từ md, 4 từ lg. */
export const CLIP_GRID = 'grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-4';
