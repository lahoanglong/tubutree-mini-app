'use client';

// Nguồn: apps/miniapp/src/components/ui/product-card.tsx
import { useContext, type ReactNode } from 'react';
import { pickCardFlash, productCardView, type CardVariant } from '@tubutree/app-core/commerce/product-card-view';
import { fillTileCopy } from '@tubutree/app-core/commerce/tile-copy';
import { WishlistHeart } from '@/components/catalog/wishlist-heart';
import type { FlashItem } from '@/lib/flash-price';
import { productHref } from '@/lib/product-href';
import type { ProductCard as ProductCardType } from '@/lib/api';
import { useCatalogLaunchDate } from '@/lib/use-catalog-launch-date';
import { useActiveFlashSales } from '@/lib/use-flash-sales';
import { useFlashNow } from '@/lib/flash-now';
import { useFlashExpiry } from '@/lib/use-flash-expiry';
import { useFreeShipThreshold } from '@/lib/use-free-ship-threshold';
import { useHydrated } from '@/lib/use-hydrated';
import { useOrderingPaused } from '@/components/ordering-pause';
import { MEMBER_PRICE_LABEL_TEXT, useMemberPrice } from '@/lib/member-prices';
import { trackCardClick } from '@/components/analytics/funnel';
import { ProductCardQuickAddContext, QuickAddButton } from './product-card-quick-add';
import { ProductTile } from './product-tile';

export { PRIORITY_CARDS } from './priority-cards';

export interface ProductCardProps {
  product: ProductCardType;
  variant: CardVariant;
  /** Suất Giờ vàng của nơi gọi (dải Giờ vàng đã có suất trong tay); thiếu thì chọn từ danh sách suất đang chạy, `null` là tắt Giờ vàng. */
  flash?: FlashItem | null;
  rank?: number;
  /** Hạng không ghi số (xem `ProductTile.rankPlain`). */
  rankPlain?: boolean;
  inCombo?: boolean;
  showBrand?: boolean;
  note?: string;
  /** Dòng ghi chú tính từ giá thẻ đang in (đã gồm Giờ vàng, giá thành viên), vd giá mỗi lít; thay `note`. */
  noteOfPrice?: (price: number) => string | undefined;
  /** Lưới của một khu (Hoa, Thực phẩm): đầu trang đã nói ai giao và giao ở đâu, nên thẻ không lặp thương hiệu, "Mới", "Chỉ giao TP.HCM". */
  zoneCard?: boolean;
  /** Thẻ nằm trên màn hình đầu: tải ảnh ngay thay vì chờ cuộn tới (`PRIORITY_CARDS` thẻ đầu). */
  priority?: boolean;
  /** `sizes` của ảnh thẻ (lưới truyền theo lớp cột của nó); thiếu thì thẻ tự chọn theo biến thể. */
  imageSizes?: string;
  /** Mặc định có tim ở thẻ đủ rộng (grid, rail-md, rank); gian hàng xem trước tắt vì khách chưa đăng nhập vào đó. */
  showWishlist?: boolean;
  /** Nút nổi trên ảnh (giỏ nhanh, chuông báo hàng về); nơi gọi tự quyết theo tồn kho, thẻ vẽ đúng thứ được đưa như Mini App. */
  imageOverlay?: ReactNode;
  /** Nút phụ cuối thẻ (Mua lại); thiếu thì thẻ không có nút. */
  onAdd?: () => void;
  addLabel?: string;
  /** Chưa biết giá thật (Đã xem gần đây đang tải): không in giá, vẫn giữ chỗ. */
  hidePrice?: boolean;
  onOpen?: () => void;
  /** Kệ/danh sách chứa thẻ (`product_card_click.shelf`, vd. `bestSellers`) và vị trí đếm từ 1 trong đó; thiếu một trong hai thì chạm thẻ không được đếm. */
  shelf?: string;
  position?: number;
}

const HEART_VARIANTS: ReadonlySet<CardVariant> = new Set(['grid', 'rail-md', 'rank']);
/** Biến thể đủ rộng để chứa nút ＋ ở góc dưới ảnh (thẻ Giờ vàng và thẻ dòng có nút riêng, kệ nhỏ quá chật). */
const QUICK_ADD_VARIANTS = HEART_VARIANTS;

/**
 * Thẻ sản phẩm nối dữ liệu thật vào `ProductTile`: chọn suất Giờ vàng, mốc ngày mở bán và ngưỡng miễn phí giao rồi để `productCardView`
 * quyết giá, nhãn, chữ. Dùng chung kho Giờ vàng và khoá cấu hình công khai nên không phát sinh request mới.
 *
 * HTML dựng sẵn (ISR) và lần hydrate đầu phải khớp nhau: trước `useHydrated()` không có nhãn theo giờ máy khách ("Mới", "Miễn phí giao
 * hàng"); kho Giờ vàng ở máy chủ rỗng nên giá cũng là giá thường. Sau đó nhãn chỉ hiện khi dữ kiện đã về, không hứa rồi rút. Thẻ tự vẽ lại
 * đúng mốc hết giờ của suất đang áp (`useFlashExpiry`).
 *
 * Nút ＋ thêm nhanh: chỉ khi nơi dựng trang cấp `ProductCardQuickAddContext` (Trang chủ), nơi gọi không tự đưa `imageOverlay` hay `onAdd`, thẻ thuộc biến thể đủ rộng và còn hàng.
 */
export function ProductCard({
  product,
  variant,
  flash: flashProp,
  rank,
  rankPlain,
  inCombo,
  showBrand,
  note,
  noteOfPrice,
  zoneCard = false,
  priority,
  imageSizes,
  showWishlist = true,
  imageOverlay,
  onAdd,
  addLabel,
  hidePrice,
  onOpen,
  shelf,
  position,
}: ProductCardProps) {
  const quickAdd = useContext(ProductCardQuickAddContext);
  const hydrated = useHydrated();
  const activeFlash = useActiveFlashSales();
  const launchDate = useCatalogLaunchDate();
  const freeShip = useFreeShipThreshold();
  const paused = useOrderingPaused();
  const now = useFlashNow();
  const flash = flashProp !== undefined ? flashProp : pickCardFlash(product, activeFlash, now);
  useFlashExpiry(flash?.endAt);

  const open =
    shelf && position
      ? () => {
          trackCardClick(shelf, position, product.slug);
          onOpen?.();
        }
      : onOpen;

  const knownLaunch = !zoneCard && hydrated && launchDate !== undefined;
  const view = productCardView({
    product: knownLaunch ? product : { ...product, createdAt: undefined },
    flash,
    variant,
    now,
    rank,
    inCombo,
    showBrand: zoneCard ? false : showBrand,
    freeShipThreshold: hydrated && !paused ? freeShip : null,
    launchDate: knownLaunch ? launchDate : null,
  });

  // Giá thành viên chỉ phủ lên khi thẻ đang nói về đúng phân loại máy chủ đã tính, cùng giá lẻ, không Giờ vàng; lệch một điều kiện thì giữ nguyên giá thẻ.
  const member = useMemberPrice(hidePrice ? undefined : product.id);
  const memberApplies =
    member !== null &&
    !view.isFlash &&
    !hidePrice &&
    view.stock !== 'out' &&
    MEMBER_LABEL_VARIANTS.has(variant) &&
    member.variationId === (product.pinnedVariationId ?? product.repVariationId) &&
    member.retailPrice === view.price;
  const priced = memberApplies ? withMemberPrice(view, member) : view;
  // Hàng Thực phẩm Chợ Deli / Hoa chỉ giao TP.HCM (chủ chốt 09/12): thẻ chưa có nhãn nào thì mượn khe nhãn để nói rõ, nhãn khác (giảm giá, Giờ vàng...) giữ ưu tiên.
  // Chỉ web: Mini giữ gọn trong ngân sách ZMP.
  // Viết gọn tại chỗ (không nhập `productZoneFlags` của shared-types: thẻ nằm trong JS lần đầu của Trang chủ, mỗi byte tính vào ngân sách). Cùng luật: slug lveb-/cdl-
  // (hoa, thực phẩm gian hàng thử nghiệm) hoặc thương hiệu Chodeli; chữ nhãn = ZONE_HCM_ONLY_LABEL.
  const zoneOnly = /^(lveb|cdl)-./i.test(product.slug) || product.brand?.trim().toLowerCase() === 'chodeli';
  const shownView =
    priced.label === null && (variant === 'grid' || variant === 'rail-md') && priced.stock !== 'out' && zoneOnly && !zoneCard
      ? { ...priced, label: { kind: 'combo' as const, text: 'Chỉ giao TP.HCM', spoken: 'Chỉ giao TP.HCM' } }
      : priced;

  const overlay =
    imageOverlay ??
    (quickAdd && !onAdd && QUICK_ADD_VARIANTS.has(variant) && view.stock !== 'out' ? (
      <QuickAddButton name={product.name} productId={product.id} busy={quickAdd.busyId === product.id} onPress={(origin) => quickAdd.add(product, origin)} />
    ) : undefined);

  return (
    <ProductTile
      view={shownView}
      variant={variant}
      href={productHref(product.slug, view.isFlash ? flash?.variationId : undefined, product.pinnedVariationId)}
      note={noteOfPrice ? (noteOfPrice(shownView.price) ?? '') : note}
      snugPrice={zoneCard}
      rankPlain={rankPlain}
      priority={priority}
      imageSizes={imageSizes}
      onAdd={onAdd}
      addLabel={addLabel}
      hidePrice={hidePrice}
      onOpen={open}
      imageOverlay={overlay}
      peekSrc={peekSrcOf(product.thumbnail, variant)}
      wishlist={showWishlist && HEART_VARIANTS.has(variant) ? <WishlistHeart productId={product.id} productName={product.name} floating /> : undefined}
    />
  );
}

/** Chỉ biến thể có khe nhãn đầu tên (grid, rail-md) mới đủ chỗ nói rõ "Giá sau voucher · mã": biến thể khác giữ giá lẻ, không hiện giá cần mã mà thiếu điều kiện. */
/** Độ dài tối đa chữ trên nhãn thẻ (ô 2 cột ở 375px còn ~170px): dài hơn thì bỏ phần mã. */
const MEMBER_CHIP_MAX = 24;
const MEMBER_LABEL_VARIANTS: ReadonlySet<CardVariant> = new Set(['grid', 'rail-md']);

/** Ảnh thứ hai của món có ảnh tải thẳng (đi qua `/public-image/product/<id>/…`); ảnh ngoài (Cloudinary...) không có chỗ lấy ảnh thứ hai nên không rê đổi ảnh. */
const PEEK_VARIANTS: ReadonlySet<CardVariant> = new Set(['grid', 'rail-md']);
function peekSrcOf(thumbnail: string | null, variant: CardVariant): string | undefined {
  if (!thumbnail || !PEEK_VARIANTS.has(variant)) return undefined;
  const m = /^(.*\/public-image\/product\/[\w-]+)\/(?:thumb|0)(?:\?.*)?$/.exec(thumbnail);
  return m ? `${m[1]}/1` : undefined;
}

const vnd = (n: number) => `${new Intl.NumberFormat('vi-VN').format(n)}đ`;

/** Thẻ đúng khung cũ (cùng khe giá + giá gạch, không thêm hàng); nhãn cấu hình nằm trong chữ đọc. Nhãn "-x%" của giá sale bị bỏ vì số % ấy không còn nói về giá đang hiện. */
function withMemberPrice(view: ReturnType<typeof productCardView>, m: NonNullable<ReturnType<typeof useMemberPrice>>): ReturnType<typeof productCardView> {
  const spokenPrice = `${MEMBER_PRICE_LABEL_TEXT[m.label]} ${vnd(m.price)}${fillTileCopy('price.compareSpoken', { price: vnd(m.retailPrice) })}`;
  return {
    ...view,
    price: m.price,
    compareAt: m.retailPrice,
    isDeal: true,
    imageBadge: view.imageBadge?.kind === 'discount' ? null : view.imageBadge,
    // Nhãn đầu tên (khe sẵn có, không thêm hàng): nói thẳng đây là giá sau voucher kèm mã. Thay nhãn cũ, nên "Miễn phí giao hàng" tính trên giá lẻ không đứng cạnh giá thấp hơn.
    // Mã quá dài không vừa khe nhãn ở lưới 2 cột (nhãn bị cắt thì mất luôn điều kiện): chỉ ghi nhãn, mã nằm trong chữ đọc và ở trang sản phẩm/giỏ.
    label: { kind: 'freeship', text: `${MEMBER_PRICE_LABEL_TEXT[m.label]} · ${m.voucher.code}`.length <= MEMBER_CHIP_MAX ? `${MEMBER_PRICE_LABEL_TEXT[m.label]} · ${m.voucher.code}` : MEMBER_PRICE_LABEL_TEXT[m.label], spoken: `${MEMBER_PRICE_LABEL_TEXT[m.label]}, mã ${m.voucher.code}` },
    spoken: { ...view.spoken, price: spokenPrice },
  };
}

export default ProductCard;
