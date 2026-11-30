import { useContext } from 'react';
import { Share2, Volume2, VolumeX } from 'lucide-react';
import { clipProductCard, type ClipCard, type ClipProduct } from '@tubutree/app-core/api/clips';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { trackContent } from '../../services/content-tracker';
import { haptic } from '../../utils/haptic';
import { miniAppLink } from '../../utils/miniapp-link';
import { useShareWithFallback } from '../share-sheet';
import { Icon } from '../ui/icon';
import { ProductCardQuickAddContext } from '../ui/product-card-quick-add';
import { ClipPlayer } from './clip-player';
import { ClipProductBar } from './clip-product-bar';
import '../../css/clips.css';

/** Caption dài hơn thế này thì hiện chữ "Xem thêm" (hai dòng ở 375px chứa khoảng chừng ấy). */
const LONG_CAPTION = 70;

export interface ClipSlideProps {
  clip: ClipCard;
  index: number;
  active: boolean;
  mounted: boolean;
  preload: 'auto' | 'metadata';
  muted: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onToggleMute: () => void;
}

/** Một video của dải lướt: phát, chú thích hai dòng, nút loa và chia sẻ, thẻ sản phẩm. Thêm giỏ đi qua `ProductCardQuickAddContext` của `HomeQuickAddProvider`. */
export function ClipSlide({ clip, index, active, mounted, preload, muted, expanded, onToggleExpand, onToggleMute }: ClipSlideProps) {
  const share = useShareWithFallback();
  const quickAdd = useContext(ProductCardQuickAddContext);
  const text = clip.caption.trim() || clip.title.trim();
  const onShare = () => {
    haptic('light');
    const path = `/clips/${encodeURIComponent(clip.id)}`;
    void share({ title: clip.title || fillCopy('clip.title'), description: clip.caption, thumbnail: clip.posterUrl, path }, miniAppLink(path));
  };
  return (
    <section className="tubu-clip" data-index={index} data-clip-id={clip.id} data-testid="clip-slide" aria-label={clip.title || fillCopy('clip.title')}>
      <ClipPlayer
        clip={clip}
        active={active}
        mounted={mounted}
        preload={preload}
        muted={muted}
        onViewed={() => trackContent({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: clip.id })}
        onCompleted={() => trackContent({ kind: 'VIDEO_COMPLETE', contentType: 'VIDEO', contentId: clip.id })}
      />
      <div className="tubu-clip__scrim" aria-hidden />
      <div className="tubu-clip__rail">
        <button type="button" className="tubu-clip__btn tubu-press" data-testid="clip-mute" aria-label={fillCopy(muted ? 'clip.unmute' : 'clip.mute')} onClick={onToggleMute}>
          <Icon icon={muted ? VolumeX : Volume2} size="md" tone="inverse" />
        </button>
        <button type="button" className="tubu-clip__btn tubu-press" data-testid="clip-share" aria-label={fillCopy('clip.share')} onClick={onShare}>
          <Icon icon={Share2} size="md" tone="inverse" />
        </button>
      </div>
      <div className="tubu-clip__info">
        {text && (
          <button type="button" className="tubu-clip__caption" data-testid="clip-caption" aria-expanded={expanded} onClick={onToggleExpand}>
            <span className="tubu-clip__caption-text">{text}</span>
            {text.length > LONG_CAPTION && <span className="tubu-clip__more">{fillCopy(expanded ? 'clip.less' : 'clip.more')}</span>}
          </button>
        )}
        <ClipProductBar
          products={clip.products}
          onOpen={(p: ClipProduct) => trackContent({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: clip.id, productId: p.id })}
          onAdd={(p: ClipProduct) => {
            trackContent({ kind: 'ADD_TO_CART', contentType: 'VIDEO', contentId: clip.id, productId: p.id });
            quickAdd?.add(clipProductCard(p), null);
          }}
        />
      </div>
    </section>
  );
}
