'use client';

// Nguồn: apps/miniapp/src/components/ui/product-story-showcase.tsx (cùng props, cùng test-id).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProductDetail } from '@tubutree/app-core/api/catalog';
import { ChevronRight } from 'lucide-react';
import type { ProductStoryConfig } from '@tubutree/shared-types';
import { photoStyle, photoWidth, storyParts, type StoryPartView } from '@tubutree/app-core/commerce/story-parts';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { servedImageUrl, useSizedImage } from '@/lib/image-src';
import { usePressLock } from '@/lib/use-press-lock';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { ProductImageFallback } from './product-image';
import { SectionTitle } from './section-title';

export interface ProductStoryShowcaseProps {
  product: ProductDetail;
  /** Trả Promise thì nút khoá chạm lại tới khi xong (như `Button` của Mini); trả void thì không khoá. */
  onAddToCart?: () => void | Promise<unknown>;
  onBuyNow?: () => void | Promise<unknown>;
  /** Hết hàng hoặc chưa mua được: khoá hai nút ở thanh dưới của khung toàn màn. */
  buyDisabled?: boolean;
  /** Câu chuyện để vẽ: `resolveStoryConfig(product)` ở trang khách, bản đang soạn ở Admin. Null hoặc thiếu phần thì không vẽ gì. */
  config: ProductStoryConfig | null;
  /** Một ảnh hỏng hẳn (đã thử cả bản gốc): trang sản phẩm ẩn cả khối. Không truyền (Reel đang mở, xem thử ở Admin) thì phần đó hiện ô thay thế. */
  onPhotoError?: () => void;
  /** Khung 100dvh dạng Reel, có nút đóng và thanh mua ghim đáy. */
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

const FOCUSABLE = 'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Bề rộng khung ảnh của một phần (CSS px): hàng ngang ở điện thoại, cột ở máy tính (xem `.tubu-story-part` trong mini.css). */
const FRAME_PHONE = 150;
const FRAME_DESKTOP = 210;

function StoryPhoto({ part, brand, onError }: { part: StoryPartView; brand: string; onError?: () => void }) {
  const src = servedImageUrl(part.photoUrl);
  const wide = photoWidth(part.crop, FRAME_DESKTOP);
  const { img, fallBack } = useSizedImage(src, wide, `(min-width: 64rem) ${wide}px, ${photoWidth(part.crop, FRAME_PHONE)}px`);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const ref = useRef<HTMLImageElement>(null);
  const fail = () => {
    if (fallBack()) return;
    setFailedSrc(src);
    onError?.();
  };
  // Ảnh trong HTML dựng sẵn có thể đã lỗi trước khi React hydrate; sự kiện lỗi đó không phát lại.
  useEffect(() => {
    const el = ref.current;
    if (el?.complete && el.naturalWidth === 0 && el.currentSrc) fail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);
  return (
    <span className="tubu-story-photo">
      {img && failedSrc !== src ? (
        // eslint-disable-next-line @next/next/no-img-element -- ảnh cắt theo vùng, cỡ đã đổi qua API
        <img ref={ref} src={img.src} srcSet={img.srcSet} sizes={img.sizes} alt="" loading="lazy" decoding="async" style={photoStyle(part.crop)} onError={fail} />
      ) : (
        <ProductImageFallback brand={brand} compact />
      )}
    </span>
  );
}

export function ProductStoryShowcase({ product, onAddToCart, onBuyNow, buyDisabled = false, config, onPhotoError, fullscreen = false, onClose, reel = false, addPrice, onNext, position }: ProductStoryShowcaseProps) {
  const parts = useMemo(() => storyParts(config), [config]);
  const paused = useOrderingPaused();
  const addPress = usePressLock(onAddToCart);
  const buyPress = usePressLock(onBuyNow);
  const rootRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const shown = parts !== null;
  useEffect(() => {
    if (!fullscreen || !shown) return;
    const before = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab' || !rootRef.current) return;
      const items = Array.from(rootRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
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
      if (before && typeof before.focus === 'function') before.focus();
    };
  }, [fullscreen, shown]);

  if (!parts) return null;
  const title = fillCopy('story.title');

  const body = (
    <ol className="tubu-story-parts">
      {parts.map((p) => (
        <li key={p.part} data-testid="story-step-card" data-part={p.part} className="tubu-story-part">
          <StoryPhoto part={p} brand={product.brand} onError={onPhotoError} />
          <div className="tubu-story-part-text">
            <h3 className="tubu-story-part-title">{p.heading}</h3>
            <p className="tubu-story-part-body">{p.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );

  if (!fullscreen) {
    return (
      <section ref={rootRef} data-testid="product-story" aria-label={title} className="tubu-story">
        <SectionTitle block style={{ marginBottom: 'var(--space-stack-sm)' }}>
          {title}
        </SectionTitle>
        {body}
      </section>
    );
  }

  return (
    <section ref={rootRef} data-testid="product-story" role="dialog" aria-modal="true" aria-label={title} data-fullscreen="true" className="tubu-story tubu-story-full">
      <header className="tubu-story-header">
        {position ? (
          <div className="tubu-story-headline">
            <h2 className="tubu-story-heading">{title}</h2>
            <span data-testid="story-position" className="tubu-story-position">{position}</span>
          </div>
        ) : (
          <h2 className="tubu-story-heading">{title}</h2>
        )}
        <button ref={closeRef} type="button" data-testid="story-close" aria-label={fillCopy('story.close')} className="tubu-story-close" onClick={() => onClose?.()}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      <div data-testid="story-scroll" tabIndex={0} className="tubu-story-scroll">
        <p className="tubu-story-product-name">{product.name}</p>
        {body}
      </div>
      {reel ? (
        <div className="tubu-story-bar tubu-story-bar-reel" data-reel="true">
          {onNext && (
            <button type="button" data-testid="story-next" aria-label={fillCopy('reel.nextAria')} className="tubu-story-btn tubu-story-btn-secondary tubu-story-btn-next" onClick={onNext}>
              {fillCopy('reel.next')}
              <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
          {paused ? <ConsultButton fullWidth productId={product.id} /> : (
          <button type="button" data-testid="story-add-to-cart" disabled={buyDisabled} aria-busy={addPress.busy || undefined} aria-disabled={addPress.busy || undefined} className="tubu-story-btn tubu-story-btn-primary" onClick={addPress.press}>
            {buyDisabled ? fillCopy('story.soldOut') : addPrice ? fillCopy('reel.addPrice', { price: addPrice }) : fillCopy('story.addToCart')}
          </button>
          )}
        </div>
      ) : (
        <div className="tubu-story-bar">
          {paused ? <ConsultButton fullWidth productId={product.id} /> : (
          <>
          <button type="button" data-testid="story-add-to-cart" disabled={buyDisabled} aria-busy={addPress.busy || undefined} aria-disabled={addPress.busy || undefined} className="tubu-story-btn tubu-story-btn-secondary" onClick={addPress.press}>
            {fillCopy('story.addToCart')}
          </button>
          <button type="button" data-testid="story-buy-now" disabled={buyDisabled} aria-busy={buyPress.busy || undefined} aria-disabled={buyPress.busy || undefined} className="tubu-story-btn tubu-story-btn-primary" onClick={buyPress.press}>
            {fillCopy(buyDisabled ? 'story.soldOut' : 'story.buyNow')}
          </button>
          </>
          )}
        </div>
      )}
    </section>
  );
}
