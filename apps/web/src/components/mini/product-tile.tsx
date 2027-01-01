'use client';

// Nguồn: apps/miniapp/src/components/ui/product-tile.tsx
import { useId, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { Zap } from 'lucide-react';
import type { CardBadge, CardVariant, ProductCardView } from '@tubutree/app-core/commerce/product-card-view';
import { vnd } from '@tubutree/app-core/commerce/money';
import { fillTileCopy } from '@tubutree/app-core/commerce/tile-copy';
import { META_SHORT_MAX_CHARS, tileBodyHeight, TILE_METRICS } from '@tubutree/app-core/commerce/tile-metrics';
import { GRID_IMAGE_SIZES, TILE_IMAGE_SIZES } from '@/lib/image-sizes';
import { Badge, type BadgeTone } from './badge';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { Button } from './button';
import { PriceTag } from './price-tag';
import { ProductImage } from './product-image';
import { CardPeek } from './product-card-peek';
import { STRETCHED_LINK_CLASS } from './stretched-link';
import { Text } from './text';

/** Chiều cao tối thiểu ô tên (2 dòng body-sm) — khung chờ dựng từ cùng số đo trong app-core. */
export const TILE_NAME_MIN_HEIGHT = TILE_METRICS.name;

/** Liên kết tên thẻ: phủ cả thẻ (xem stretched-link.ts), trải hết bề ngang. Không đặt `color` (khác STRETCHED_LINK_RESET) để hover máy tính đổi màu tên bằng class. */
const LINK_RESET: CSSProperties = { padding: 0, border: 'none', background: 'none', font: 'inherit', textAlign: 'left', cursor: 'pointer', display: 'block', width: '100%', margin: 0 };

export interface ProductTileProps {
  view: ProductCardView;
  variant: CardVariant;
  /** Đường dẫn trang chi tiết (`productHref`). */
  href: string;
  /** Nút phụ cuối thẻ (Mua lại, Thêm), nhãn `addLabel`. */
  onAdd?: () => void;
  addLabel?: string;
  /** Id sản phẩm cho nút "Chọn nơi mua"; mặc định `view.id`. Nơi dựng thẻ mà `view.id` không phải id sản phẩm thì truyền chuỗi rỗng. */
  productId?: string;
  /** Một dòng ghi chú dưới giá (phân loại, "Đã mua 3 lần"). Chuỗi rỗng giữ chỗ dòng đó để thẻ có ghi chú và thẻ không có vẫn thẳng giá trong cùng kệ. */
  note?: string;
  /** Câu đọc thay dòng `note` cho trình đọc màn hình (ghi chú nhìn thấy có ký hiệu như "/" đọc thành "gạch chéo"). Có thì dòng `note` bị ẩn khỏi cây trợ năng và câu này nằm cuối mô tả của thẻ; rỗng thì không đọc gì thêm. */
  noteSpoken?: string;
  /** Ảnh LCP (thẻ đầu màn hình): tải ngay, ưu tiên cao. */
  priority?: boolean;
  /** `sizes` của ảnh; thiếu thì theo bề rộng ô của biến thể (kệ 128/148px, thẻ dòng 64px, thẻ lưới theo lưới mặc định). */
  imageSizes?: string;
  /** Nút tim do nơi gọi dựng (cần đăng nhập + API riêng). */
  wishlist?: ReactNode;
  /** Nút nổi trên ảnh (giỏ nhanh): góc phải dưới vùng ảnh, trên lớp phủ của liên kết tên; caller chỉ đưa nút. */
  imageOverlay?: ReactNode;
  /** Ảnh thứ hai chỉ tải khi chuột rê vào thẻ (máy có chuột); thiếu thì thẻ như cũ. */
  peekSrc?: string;
  /** Phần cuối thẻ (thanh % đã bán, nút nhắc). Nơi gọi truyền `footerHeight` để thân thẻ giữ chiều cao cố định. */
  footer?: ReactNode;
  footerHeight?: number;
  /** Làm mờ riêng vùng ảnh (món hết suất của Giờ vàng): chữ không mờ để giữ tương phản, mờ cả thẻ thì giá và chữ phụ tụt dưới 4,5:1. */
  dimMedia?: boolean;
  /** Nút tuỳ ý cuối hàng của thẻ `line` (Mua ngay, Nhắc tôi), thay chỗ nút `onAdd`; thẻ dọc không có chỗ nên bỏ qua. Nơi gọi tự đặt tên truy cập. */
  action?: ReactNode;
  /** Chưa biết giá (đang tải): không in giá, vẫn giữ chỗ. */
  hidePrice?: boolean;
  /** Hạng hụt vì kệ trên đã chiếm món (Bán chạy nhất đã chống trùng): ruy-băng ghi "Bán chạy" thay "#n" và dùng màu hạng thường, để khách không tưởng kệ lỗi. */
  rankPlain?: boolean;
  onOpen?: () => void;
  /** Giá đi ngay sau tên (lưới khu Hoa, Thực phẩm): tên một dòng không để trống dòng hai, phần dư dồn xuống đáy thẻ. */
  snugPrice?: boolean;
}

const BADGE_TONE: Record<CardBadge['kind'], BadgeTone> = {
  flash: 'flash',
  discount: 'promo',
  combo: 'brand',
  preorder: 'info',
  featured: 'verified',
  loved: 'verified',
  new: 'brand',
  eco: 'success',
  freeship: 'success',
};

/** Bề rộng hiển thị lớn nhất của ảnh theo biến thể (CSS px) để chọn các bản srcset; ô lưới 2 cột ở 767px rộng ~361px. */
const IMAGE_WIDTH: Record<CardVariant, number> = { grid: 360, 'rail-md': 148, 'rail-sm': 128, flash: 128, rank: 360, line: 64 };
/** `sizes` mặc định khi không có lưới nào truyền: kệ có bề rộng ô cố định (token `--tile-w-*`), thẻ lưới theo lưới mặc định. */
const IMAGE_SIZES: Record<CardVariant, string> = { grid: GRID_IMAGE_SIZES, 'rail-md': TILE_IMAGE_SIZES.rail, 'rail-sm': TILE_IMAGE_SIZES.flash, flash: TILE_IMAGE_SIZES.flash, rank: TILE_IMAGE_SIZES.flash, line: TILE_IMAGE_SIZES.line };

const STACKED: ReadonlySet<CardVariant> = new Set(['rail-sm', 'rail-md', 'flash', 'rank']);
const CAPTION_NAME: ReadonlySet<CardVariant> = new Set(['rail-sm', 'flash']);
const FIXED_LINE = (px: number): CSSProperties => ({ lineHeight: `${px}px` });

function rankBackground(rank: number, plain: boolean): { background: string; color: string } {
  if (!plain && rank >= 1 && rank <= 3) return { background: `var(--color-rank-${rank}-bg)`, color: 'var(--color-rank-fg)' };
  return { background: 'var(--color-rank-n-bg)', color: 'var(--color-rank-n-fg)' };
}

/** Ảnh 64px của thẻ dòng không chứa được nhãn có lề: chú thích thành dải chữ ngang đáy ảnh. */
const LINE_CAPTION_BADGE: CSSProperties = { display: 'block', textAlign: 'center', borderRadius: 0, padding: '1px 0' };

/** Chỗ chú thích "minh hoạ" trên ảnh: góc trái dưới; thẻ hạng có nhãn giảm ở đúng góc đó thì sang góc phải; thẻ dòng là dải đáy ảnh. */
function captionPlace(variant: CardVariant, hasImageBadge: boolean): CSSProperties {
  if (variant === 'line') return { left: 0, right: 0, bottom: 0 };
  if (variant === 'rank' && hasImageBadge) return { right: 'var(--space-inline-sm)', bottom: 'var(--space-stack-sm)' };
  return { left: 'var(--space-inline-sm)', bottom: 'var(--space-stack-sm)' };
}

/**
 * Thẻ sản phẩm duy nhất của web (6 biến thể), cùng số đo với Mini App. Chỉ vẽ `ProductCardView` của app-core: giá, nhãn, meta, chữ đọc
 * đã quyết ở đó. Thân thẻ cao cố định theo `tileBodyHeight` (tên 2 dòng, giá neo đáy, meta một dòng giữ chỗ cả khi trống) nên thẻ cùng
 * hàng luôn thẳng giá.
 *
 * Một cây DOM cho cả hai khổ (HTML dựng sẵn ISR đúng ở cả hai): điện thoại là thẻ phẳng đổ bóng elevation-1, từ md thêm viền, bóng thẻ và
 * nâng nhẹ khi rê chuột.
 *
 * Cấu trúc a11y: vỏ thẻ KHÔNG tương tác. Liên kết duy nhất là tên (`.tubu-tile-link`, ::after phủ cả thẻ); tim, nút nổi và nút phụ
 * là anh em của nó. Chữ nhìn thấy của nhãn/giá/meta là `aria-hidden` và được đọc MỘT lần qua `aria-describedby` của liên kết.
 */
export function ProductTile({
  view,
  variant,
  href,
  onAdd,
  addLabel = 'Thêm',
  productId = view.id,
  note,
  noteSpoken,
  priority = false,
  imageSizes,
  wishlist,
  imageOverlay,
  peekSrc,
  footer,
  footerHeight,
  dimMedia,
  action,
  hidePrice,
  rankPlain = false,
  onOpen,
  snugPrice = false,
}: ProductTileProps) {
  const descId = useId();
  const isLine = variant === 'line';
  const out = view.stock === 'out';
  // Tên đã chứa thương hiệu thì không vẽ dòng trống dưới ảnh, nhưng thân thẻ vẫn chừa chiều cao đó (`brandRoom`) để bằng khung chờ, lưới không nhảy.
  const brandVariant = variant === 'grid' || variant === 'rail-md';
  const hasBrand = !!view.brandLine && brandVariant;
  const brandRoom = (view.brandSlot ?? view.brandLine !== null) && brandVariant;
  const caption = CAPTION_NAME.has(variant);
  const hasMetaRow = variant === 'grid' || variant === 'rail-md' || variant === 'rank';
  const rankSpoken = view.rank !== null && variant === 'rank' ? (rankPlain ? fillTileCopy('rank.plain') : fillTileCopy('rank.spoken', { n: view.rank })) : null;
  // Nhãn đầu tên đã nằm trong tên truy cập của liên kết (aria-label), không đọc lại ở mô tả; chỉ nhãn trên ảnh (giảm %, Giờ vàng) cần ở đây.
  const imageBadgeSpoken = view.imageBadge?.spoken ?? null;
  const description = [rankSpoken, view.spoken.stock, imageBadgeSpoken, view.spoken.meta ?? null, hidePrice ? null : view.spoken.price, noteSpoken ?? null]
    .filter((x): x is string => Boolean(x))
    .join(', ');
  const label = view.label;
  // Thẻ dọc có nhãn: nhãn đứng một hàng riêng trên tên (cao TILE_METRICS.label) để tên giữ đủ hai dòng; thẻ `line` cao cố định 80px nên nhãn ở lại trong dòng tên.
  const labelRow = !!label && !isLine;
  const hasNote = note !== undefined;
  const nameLine = caption ? 20 : 22;
  const bodyMin = tileBodyHeight(variant, { brand: brandRoom, note: hasNote, footer: footerHeight, label: labelRow }) - (snugPrice ? nameLine : 0);

  const imageBadge = view.imageBadge;

  const price = hidePrice ? null : (
    <PriceTag
      value={view.price}
      compareAt={view.compareAt}
      size={isLine ? 'sm' : 'tile'}
      tone={view.isDeal ? 'deal' : 'default'}
      layout={STACKED.has(variant) ? 'stack' : 'inline'}
    />
  );

  // Thẻ xếp chồng có dòng giá gạch còn chỗ bên phải; thẻ lưới để giá và giá gạch chung dòng nên dung tích sang dòng "Đã bán".
  const sizeBeside = view.size && STACKED.has(variant) ? view.size : null;
  const sizeInMeta = view.size && variant === 'grid' ? view.size : null;
  const sizeNode = (size: string) => (
    <TileSize
      size={size}
      name={view.name}
      textVariant={caption ? 'caption' : 'body-sm'}
      lineHeight={nameLine}
      cut={variant === 'flash' ? TILE_METRICS.nameFlash : caption ? TILE_METRICS.nameCaption : TILE_METRICS.name}
    />
  );

  const showRank = !isLine && variant === 'rank' && view.rank !== null;
  const imageCaption = view.imageCaption ?? null;
  const hasOverlay = showRank || (imageBadge && !isLine) || imageCaption || out;

  return (
    <div
      data-ds="product-tile"
      data-ds-variant={variant}
      className="tubu-press-card group [box-shadow:var(--elevation-1)] md:border md:border-stone-200 md:shadow-card md:[transition-property:transform,box-shadow,border-color] md:duration-300 md:hover:-translate-y-1 md:hover:border-forest-600/40 md:hover:shadow-raised"
      style={{
        position: 'relative',
        isolation: 'isolate',
        display: 'flex',
        flexDirection: isLine ? 'row' : 'column',
        alignItems: isLine ? 'center' : undefined,
        gap: isLine ? 12 : 0,
        height: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
        padding: isLine ? TILE_METRICS.inset : 0,
        minHeight: isLine ? tileBodyHeight('line') : undefined,
        background: 'var(--color-bg-surface)',
        color: 'var(--color-text-primary)',
        borderRadius: 'var(--radius-card)',
        overflow: 'hidden',
      }}
    >
      <div
        data-ds-part="media"
        className="tubu-tile-media"
        style={{
          position: 'relative',
          background: 'var(--color-bg-media)',
          flex: '0 0 auto',
          overflow: 'hidden',
          ...(isLine ? { width: 64, height: 64, borderRadius: 'var(--radius-media)' } : { aspectRatio: '1 / 1' }),
          ...(dimMedia ? { opacity: 0.55 } : null),
        }}
      >
        <ProductImage
          src={view.thumbnail}
          brand={view.brandLine ?? ''}
          // Trang trí: liên kết phủ lên ảnh đã gọi tên sản phẩm; alt có chữ thì trình đọc màn hình đọc tên hai lần và dừng hai lần mỗi thẻ.
          alt=""
          width={IMAGE_WIDTH[variant]}
          sizes={imageSizes ?? IMAGE_SIZES[variant]}
          size={isLine ? undefined : 400}
          priority={priority}
        />
        {peekSrc && !isLine && <CardPeek src={peekSrc} />}
        {/* Lớp chữ trên ảnh chỉ dựng khi có gì để vẽ: thẻ thường không mang thêm một nút rỗng (Trang chủ điện thoại giữ dưới 1.200 nút DOM). */}
        {hasOverlay && (
          <div aria-hidden>
            {showRank && view.rank !== null && (
              <span
                data-ds-part="rank"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 8,
                  maxWidth: 'calc(100% - 16px)',
                  minWidth: 24,
                  height: 28,
                  padding: '0 6px',
                  boxSizing: 'border-box',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  borderRadius: '0 0 var(--radius-tag) var(--radius-tag)',
                  fontSize: 'var(--type-label-size)',
                  fontWeight: 700,
                  fontVariantNumeric: 'tabular-nums',
                  ...rankBackground(view.rank, rankPlain),
                }}
              >
                {rankPlain ? fillTileCopy('rank.plain') : `#${view.rank}`}
              </span>
            )}
            {imageBadge && !isLine && (
              <div data-ds-part="image-badge" style={{ position: 'absolute', left: 8, ...(variant === 'rank' ? { bottom: 8 } : { top: 8 }) }}>
                <Badge tone={BADGE_TONE[imageBadge.kind]} size="sm" icon={imageBadge.kind === 'flash' ? Zap : undefined}>
                  {imageBadge.short ? (
                    <>
                      <span className="tubu-badge-long">{imageBadge.text}</span>
                      <span className="tubu-badge-short">{imageBadge.short}</span>
                    </>
                  ) : (
                    imageBadge.text
                  )}
                </Badge>
              </div>
            )}
            {imageCaption && (
              <div data-ds-part="image-caption" style={{ position: 'absolute', ...captionPlace(variant, Boolean(imageBadge)) }}>
                <Badge tone="neutral" size="sm" style={isLine ? LINE_CAPTION_BADGE : undefined}>
                  {imageCaption}
                </Badge>
              </div>
            )}
            {out && (
              <div style={{ position: 'absolute', inset: 0, background: 'var(--color-bg-scrim-light)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Text
                  variant="caption"
                  as="span"
                  style={{
                    background: 'var(--color-bg-surface)',
                    padding: isLine ? '2px 6px' : '4px 12px',
                    borderRadius: 'var(--radius-pill)',
                    boxShadow: 'var(--elevation-1)',
                    fontWeight: 700,
                    ...(isLine ? { fontSize: 'var(--type-label-size)', lineHeight: 'normal' } : null),
                  }}
                >
                  {view.stockText}
                </Text>
              </div>
            )}
          </div>
        )}
      </div>

      <div
        data-ds-part="body"
        style={{
          flex: isLine ? 1 : '1 1 auto',
          minWidth: 0,
          minHeight: isLine ? undefined : bodyMin,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          padding: isLine ? 0 : 'var(--tile-inset)',
        }}
      >
        {hasBrand && (
          <Text
            data-ds-part="brand"
            variant="label"
            tone="tertiary"
            as="div"
            aria-hidden
            style={{ height: TILE_METRICS.brand, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...FIXED_LINE(TILE_METRICS.brand) }}
          >
            {view.brandLine}
          </Text>
        )}
        {/* Tên truy cập = chữ nhìn thấy của liên kết (nhãn đầu tên + tên; WCAG 2.5.3 cần tên bắt đầu bằng chữ hiện), không kèm giá, meta: những thứ đó nằm ở mô tả. */}
        <Link
          href={href}
          // PDP là trang ISR: prefetch mặc định kéo trọn RSC (~58 KB) cho mỗi thẻ trong khung nhìn; chỉ tải khi bấm như trước.
          prefetch={false}
          className={`${STRETCHED_LINK_CLASS} md:transition-colors md:group-hover:text-forest-700`}
          aria-label={label ? `${label.text} ${view.name}` : view.name}
          aria-describedby={descId}
          onClick={onOpen}
          style={LINK_RESET}
        >
          {label && labelRow && (
            <span data-ds-part="label" style={{ display: 'block', height: TILE_METRICS.label, whiteSpace: 'nowrap', overflow: 'hidden', ...FIXED_LINE(TILE_METRICS.label) }}>
              <Badge tone={BADGE_TONE[label.kind]} size="sm" style={{ display: 'inline-block', verticalAlign: 'top', margin: '1px 0 0 0', lineHeight: '1rem' }}>
                {label.text}
              </Badge>
              {/* Hàng nhãn riêng (khối): dấu cách thường ở CUỐI khối bị trình duyệt bỏ nên axe không đọc thấy "Tubu chọn Tên" (WCAG 2.5.3, label-content-name-mismatch); dùng dấu cách không ngắt dòng để còn lại. */}
              {'\u00A0'}
            </span>
          )}
          {/* Dấu cách là nút văn bản CON TRỰC TIẾP của liên kết, giữa hàng nhãn và tên: axe (visibleVirtual) cắt khoảng trắng ở đầu và cuối từng phần tử con trước khi ghép nên
              "Tubu chọn" + "Nước…" ra "Tubu chọnNước…", lệch tên truy cập "Tubu chọn Nước…" (label-content-name-mismatch). Giữa hai khối nên trình duyệt gộp bỏ, bố cục không đổi. */}
          {label && labelRow && ' '}
          <Text
            variant={caption ? 'caption' : 'body-sm'}
            as="span"
            style={{
              display: '-webkit-box',
              WebkitLineClamp: variant === 'flash' ? 3 : 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              minHeight: isLine || snugPrice ? undefined : variant === 'flash' ? TILE_METRICS.nameFlash : caption ? TILE_METRICS.nameCaption : TILE_METRICS.name,
              color: 'inherit',
              ...FIXED_LINE(nameLine),
              ...(isLine ? { fontWeight: 600 } : null),
            }}
          >
            {label && !labelRow && (
              <>
                <Badge tone={BADGE_TONE[label.kind]} size="sm" style={{ display: 'inline-block', verticalAlign: 'top', margin: '1px 0 0 0', lineHeight: '16px' }}>
                  {label.text}
                </Badge>
                {/* Dấu cách thật (≈4px, bằng lề phải 4px của Mini): chữ nhìn thấy "Tubu chọn Tên" phải khớp tên truy cập (WCAG 2.5.3); khoảng trắng ẩn thì axe không tính. */}
                {' '}
              </>
            )}
            {view.name}
          </Text>
        </Link>
        <span id={descId} aria-hidden className="sr-only">
          {description}
        </span>
        {/* Anh em của liên kết tên (không phải con) để không lồng phần tử tương tác. Đứng NGAY SAU liên kết trong DOM để Tab/đọc đi tên rồi tới tim; vị trí thật do absolute theo vỏ thẻ. */}
        {wishlist && !isLine && <div style={{ position: 'absolute', top: 0, right: 0, zIndex: 1 }}>{wishlist}</div>}
        {imageOverlay && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              ...(isLine ? { width: 64, height: 64 } : { right: 0, aspectRatio: '1 / 1' }),
              pointerEvents: 'none',
              zIndex: 1,
            }}
          >
            <div style={{ position: 'absolute', right: 2, bottom: 2, pointerEvents: 'auto' }}>{imageOverlay}</div>
          </div>
        )}
        {/* Thẻ `line`: nút đứng cùng hàng giá, dưới tên, để tên chiếm hết bề ngang cạnh ảnh. */}
        <div data-ds-part={isLine ? 'foot' : undefined} style={{ marginTop: snugPrice ? undefined : 'auto', paddingTop: TILE_METRICS.gap, minWidth: 0, ...(isLine ? LINE_FOOT : null) }}>
          <div style={isLine ? LINE_FOOT_TEXT : { display: 'contents' }}>
          {/* Thẻ xếp chồng luôn giữ chỗ dòng giá gạch ngay dưới giá: thẻ giá thường đứng cạnh thẻ đang giảm vẫn có số giá cùng độ cao. */}
          <div data-ds-part="price" data-sized={sizeBeside ? '' : undefined} aria-hidden style={{ display: 'flex', minHeight: hidePrice || STACKED.has(variant) ? TILE_METRICS.price + (STACKED.has(variant) ? TILE_METRICS.compare : 0) : undefined }}>
            {price}
            {sizeBeside && (
              <span className="tubu-tile-size-row" data-compare={!hidePrice && view.compareAt && view.compareAt > view.price ? vnd(view.compareAt) : undefined}>
                {sizeNode(sizeBeside)}
              </span>
            )}
          </div>
          {hasNote && (
            <Text data-ds-part="note" aria-hidden={noteSpoken !== undefined || undefined} variant="label" tone="tertiary" as="div" style={{ height: TILE_METRICS.note, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...FIXED_LINE(TILE_METRICS.note) }}>
              {note}
            </Text>
          )}
          {hasMetaRow && (
            <Text
              data-ds-part="meta"
              className="tubu-tile-meta"
              variant="label"
              tone="tertiary"
              as="div"
              numeric
              aria-hidden
              data-sized={sizeInMeta ? '' : undefined}
              style={{ height: TILE_METRICS.meta, marginTop: TILE_METRICS.metaGap, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...FIXED_LINE(TILE_METRICS.meta) }}
            >
              {view.metaCompact && view.metaCompact !== view.meta ? (
                <span className="tubu-meta-text" data-compact={view.metaCompact} data-long={(view.meta?.length ?? 0) > META_SHORT_MAX_CHARS ? '' : undefined}>
                  <span className="tubu-meta-full">{view.meta}</span>
                </span>
              ) : (
                view.meta
              )}
              {sizeInMeta && sizeNode(sizeInMeta)}
            </Text>
          )}
          </div>
          {isLine && action ? <LineAction>{action}</LineAction> : onAdd && isLine && <AddButton label={addLabel} onAdd={onAdd} productId={productId} />}
        </div>
        {footer}
        {onAdd && !isLine && <AddButton block label={addLabel} onAdd={onAdd} productId={productId} />}
      </div>
    </div>
  );
}

/**
 * Dung tích chỉ hiện khi tên bị cắt, CSS thuần: bản sao vô hình của tên (cùng bề rộng, cùng kiểu chữ, không kẹp dòng) đặt cao hơn ô đúng
 * `cut` px; phần bản sao cao quá `cut` mới là chỗ cho chữ, tên vừa chỗ thì phần đó cao 0. Chữ đi qua `content` nên không thêm chữ vào trang.
 * Web đặt nhãn đầu tên ở hàng riêng nên bản sao chỉ có tên.
 */
function TileSize({ size, name, textVariant, lineHeight, cut }: { size: string; name: string; textVariant: 'caption' | 'body-sm'; lineHeight: number; cut: number }) {
  return (
    <span className="tubu-tile-size" data-size={size}>
      <Text
        variant={textVariant}
        as="span"
        className="tubu-tile-size-name"
        data-size={size}
        data-name={name}
        style={{ '--tile-size-cut': `${cut}px`, ...FIXED_LINE(lineHeight) } as CSSProperties}
      >
        {null}
      </Text>
    </span>
  );
}

const LINE_FOOT = { display: 'flex', alignItems: 'center', gap: 'var(--space-inline-sm)' } as const;
const LINE_FOOT_TEXT = { flex: '1 1 auto', minWidth: 0 } as const;

/** Chỗ của `action` ở thẻ `line`: anh em của liên kết tên, nổi trên lớp phủ của nó; chặn click lan lên hàng cha như AddButton. */
function LineAction({ children }: { children: ReactNode }) {
  return (
    <div onClick={(e) => e.stopPropagation()} style={{ position: 'relative', zIndex: 1, flex: '0 0 auto' }}>
      {children}
    </div>
  );
}

/**
 * Nút phụ của thẻ — anh em của liên kết tên (không lồng trong phần tử bấm được); `position:relative` + `zIndex:1` để nổi trên lớp phủ
 * `.tubu-tile-link::after`. `block`: `.zaui-btn` có min-width 120px nên không vừa thẻ 148px → full width và bỏ min-width.
 */
function AddButton({ block = false, label, onAdd, productId }: { block?: boolean; label: string; onAdd: () => void; productId: string }) {
  const paused = useOrderingPaused();
  if (paused) {
    return (
      <div className={block ? 'mt-2' : 'flex-none'} style={{ position: 'relative', zIndex: 1 }}>
        {block ? <ConsultButton fullWidth className="!min-w-0" productId={productId} /> : <ConsultButton variant="icon" productId={productId} />}
      </div>
    );
  }
  return (
    <div onClick={(e) => e.stopPropagation()} style={{ position: 'relative', zIndex: 1, marginTop: block ? 8 : undefined, flex: block ? undefined : '0 0 auto' }}>
      <Button size="md" variant="secondary" fullWidth={block} style={block ? { minWidth: 0 } : undefined} onPress={() => onAdd()}>
        {label}
      </Button>
    </div>
  );
}
