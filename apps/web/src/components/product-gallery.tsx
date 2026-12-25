'use client';

import { useEffect, useRef, useState } from 'react';
import { preload } from 'react-dom';
import { ChevronLeft, ChevronRight, Play } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { playableClips } from '@tubutree/app-core/api/clips';
import { PDP_VIDEOS_MAX, pdpFirstVideoIndex, pdpMedia, pdpMediaIndexOfImage } from '@tubutree/app-core/commerce/pdp-media';
import { clipsQuery } from '@tubutree/app-core/queries/clips';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { LeafGlyph } from '@/components/mini/product-image';
import PdpVideoSlide from '@/components/pdp-video-slide';
import PdpYoutubeSlide from '@/components/pdp-youtube-slide';
import { usePdpSelection } from '@/components/pdp-selection';
import { coreHttp } from '@/lib/core-http';
import { cappedSrcSet, useSizedImage } from '@/lib/image-src';
import { FROM_MD_MEDIA as WIDE_MEDIA, PDP_MAIN_IMAGE_SIZES, PHONE_MEDIA } from '@/lib/image-sizes';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

/** Bề rộng ảnh chính lớn nhất (CSS px): máy tính bảng dọc, 767px tràn mép. */
const MAIN_IMAGE_WIDTH = 600;

/** Điện thoại: ảnh tràn mép (100vw); md: nửa khung trang (lề 24, khe 32); lg: cột trái 440px (pdp-layout). */
const MAIN_IMAGE_SIZES = PDP_MAIN_IMAGE_SIZES;

// Điện thoại: ảnh tràn mép, vuông, không viền như Gallery của Mini App; từ md là khung bo góc.
const FRAME =
  'relative aspect-square overflow-hidden rounded-sheet border border-[color:var(--color-border-subtle)] bg-[var(--color-action-secondary-bg)] shadow-card max-md:rounded-none max-md:border-0 max-md:bg-[var(--color-bg-subtle)] max-md:shadow-none';
const ARROW =
  'absolute top-1/2 z-10 flex h-11 w-11 min-h-11 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--color-bg-overlay-light)] text-[color:var(--color-text-primary)] shadow-card transition hover:bg-[var(--color-bg-surface)] disabled:hidden max-md:hidden';

/** Điện thoại (dưới md) ảnh tràn mép 100vw: chỉ tải tới bản 640 (xem `cappedSrcSet`). */
const PHONE_MAX_WIDTH = 640;

/**
 * Ảnh chính của một slide: bản đổi cỡ theo bề rộng, lỗi thì thử ảnh gốc một lần rồi báo hỏng để rơi về hình lá.
 * Ảnh đầu (`eager`) là LCP của trang: phát preload ngay trong HTML máy chủ (React đưa lên `<head>`) cho đúng khổ, vì trong `<picture>` React không tự preload thẻ ảnh.
 */
function SlideImage({ src, alt, eager, onBroken }: { src: string; alt: string; eager: boolean; onBroken: () => void }) {
  const { img, fallBack } = useSizedImage(src, MAIN_IMAGE_WIDTH, MAIN_IMAGE_SIZES);
  // Đã lùi về ảnh gốc (img không còn srcSet) thì bỏ luôn nguồn điện thoại, nếu không điện thoại vẫn đọc bản đổi cỡ đã lỗi.
  const phoneSet = img?.srcSet ? cappedSrcSet(src, PHONE_MAX_WIDTH) : null;
  if (eager && img?.srcSet) {
    if (phoneSet) preload(img.src, { as: 'image', imageSrcSet: phoneSet, imageSizes: '100vw', fetchPriority: 'high', media: PHONE_MEDIA });
    preload(img.src, { as: 'image', imageSrcSet: img.srcSet, imageSizes: img.sizes, fetchPriority: 'high', media: phoneSet ? WIDE_MEDIA : undefined });
  }
  const ref = useRef<HTMLImageElement>(null);
  // Ảnh trong HTML dựng sẵn có thể đã lỗi trước khi React hydrate; sự kiện lỗi đó không phát lại nên `onError` không chạy (cùng cách với `ProductImage`).
  useEffect(() => {
    const el = ref.current;
    if (el && el.complete && el.naturalWidth === 0 && !fallBack()) onBroken();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ xét ảnh lúc mới gắn; lỗi về sau đã có `onError`
  }, [src]);
  if (!img) return null;
  return (
    <picture className="contents">
      {phoneSet && <source media={PHONE_MEDIA} srcSet={phoneSet} sizes="100vw" />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={ref}
        src={img.src}
        srcSet={img.srcSet}
        sizes={img.sizes}
        alt={alt}
        className="h-full w-full object-contain"
        width={800}
        height={800}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : undefined}
        // Ảnh đầu là LCP: để trình duyệt tự quyết lúc giải mã thay vì `async` (có thể vẽ trễ một khung sau chữ); các ảnh tải lười giữ `async`.
        decoding={eager ? undefined : 'async'}
        onError={() => fallBack() || onBroken()}
      />
    </picture>
  );
}

function ThumbImage({ src, onBroken }: { src: string; onBroken: () => void }) {
  const { img, fallBack } = useSizedImage(src, 56);
  if (!img) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={img.src} alt="" className="h-full w-full object-cover" width={56} height={56} loading="lazy" decoding="async" onError={() => fallBack() || onBroken()} />
  );
}

/**
 * Thư viện ảnh và video sản phẩm: vuốt ngang trên điện thoại (cuộn bám mép), mũi tên và dải ảnh nhỏ cho chuột/bàn phím.
 * Ảnh dùng object-contain để nhãn thành phần không bị cắt. Chưa dùng next/image vì ảnh đến từ host tuỳ ý
 * (Pancake/Cloudinary/…) — bật optimizer cho mọi host là biến nó thành proxy ảnh mở; cần chốt danh sách host trước.
 * Video là ô cuối dải, cùng khung vuông (xem `PdpVideoSlide`). `variationImages` (id biến thể → ảnh đầu của nó): khách chọn biến thể thì
 * dải nhảy tới ảnh đó; lúc mở trang (biến thể mặc định) không nhảy, để ảnh đầu vẫn là ảnh LCP.
 */
export default function ProductGallery({
  images,
  videos,
  name,
  variationImages,
  pdpSlug,
  chodeliFood = false,
  illustrative = false,
}: {
  images: string[];
  videos?: string[];
  name: string;
  variationImages?: Record<string, string>;
  /** Lần bấm phát video được đếm vào phễu mua (`pdp_action`). */
  pdpSlug?: string;
  /** Món Thực phẩm Chợ Deli: đúng hai ảnh, ảnh 2 là ảnh thực tế có nhãn (xem `chodeliFoodImages`). */
  chodeliFood?: boolean;
  /** Ảnh đầu là ảnh sản phẩm tương đương (`imageIllustrative`): ghi "Hình minh hoạ" trên ảnh đó. */
  illustrative?: boolean;
}) {
  const [active, setActive] = useState(0);
  const [broken, setBroken] = useState<ReadonlySet<number>>(new Set());
  const trackRef = useRef<HTMLDivElement>(null);
  // Video cẩm nang gắn với món này (nếu có) vào cuối dải; chưa tải xong hay lỗi thì dải như cũ.
  const clipsQ = useQuery({
    ...clipsQuery(coreHttp, { product: pdpSlug ?? '', limit: PDP_VIDEOS_MAX }),
    enabled: !!pdpSlug,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const media = pdpMedia(images, videos, {
    youtube: true,
    clips: playableClips(clipsQ.data?.items ?? []),
    chodeliFood,
    realPhotoBadge: fillCopy('pdp.realPhoto'),
    ...(illustrative ? { illustrativeBadge: fillCopy('image.illustrative') } : {}),
  });
  const count = media.length;
  const firstVideo = pdpFirstVideoIndex(media);
  const selection = usePdpSelection();
  const selectedId = selection?.selectedId;
  const selectedImage = selectedId ? variationImages?.[selectedId] : undefined;

  const go = (to: number) => {
    const next = Math.min(Math.max(to, 0), count - 1);
    setActive(next);
    const el = trackRef.current;
    if (el && typeof el.scrollTo === 'function') {
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollTo({ left: next * el.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
    }
  };
  const onScroll = () => {
    const el = trackRef.current;
    // iOS kéo nảy quá mép làm scrollLeft âm hoặc quá cuối: kẹp lại để bộ đếm không hiện 0/N hay N+1/N.
    if (el && el.clientWidth > 0) setActive(Math.max(0, Math.min(count - 1, Math.round(el.scrollLeft / el.clientWidth))));
  };
  const markBroken = (i: number) => setBroken((s) => new Set(s).add(i));

  // Chỉ khi KHÁCH chọn biến thể (chip, bảng chọn): biến thể mặc định lúc mở trang, hay đổi do tồn kho/Giờ vàng về muộn, không kéo dải đi.
  const jumpTo = pdpMediaIndexOfImage(media, selectedImage);
  useEffect(() => {
    if (jumpTo >= 0 && selection?.userPicked.current) go(jumpTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ chạy khi biến thể đang chọn đổi
  }, [selectedId]);

  if (count === 0) {
    return (
      <div className={`${FRAME} flex items-center justify-center text-[color:var(--color-text-brand)]`}>
        <LeafGlyph size={80} />
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <div className={FRAME} role="group" aria-roledescription="carousel" aria-label={`Ảnh sản phẩm ${name}`}>
        <div
          ref={trackRef}
          onScroll={onScroll}
          tabIndex={count > 1 ? 0 : undefined}
          aria-label={count > 1 ? 'Vuốt hoặc dùng phím mũi tên để xem thêm ảnh' : undefined}
          onKeyDown={(e) => {
            // Phím mũi tên khi tiêu điểm đang ở thanh điều khiển video là để tua/chỉnh âm, không lật ô.
            if (e.target !== e.currentTarget) return;
            if (e.key === 'ArrowRight') go(active + 1);
            else if (e.key === 'ArrowLeft') go(active - 1);
            else return;
            e.preventDefault();
          }}
          className="flex h-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {media.map((m, i) => (
            <div
              key={`${m.kind}:${m.src}`}
              role="group"
              aria-roledescription="slide"
              aria-label={m.kind === 'image' ? `Ảnh ${i + 1} trên ${count}` : `Video ${i + 1} trên ${count}`}
              className="flex h-full w-full flex-none snap-center items-center justify-center"
            >
              {m.kind === 'youtube' ? (
                <PdpYoutubeSlide id={m.id} poster={m.poster} name={name} active={i === active} pdpSlug={pdpSlug} />
              ) : m.kind === 'video' ? (
                <PdpVideoSlide src={m.src} poster={m.poster} name={name} active={i === active} pdpSlug={pdpSlug} />
              ) : broken.has(i) ? (
                <LeafGlyph size={80} />
              ) : (
                <SlideImage
                  src={m.src}
                  alt={count > 1 ? `${name} — ảnh ${i + 1}` : name}
                  eager={i === 0}
                  onBroken={() => markBroken(i)}
                />
              )}
            </div>
          ))}
        </div>
        {media[active]?.kind === 'image' && (media[active] as { badge?: string }).badge && (
          <span data-testid="pdp-photo-badge" className="pointer-events-none absolute bottom-2 left-2 rounded-pill bg-[var(--color-bg-surface)] px-2 py-0.5 text-label font-semibold text-[color:var(--color-text-secondary)] shadow-e1">
            {(media[active] as { badge?: string }).badge}
          </span>
        )}
        {firstVideo > 0 && active < firstVideo && (
          <button type="button" onClick={() => go(firstVideo)} className="tubu-pdp-video-jump" data-testid="pdp-video-jump">
            <Play aria-hidden="true" fill="currentColor" />
            {fillCopy('pdp.videoJump')}
          </button>
        )}
        {count > 1 && (
          <>
            <button type="button" onClick={() => go(active - 1)} disabled={active === 0} aria-label="Ảnh trước" className={`${ARROW} left-2`}>
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => go(active + 1)} disabled={active === count - 1} aria-label="Ảnh sau" className={`${ARROW} right-2`}>
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
            <p
              aria-live="polite"
              className="absolute bottom-2 right-2 rounded-full bg-[var(--color-bg-sheet-scrim)] px-2.5 py-0.5 text-xs font-medium text-[color:var(--color-text-inverse)] max-md:sr-only"
            >
              {active + 1}/{count}
            </p>
            {/* Điện thoại: chấm tròn như Mini App thay cho số trang. */}
            <div data-testid="gallery-dots" aria-hidden="true" className="absolute inset-x-0 bottom-2.5 flex justify-center gap-1.5 md:hidden">
              {media.map((m, i) => (
                <span
                  key={`${m.kind}:${m.src}`}
                  className={`h-1.5 rounded-full transition-all ${i === active ? 'w-4 bg-stone-0' : 'w-1.5 bg-stone-0/60'}`}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {count > 1 && (
        <ul className="mt-3 flex gap-2 overflow-x-auto pb-1 max-md:hidden" aria-label="Chọn ảnh">
          {media.map((m, i) => (
            <li key={`${m.kind}:${m.src}`} className="flex-none">
              <button
                type="button"
                onClick={() => go(i)}
                aria-label={m.kind === 'image' ? `Xem ảnh ${i + 1}` : fillWebCopy('pdp.videoThumb')}
                aria-pressed={i === active}
                className={`relative flex h-14 min-h-11 w-14 min-w-11 items-center justify-center overflow-hidden rounded-control border-2 bg-stone-0 ${
                  i === active ? 'border-[color:var(--color-border-selected)]' : 'border-[color:var(--color-border-subtle)]'
                }`}
              >
                {m.kind !== 'image' ? (
                  <>
                    {m.poster && !broken.has(i) ? <ThumbImage src={m.poster} onBroken={() => markBroken(i)} /> : <LeafGlyph size={24} />}
                    <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center bg-[var(--color-bg-lightbox-control)] text-[color:var(--color-text-inverse)]">
                      <Play className="h-5 w-5" fill="currentColor" />
                    </span>
                  </>
                ) : broken.has(i) ? (
                  <LeafGlyph size={24} />
                ) : (
                  <ThumbImage src={m.src} onBroken={() => markBroken(i)} />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
