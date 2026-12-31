import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, X } from 'lucide-react';
import type { ProductDetail } from '@tubutree/app-core/api/catalog';
import { photoStyle, photoWidth, storyParts, type StoryPartView } from '@tubutree/app-core/commerce/story-parts';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { ProductStoryConfig } from '@tubutree/shared-types';
import { servedImageUrl, useSizedImage } from '../../utils/image-src';
import { Button } from './button';
import { ConsultButton } from '../consult/consult-button';
import { useOrderingPaused } from '../consult/ordering-paused';
import { Icon } from './icon';
import { ProductImageFallback } from './product-image';
import { SectionTitle } from './section-title';
import '../../css/story.css';
import '../../css/story-reel.css';

export interface ProductStoryShowcaseProps {
  product: ProductDetail;
  /** Trả Promise thì `Button` khoá chạm lại tới khi xong; trả void thì không khoá. */
  onAddToCart?: () => void | Promise<unknown>;
  onBuyNow?: () => void | Promise<unknown>;
  /** Hết hàng hoặc chưa mua được: khoá hai nút ở thanh dưới của khung toàn màn. */
  buyDisabled?: boolean;
  /** Câu chuyện để vẽ: `resolveStoryConfig(product)` ở trang khách, bản đang soạn ở Admin. Null hoặc thiếu phần thì không vẽ gì. */
  config: ProductStoryConfig | null;
  /** Một ảnh hỏng hẳn (đã thử cả bản gốc): trang sản phẩm ẩn cả khối. Không truyền (Reel đang mở, xem thử ở Admin) thì phần đó hiện ô thay thế. */
  onPhotoError?: () => void;
  /** true: khung 100dvh dạng Reel, có thanh mua ghim đáy. */
  fullscreen?: boolean;
  onClose?: () => void;
  /** Reel của Trang chủ: thanh đáy là "Thêm vào giỏ · giá" và "Câu chuyện kế" (không có "Mua ngay"). */
  reel?: boolean;
  /** Giá đã định dạng ghi trên nút thêm giỏ của Reel; thiếu thì nút chỉ ghi "Thêm vào giỏ". */
  addPrice?: string;
  /** Chuyển sang Reel kế; không truyền thì không có nút "Câu chuyện kế". */
  onNext?: () => void;
  /** Vị trí trong dải, vd "2/8", hiện nhỏ cạnh tiêu đề đầu khung toàn màn. */
  position?: string;
}

/** Bề rộng khung ảnh của một phần (CSS px), xem `.tubu-story-part` trong story.css. */
const FRAME = 150;

function StoryPhoto({ part, brand, onError }: { part: StoryPartView; brand: string; onError?: () => void }) {
  const src = servedImageUrl(part.photoUrl);
  const { img, fallBack } = useSizedImage(src, photoWidth(part.crop, FRAME));
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const fail = () => {
    if (fallBack()) return;
    setFailedSrc(src);
    onError?.();
  };
  return (
    <span className="tubu-story-photo">
      {img && failedSrc !== src ? (
        <img src={img.src} srcSet={img.srcSet} alt="" loading="lazy" decoding="async" style={photoStyle(part.crop)} onError={fail} />
      ) : (
        <ProductImageFallback brand={brand} compact />
      )}
    </span>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

function Fullscreen({ props, body }: { props: ProductStoryShowcaseProps; body: JSX.Element }) {
  const { product, onClose, onAddToCart, onBuyNow, buyDisabled = false, reel = false, addPrice, onNext, position } = props;
  const paused = useOrderingPaused();
  const root = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeRef.current?.();
        return;
      }
      if (e.key !== 'Tab' || !root.current) return;
      const items = Array.from(root.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus();
    };
  }, []);

  const title = fillCopy('story.title');
  const heading = <SectionTitle block>{title}</SectionTitle>;
  const addLabel = reel && addPrice ? fillCopy('reel.addPrice', { price: addPrice }) : fillCopy('story.addToCart');
  return createPortal(
    <div ref={root} role="dialog" aria-modal="true" aria-label={title} className="tubu-story-dialog">
      <div className="tubu-story-dialog-head">
        <button ref={closeBtn} type="button" data-testid="story-close" aria-label={fillCopy('story.close')} className="tubu-story-close tubu-press tubu-hit-44-square" onClick={onClose}>
          <Icon icon={X} size="md" />
        </button>
        {position ? (
          <div className="tubu-reel-heading">
            {heading}
            <span data-testid="story-position" className="tubu-story-position">
              {position}
            </span>
          </div>
        ) : (
          heading
        )}
      </div>
      <div data-testid="story-scroll" tabIndex={0} className="tubu-story-scroll">
        <p className="tubu-story-product-name">{product.name}</p>
        {body}
      </div>
      {paused ? (
        <div className="tubu-story-bar">
          {onNext && (
            <Button variant="secondary" size="lg" data-testid="story-next" aria-label={fillCopy('reel.nextAria')} onPress={onNext}>
              {fillCopy('reel.next')}
            </Button>
          )}
          <ConsultButton size="lg" />
        </div>
      ) : reel ? (
        <div className="tubu-story-bar" data-reel="true">
          {onNext && (
            <Button variant="secondary" size="lg" className="tubu-reel-next-btn" data-testid="story-next" aria-label={fillCopy('reel.nextAria')} onPress={onNext}>
              <span className="tubu-reel-next">
                <span className="tubu-reel-next-label">{fillCopy('reel.next')}</span>
                <Icon icon={ChevronRight} size="sm" tone="current" />
              </span>
            </Button>
          )}
          <Button variant="primary" size="lg" className="tubu-reel-add-btn" data-testid="story-add-to-cart" disabled={buyDisabled} onPress={() => onAddToCart?.()}>
            {buyDisabled ? fillCopy('story.soldOut') : addLabel}
          </Button>
        </div>
      ) : (
        <div className="tubu-story-bar">
          <Button variant="secondary" size="lg" data-testid="story-add-to-cart" disabled={buyDisabled} onPress={() => onAddToCart?.()}>
            {fillCopy('story.addToCart')}
          </Button>
          <Button variant="primary" size="lg" data-testid="story-buy-now" disabled={buyDisabled} onPress={() => onBuyNow?.()}>
            {fillCopy(buyDisabled ? 'story.soldOut' : 'story.buyNow')}
          </Button>
        </div>
      )}
    </div>,
    document.body,
  );
}

export function ProductStoryShowcase(props: ProductStoryShowcaseProps): JSX.Element | null {
  const { product, config, fullscreen } = props;
  const parts = useMemo(() => storyParts(config), [config]);
  if (!parts) return null;

  const title = fillCopy('story.title');
  const section = (
    <section data-testid="product-story" aria-label={title} data-inline={fullscreen ? undefined : 'true'} className="tubu-story">
      {!fullscreen && (
        <SectionTitle block style={{ marginBottom: 'var(--space-stack-sm)' }}>
          {title}
        </SectionTitle>
      )}
      <ol className="tubu-story-parts">
        {parts.map((p) => (
          <li key={p.part} data-testid="story-step-card" data-part={p.part} className="tubu-story-part">
            <StoryPhoto part={p} brand={product.brand} onError={props.onPhotoError} />
            <div className="tubu-story-part-text">
              <h3 className="tubu-story-part-title">{p.heading}</h3>
              <p className="tubu-story-part-body">{p.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
  return fullscreen ? <Fullscreen props={props} body={section} /> : section;
}
