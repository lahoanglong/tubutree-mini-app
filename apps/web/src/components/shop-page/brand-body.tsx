'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, ChevronRight, Leaf, MapPin } from 'lucide-react';
import { brandStatsInput, followerStat, promotionVoucher, shopTabs, type ShopTabKey } from '@tubutree/app-core/commerce/shop-page';
import { shopStats } from '@tubutree/app-core/commerce/shop-stats';
import { serverNow } from '@tubutree/app-core/server-clock';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { BrandActions, BrandDealerBlock } from '@/app/brand/[slug]/brand-actions';
import { BrandReviews } from './brand-reviews';
import type { BrandDetail, ProductCard as ProductCardData } from '@/lib/api';
import { copyText } from '@/lib/copy-text';
import { fallBackToOriginal, sizedImage } from '@/lib/image-src';
import { StoreLayout } from '@/components/layouts/store-layout';
import { PhoneCartButton } from '@/components/phone-cart-button';
import { Badge } from '@/components/mini/badge';
import { EmptyState } from '@/components/mini/empty-state';
import { Icon } from '@/components/mini/icon';
import { ProductRail } from '@/components/mini/product-rail';
import { ScrollRow } from '@/components/mini/scroll-row';
import { SectionHeader } from '@/components/mini/section-header';
import { SegmentedTabs } from '@/components/mini/segmented-tabs';
import { ShopHeader } from '@/components/mini/shop-header';
import { ShopTopBar } from '@/components/mini/shop-top-bar';
import { useShallowTab } from '@/lib/use-shallow-tab';
import { Text } from '@/components/mini/text';
import { VoucherTicket } from '@/components/mini/voucher-ticket';
import { RefillLandingLink, type RefillEntryLink } from '@/components/refill/refill-landing-link';
import { BRAND_FEATURED_MAX } from '@/lib/brand-featured';
import { ShopProductsTab } from './shop-products-tab';

export interface BrandBodyProps {
  brand: BrandDetail;
  /** Id điểm trên bản đồ câu chuyện (do trang server tra theo slug và tên); null khi thương hiệu chưa có ghim. */
  mapOriginId: string | null;
  /** Dòng xuất xứ từ bản đồ, dùng khi bản ghi Brand chưa nhập `origin` ("Thanh Hóa (nhà máy Fuwa3e)" cho Pineboo); null khi không có ghim. */
  originFallback?: string | null;
  /** Nguyên liệu và câu chuyện vùng của chính nhãn (hộp trên bản đồ); thiếu thì ẩn. */
  originIngredient?: string | null;
  originStory?: string | null;
  /** Lối vào trang Tiết kiệm với Refill khi nhãn có hàng trên trang đó (trang server quyết định); null/thiếu thì không có. */
  refillEntry?: RefillEntryLink | null;
}

/** Ảnh câu chuyện rộng 240px (`w-60`) trong kệ cuộn ngang. */
const SHOP_TAB_KEYS: readonly ShopTabKey[] = ['shop', 'products', 'categories', 'story'];
const STORY_IMAGE_WIDTH = 240;
const STICKY_TOP = 'calc(var(--safe-top, 0px) + 56px)';
const TABS_HEIGHT = 62;
const SORT_TOP = `calc(var(--safe-top, 0px) + 56px + ${TABS_HEIGHT - 12}px)`;
const LINK_BTN = 'inline-flex min-h-11 flex-none items-center justify-center rounded-control bg-[var(--color-action-secondary-bg)] px-4 text-sm font-semibold text-[color:var(--color-action-secondary-fg)]';

/**
 * Thân trang `/brand/[slug]` (client): đầu shop có Theo dõi và Chia sẻ, số liệu (kèm người theo dõi), tab Shop | Sản phẩm | Câu chuyện
 * như Mini App. Sản phẩm phân trang thật qua API (trang server chỉ nhận 30 món đầu).
 */
export function BrandBody({ brand: b, mapOriginId, originFallback = null, originIngredient = null, originStory = null, refillEntry = null }: BrandBodyProps) {
  const router = useRouter();
  const [rawTab, setTab] = useShallowTab(SHOP_TAB_KEYS, 'shop');
  const [promoNote, setPromoNote] = useState<string | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  // Bản ghi Brand chưa nhập xuất xứ thì lấy từ bản đồ (Pineboo → vùng nhà máy Fuwa3e), để dòng xuất xứ và nút bản đồ vẫn có.
  const originText = b.origin || originFallback;
  // Chỉ có xuất xứ thì không đủ làm một tab: dòng xuất xứ nằm ở tab Shop.
  const hasStory = Boolean(b.story || b.storyImages.length > 0);
  // Link cũ `?tab=story` của thương hiệu không có tab này không được thành trang trắng.
  const tab = rawTab === 'story' && !hasStory ? 'shop' : rawTab;
  const originRow = originText && (
    <div className="mb-2" data-testid="brand-origin">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <MapPin className="h-4 w-4 flex-none text-[color:var(--color-text-brand)]" aria-hidden="true" />
          <Text variant="body-sm" as="span">Xuất xứ: {originText}</Text>
        </span>
        {mapOriginId && (
          <Link href={`/cau-chuyen?brand=${mapOriginId}`} className={LINK_BTN}>
            Xem trên bản đồ
          </Link>
        )}
      </div>
      {/* Đoạn kể vùng ở dưới đã nói nguyên liệu; chỉ khi đoạn đó nhường chỗ cho câu chuyện riêng của nhãn mới cần dòng này. */}
      {originIngredient && (b.story || !originStory) && <Text variant="body-sm" as="p" style={{ margin: 'var(--space-stack-xs) 0 0' }}>Nguyên liệu: {originIngredient}</Text>}
      {originStory && !b.story && <Text variant="body-sm" tone="secondary" as="p" style={{ margin: 'var(--space-stack-xs) 0 0' }}>{originStory}</Text>}
    </div>
  );
  const productCount = b.productCount ?? b.products.length;
  const featured = useMemo(() => b.products.slice(0, BRAND_FEATURED_MAX).map((p) => ({ ...p, brand: b.name, isFeatured: false })) as unknown as ProductCardData[], [b]);
  // Chỉ có nút khi tab Sản phẩm có nhiều hơn số đang hiện; nhãn không kèm số vì tab ngay trên đã ghi.
  const featuredSeeAll = productCount > featured.length ? fillCopy('section.seeAllBare') : null;
  const tabs = shopTabs({ productCount, hasStory, hasCategories: false }).map((t) => ({
    key: t.key,
    label: t.count === undefined ? t.label : `${t.label} (${t.count})`,
  }));
  const openTab = (key: string) => {
    setTab(key as ShopTabKey);
    // Thanh tab dính nên nội dung mới đổi dưới tay khách: kéo thanh tab lên đầu thay vì để trang ở giữa chừng.
    tabsRef.current?.scrollIntoView?.({ block: 'start' });
  };
  const copyPromoCode = (code: string) =>
    void copyText(code).then((ok) => setPromoNote(ok ? `Đã chép mã ${code} — dán ở bước thanh toán` : `Mã giảm giá: ${code}`));
  const now = serverNow();

  return (
    <>
      <ShopTopBar title={b.name} />
      {/* Lối thoát nhanh: đi sâu mấy tầng vẫn vào Giỏ một chạm. Đối xứng với nút lùi nổi bên trái (cùng độ cao, cùng lớp 40, trên nền đặc của BackButton); từ md thanh đầu của web đã có giỏ. */}
      <div className="md:hidden" style={{ position: 'fixed', top: 'calc(var(--safe-top) + var(--space-stack-sm))', right: 'var(--space-inline-md)', zIndex: 40, borderRadius: 'var(--radius-pill)', boxShadow: 'var(--elevation-2)' }}>
        <PhoneCartButton />
      </div>
      <BrandActions slug={b.slug} name={b.name} followerCount={b.followerCount}>
        {(a) => (
          <StoreLayout
            plainHead
            header={
              <ShopHeader
                compact
                actionInNameRow
                imageSource="brand"
                title={b.name}
                coverUrl={b.coverUrl}
                avatarUrl={b.logoUrl}
                verified={b.isVerified}
                note={b.tagline}
                badges={
                  b.isVerified ? (
                    <Badge tone="verified" icon={Check}>
                      Chính hãng
                    </Badge>
                  ) : undefined
                }
                action={a.buttons}
                stats={[...shopStats(brandStatsInput({ ...b, productCount })), ...[followerStat(a.followerCount)].filter((x) => x !== null)]}
              />
            }
            intro={
              <>
                {a.note}
                {a.banner}
              </>
            }
            tabs={
              <div
                ref={tabsRef}
                className="sticky z-[3] bg-[var(--color-bg-canvas)] px-4 pb-2 pt-3 md:static md:px-0 md:pb-0 md:pt-2 lg:max-w-md"
                style={{ top: STICKY_TOP }}
              >
                <SegmentedTabs items={tabs} value={tab} onChange={openTab} />
              </div>
            }
          >
            <div role="tabpanel" aria-label={tabs.find((t) => t.key === tab)?.label} style={{ ['--sort-bar-top' as string]: SORT_TOP }}>
              {tab === 'shop' && (
                <div className="px-4 md:px-0">
                  {featured.length > 0 && (
                    <div data-testid="brand-featured">
                      <SectionHeader
                        title="Sản phẩm nổi bật"
                        action={
                          featuredSeeAll
                            ? {
                                label: featuredSeeAll,
                                onPress: () => openTab('products'),
                                spoken: fillCopy('shop.seeAllNSpoken', { n: productCount, title: 'Sản phẩm nổi bật' }),
                              }
                            : undefined
                        }
                      />
                      <ProductRail items={featured} variant="rail-md" label="Sản phẩm nổi bật" showBrand={false} shelf="brand" />
                    </div>
                  )}

                  {refillEntry && <RefillLandingLink entry={refillEntry} testId="brand-refill-landing" className="mt-3" />}

                  {b.promotions.length > 0 && (
                    <div className="mt-4" data-testid="brand-vouchers">
                      <SectionHeader title={fillCopy('shop.vouchers')} icon="ticket" />
                      {/* Mã in ở hàng riêng của chip để khách đọc và dán được ở bước thanh toán mà không phải mở chi tiết; nút Sao chép nằm cạnh thân chip. */}
                      <ScrollRow label={fillCopy('shop.vouchers')} style={{ gap: 8, minWidth: 0, maxWidth: '100%' }}>
                        {b.promotions.map((p) => (
                          <VoucherTicket
                            key={p.id}
                            voucher={promotionVoucher(p, now)}
                            variant="chip"
                            primary={p.couponCode ? { label: 'Sao chép', onClick: () => copyPromoCode(p.couponCode!) } : undefined}
                          />
                        ))}
                      </ScrollRow>
                      {promoNote && (
                        <p role="status" className="mt-1 text-sm text-success-fg">
                          {promoNote}
                        </p>
                      )}
                    </div>
                  )}

                  {b.certifications.length > 0 && (
                    <div className="mt-4">
                      <SectionHeader title="Chứng nhận" />
                      <ScrollRow label="Chứng nhận" style={{ gap: 8, minWidth: 0, maxWidth: '100%' }}>
                        {b.certifications.map((c) => (
                          <Badge key={c.code} tone="success" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Icon icon={Leaf} size="sm" tone="brand" />
                            {c.label}
                          </Badge>
                        ))}
                      </ScrollRow>
                    </div>
                  )}

                  {hasStory && b.story && (
                    <div className="mt-4">
                      <SectionHeader title="Câu chuyện thương hiệu" />
                      <Text variant="body-sm" tone="secondary" as="p" data-testid="brand-story-teaser" style={{ margin: 0, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {b.story}
                      </Text>
                      <button
                        type="button"
                        onClick={() => openTab('story')}
                        className="tubu-press tubu-hit-44 inline-flex items-center gap-0.5 text-[length:var(--type-label-size)] font-semibold text-[color:var(--color-text-brand)]"
                      >
                        {fillCopy('shop.readStory')}
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {featured.length === 0 && productCount === 0 && (
                    <EmptyState art="basket" heading={fillCopy('shop.emptyProducts')} ctaLabel="Xem sản phẩm khác" onCta={() => router.push('/san-pham')} />
                  )}

                  {!hasStory && originRow && <div className="mt-4">{originRow}</div>}

                  <BrandReviews slug={b.slug} brandName={b.name} />

                  <BrandDealerBlock rewards={b.dealerRewards} />
                </div>
              )}

              {tab === 'products' && (
                <div className="md:pt-3">
                  <ShopProductsTab source={{ kind: 'brand', slug: b.slug }} showBrand={false} />
                </div>
              )}

              {tab === 'story' && hasStory && (
                <div className="px-4 md:px-0">
                  <SectionHeader title="Câu chuyện thương hiệu" />
                  {originRow}
                  {b.story && <Text variant="body-sm" tone="secondary" as="div" style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{b.story}</Text>}
                  {b.storyImages.length > 0 && (
                    <ScrollRow label="Ảnh câu chuyện thương hiệu" style={{ gap: 8, marginTop: 12, minWidth: 0, maxWidth: '100%' }}>
                      {b.storyImages.map((src, i) => {
                        const img = sizedImage(src, STORY_IMAGE_WIDTH);
                        return (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            key={`${i}:${src}`}
                            src={img.src}
                            srcSet={img.srcSet}
                            sizes={img.sizes}
                            onError={fallBackToOriginal(src)}
                            alt={`${b.name}, ảnh ${i + 1}`}
                            width={STORY_IMAGE_WIDTH}
                            height={160}
                            loading="lazy"
                            className="h-40 w-60 flex-none rounded-card bg-[var(--color-bg-subtle)] object-cover"
                          />
                        );
                      })}
                    </ScrollRow>
                  )}
                </div>
              )}
            </div>
          </StoreLayout>
        )}
      </BrandActions>
    </>
  );
}
