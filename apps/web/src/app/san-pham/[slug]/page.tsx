import { productZoneFlags } from '@tubutree/shared-types';
import { ZoneDeliveryNotes } from '@/components/zone/zone-delivery-notes';
import { visibleDeliveryZones } from '@/lib/visible-delivery-zones';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { AlertCircle, ChevronRight, MapPin } from 'lucide-react';
import { isChodeliMuaHoSku, isChodeliProduct } from '@tubutree/app-core/food-zone';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Badge } from '@/components/mini/badge';
import { fetchArticlesForProduct } from '@tubutree/app-core/api/articles';
import { fetchProductBundles } from '@tubutree/app-core/api/bundle';
import { fetchProductQuestions } from '@tubutree/app-core/api/product-questions';
import { fetchBoughtTogether, fetchCatalog, fetchRelated } from '@tubutree/app-core/api/catalog';
import { pdpCategoryLinks, pdpGeneratedFaq, pdpRefillLink } from '@tubutree/app-core/commerce/pdp-link-hub';
import { pdpDescriptionLead } from '@tubutree/app-core/commerce/pdp-highlights';
import { fetchProductCompare } from '@tubutree/app-core/api/product-compare';
import { fetchRefillPair, pdpRefillOffer } from '@tubutree/app-core/refill/refill-saving';
import { refillFirstOn, refillVariantUiOn } from '@tubutree/app-core/refill/refill-api';
import { addonRows, comboView } from '@tubutree/app-core/commerce/bundle-view';
import { pdpHasVideo } from '@tubutree/app-core/commerce/pdp-media';
import { parseRichText } from '@tubutree/app-core/rich-text';
import { fetchActiveFlashSalesNoSync, toFlashSeed } from '@/lib/server-flash';
import { RelatedArticles } from '@/components/articles/related-articles';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { formatSold, getProduct, pdpFulfillerText, pdpPartnerNote, pdpUnavailableText } from '@/lib/api';
import AddToCart from '@/components/add-to-cart';
import { PdpPrice } from '@/components/flash-price';
import { PdpEtaCutoff, PdpShipDecision }from '@/components/pdp-decision/pdp-ship-decision';
import { PdpUnitPrice } from '@/components/pdp-decision/pdp-unit-price';
import { PdpSelectionProvider } from '@/components/pdp-selection';
import ProductGallery from '@/components/product-gallery';
import ShareButton from '@/components/share-button';
import { WishlistHeart } from '@/components/catalog/wishlist-heart';
import { brandAccent } from '@/components/mini/brand-accent';
import { pdpOriginLink } from '@/lib/brand-origins';
import { createServerHttp } from '@/lib/core-http-server';
import { seoClaimOptions } from '@/lib/seo-claim';
import { refillEntryLink } from '@/lib/refill-entry';
import { defaultVariationFor, runningFlash } from '@/lib/flash-price';
import { FlashSalesSeed } from '@/lib/use-flash-sales';
import { isRetailOnly } from '@/lib/pdp-logic';
import { galleryImages, jsonLdScript, plainText, productMetaDescription, productTitle, shareCardDescription } from '@/lib/product-seo';
import { pdpBrandHref, pdpJsonLd } from '@/lib/seo/pdp-structured-data';
import { ogBase, withBrand } from '@/lib/og';
import { SITE_URL } from '@/lib/site';
import { ProductReviews, ProductReviewsFallback } from './product-reviews-lazy';
import { RecordRecentlyViewed } from './record-recently-viewed';
import { ProductViewTracker } from './product-view-tracker';
import { PdpChatButton, PdpContentKitRow, PdpCoupons, PdpFlashBar, PdpFreeship, PdpGroupBuyRow, PdpLowStock, PdpPartnerNote, PdpPointsEarn, PdpQuantityTiers, PdpShippingRow, PdpSold } from './pdp-extras';
import { PdpBuyModeStrip } from './pdp-buy-mode-strip';
import { PdpHighlightsBlock } from './pdp-highlights-block';
import { PdpAddOns, PdpAddOnScope } from './pdp-addons';
import { PdpBundles } from './pdp-bundles';
import { compareRows } from './compare-view';
import { PdpCompare } from './pdp-compare';
import { PdpNatureCompare } from './pdp-nature-compare';
import { natureCompareShown } from '@tubutree/app-core/commerce/pdp-nature-compare';
import { PdpRails } from './pdp-rails';
import { PdpRebuyRow } from './pdp-rebuy';
import { PdpLayout } from '@/components/layouts/pdp-layout';
import { PdpLinkHub } from './pdp-link-hub';
import { PdpDescription, PdpIngredients, PdpPromises, PdpRating, PdpRefillLandingLink } from './pdp-sections';
import { PdpStory } from './pdp-story';
import { PdpQuickSpecs } from './pdp-quick-specs';
import { pdpQuickSpecs } from '@tubutree/app-core/commerce/pdp-quick-specs';
import { PdpQa } from './pdp-qa';
import { pdpOriginView } from '@tubutree/app-core/commerce/pdp-origin';
import { ShopTopBar } from '@/components/mini/shop-top-bar';
import { PAGE_WIDE } from '@/lib/page-frame';
import { phoneBandPad, phoneBrandLabel } from '@/lib/phone-ui';

export const revalidate = 300;
const FLASH_REVALIDATE_S = 60;

// Không dựng sẵn trang nào lúc build; trang đầu tiên của mỗi đường dẫn dựng khi có người vào rồi giữ theo revalidate (ISR thay vì dựng mỗi lượt).
export function generateStaticParams() {
  return [];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const [product, claim] = await Promise.all([getProduct(slug), seoClaimOptions()]);
  if (!product) return { title: 'Không tìm thấy sản phẩm' };
  const title = productTitle(product, claim);
  const description = productMetaDescription(product, claim);
  const path = `/san-pham/${encodeURIComponent(product.slug)}`;
  const images = galleryImages(product).slice(0, 4);
  // Thẻ chia sẻ (Zalo, Facebook) mở bằng giá; <meta description> của trang giữ bản SEO.
  const cardDescription = shareCardDescription(product, description);
  return {
    title,
    description,
    // Canonical không kèm ?ref=/utm: link CTV chia sẻ là cùng một trang, không được tính là bản trùng.
    alternates: { canonical: path },
    // Không còn phân loại nào khách mua được: trang không có gì để bán, đừng giữ trong chỉ mục (sitemap cũng bỏ URL này).
    ...(product.variations.length === 0 ? { robots: { index: false, follow: true } } : {}),
    openGraph: { ...ogBase, url: path, title: withBrand(title), description: cardDescription, images: images.length > 0 ? images : ogBase.images },
    twitter: { card: 'summary_large_image', title: withBrand(title), description: cardDescription, images: images.length > 0 ? images : ogBase.images.map((i) => i.url) },
  };
}

/** Dải gợi ý chỉ là phần phụ: lỗi thì bỏ, để trình duyệt tự tải lại; không được làm hỏng cả trang sản phẩm. */
const orUndefined = <T,>(p: Promise<T>): Promise<T | undefined> => p.catch(() => undefined);

/** Nguồn lấy dư so với số món hiện ở khối "Cùng danh mục": còn đủ món sau khi bỏ món đang xem và các món đã ở dải "Cùng thương hiệu". */
const CATEGORY_LINKS_SOURCE_LIMIT = 12;

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const product = await getProduct(slug);
  if (!product) notFound();
  const http = createServerHttp();
  const bundlesFetchedAt = Date.now();
  const categoryTrail = product.categoryTrail ?? [];
  const leafCategory = categoryTrail.at(-1);
  const [related, boughtTogether, bundles, flashAll, publicConfig, compare, refillPairs, sameCategory, guides, questions] = await Promise.all([
    orUndefined(fetchRelated(http, product.slug)),
    orUndefined(fetchBoughtTogether(http, product.slug)),
    orUndefined(fetchProductBundles(http, product.slug)),
    // Giờ vàng đổi theo giờ và theo số suất còn: giữ ngắn như Trang chủ (lib/home-initial.ts), nên hạn làm mới của trang này thực tế là 60 giây.
    orUndefined(fetchActiveFlashSalesNoSync(createServerHttp({ revalidate: FLASH_REVALIDATE_S }))),
    orUndefined(publicConfigQuery(http).queryFn()),
    // Cờ so sánh tắt thì máy chủ trả 404: coi như không có bảng.
    orUndefined(fetchProductCompare(http, product.slug)),
    // Gói Refill đã ghép với chai này (cờ tắt thì `{}`): thẻ "Chọn túi Refill … tiết kiệm …" cho mọi khách, dựng sẵn ở đây, trình duyệt không gọi thêm.
    orUndefined(fetchRefillPair(http, product.id)),
    // Khối "Cùng danh mục" cuối trang (liên kết nội bộ dựng ở máy chủ): các món bán chạy của nhóm sát nhất. Lỗi thì khối còn vệt danh mục.
    leafCategory ? orUndefined(fetchCatalog(http, { page: 1, limit: CATEGORY_LINKS_SOURCE_LIMIT, category: leafCategory.id, sort: 'best_seller' })) : undefined,
    // "Cẩm nang liên quan" (tối đa 3 bài đã đăng gắn sản phẩm này): khối phụ, lỗi hay API bản cũ chưa có endpoint thì bỏ khối, trang vẫn dựng.
    orUndefined(fetchArticlesForProduct(http, product.slug)),
    // "Hỏi đáp" (tối đa 3 câu hỏi đã có trả lời, cờ catalog.qa_enabled): cờ tắt thì máy chủ trả rỗng; lỗi hay API bản cũ thì bỏ khối.
    orUndefined(fetchProductQuestions(http, product.slug)),
  ]);
  // Hết giờ rồi thì không đưa vào HTML: lần tải ngay sau đó sẽ không còn, thanh Giờ vàng biến mất và trang nhảy.
  const generatedAt = Date.now();
  const flash = flashAll ? toFlashSeed(flashAll.filter((it) => new Date(it.endAt).getTime() > generatedAt)) : undefined;
  const hasFlash = (flash ?? []).some((f) => product.variations.some((v) => v.id === f.variationId));
  // Có Giờ vàng ở sản phẩm này thì mở sẵn đúng phân loại mà AddToCart sẽ chốt khi danh sách về (cùng `defaultVariationFor`), để giá không đổi hai lần.
  const initialVariation = (hasFlash ? defaultVariationFor({ slug: product.slug }, product.variations, runningFlash(flash ?? [], generatedAt), generatedAt) : undefined) ?? product.variations.find((v) => v.stock > 0) ?? product.variations[0];

  const images = galleryImages(product);
  // Ảnh đầu của từng biến thể (Pancake): chọn biến thể thì thư viện ảnh nhảy tới ảnh đó.
  const variationImages = Object.fromEntries(product.variations.flatMap((v) => (v.imageUrl ? [[v.id, v.imageUrl.trim()] as const] : [])));
  const description = plainText(product.description);
  const shortDesc = plainText(product.shortDesc);
  const productUrl = `${SITE_URL}/san-pham/${encodeURIComponent(product.slug)}`;
  const fulfillerText = pdpFulfillerText(product);
  const unavailableText = pdpUnavailableText(product);
  const originLink = pdpOriginLink(product.brand);
  const originView = pdpOriginView(product, { originChip: originLink !== null });
  const partnerNote = unavailableText ? null : pdpPartnerNote(product);
  const fulfillerIsTubu = fulfillerText === 'Tubu Tree giao hàng';
  const retailOnly = isRetailOnly(product);
  const refillPair = refillPairs?.[product.id];
  const packRunningPrice = refillPair ? runningFlash(flash ?? [], generatedAt).find((f) => f.variationId === refillPair.variationId)?.flashPrice : undefined;
  const refillOffer = pdpRefillOffer({ name: product.name, price: product.salePrice ?? product.basePrice }, refillPair, { flash: hasFlash, packFlashPrice: packRunningPrice });
  // Chip "Túi/Can Refill" chung hàng chọn Loại (W301/R2): cần cả cờ cặp `catalog.refill_first_enabled` và cờ `catalog.refill_variant_ui_enabled`. Chỉ lớp hiển thị: gói vẫn là sản phẩm riêng
  // (URL riêng, giỏ và đơn như cũ); khối mua tự so tiết kiệm theo phân loại đang chọn. Gói hết hàng hoặc gian hàng tạm nghỉ thì không chip.
  const refillAsChip = refillFirstOn(publicConfig) && refillVariantUiOn(publicConfig);
  const chipPair = refillAsChip && !unavailableText && refillPair?.inStock ? refillPair : null;
  const soldText = formatSold(product.sold);
  const fromStore = product.fulfiller?.kind === 'MERCHANT' || product.fulfiller?.kind === 'UNAVAILABLE';
  // Đổi trả và vận chuyển khai cho hàng Tubu Tree giao; hàng của gian hàng đối tác có phí và hạn riêng nên không khai thay họ.
  const productPolicy = fromStore
    ? undefined
    : {
        returnWindowDays: publicConfig?.returnWindowDays,
        shipping: publicConfig ? { freeThreshold: publicConfig.freeshipThreshold, flatFee: publicConfig.shippingFlatFee } : undefined,
      };
  // Khối "Gợi ý mua kèm hợp vị" và các dải cuối trang dùng chung một bộ món (hook `useFbt`): chỉ chuyển các trường giá và tồn, không chuyển cả phân loại.
  const fbtHost = {
    name: product.name,
    thumbnail: product.thumbnail ?? product.images[0] ?? null,
    variations: product.variations.map((v) => ({ id: v.id, name: v.name, retailPrice: v.retailPrice, salePrice: v.salePrice, stock: v.stock })),
    blockedReason: unavailableText,
    tubu: product.fulfiller?.kind !== 'MERCHANT',
    fulfiller: product.fulfiller ?? null,
  };
  // Khối mua kèm lấy combo/mua kèm giá tốt trước nếu có bộ thật đang chạy, xét bằng đúng hàm vẽ của `PdpBundles` trên cùng dữ liệu và mốc giờ dựng trang.
  const hasBundles =
    !!bundles &&
    ((bundles.combos ?? []).some((b) => comboView(b, bundlesFetchedAt) !== null) || addonRows(bundles.addons ?? [], bundlesFetchedAt).length > 0);
  const showShortDesc = !!shortDesc && shortDesc !== description;
  const hasIngredients = (product.ingredients ?? []).length > 0;
  const hasDescription = parseRichText(product.description).length > 0;
  const descriptionLead = pdpDescriptionLead(showShortDesc ? shortDesc : null);
  // Gian tạm nghỉ/ngừng bán: trang đã báo "chưa nhận đơn", nên không vẽ lịch giao (như pdpQuickSpecs bỏ ô Khung giao).
  const zoneLines = product.fulfiller?.kind === 'UNAVAILABLE' ? [] : [productZoneFlags({ slug: product.slug, brand: product.brand, skus: product.variations.map((v) => v.sku) })];
  const foodSchedule = {
    foodCutoff: publicConfig?.zoneCutoff,
    daysOff: publicConfig?.zoneDaysOff,
    hcmNoteShown: visibleDeliveryZones(zoneLines, publicConfig).length > 0,
  };
  const quickSpecs = pdpQuickSpecs({ product, originView, fulfillerKind: product.fulfiller?.kind, ...foodSchedule, now: new Date() });
  const hasDetails = hasIngredients || hasDescription || descriptionLead !== null || quickSpecs.specs.length > 0 || quickSpecs.usage !== null;
  const hasCompare = compareRows(compare) !== null;
  // Hỏi–đáp chỉ từ chữ đang có trên trang: Thành phần, dòng Cách dùng của Chi tiết sản phẩm, thẻ gói Refill. Gian hàng chưa nhận đơn thì
  // thẻ gói Refill không vẽ, nên câu hỏi và liên kết Refill cũng không có (không nêu số tiết kiệm mà trang không hiện).
  // Cờ chip bật (W301b): số tiết kiệm chỉ do chip nêu, theo phân loại đang chọn; hỏi–đáp và liên kết ở đây giữ câu hỏi và lối sang gói nhưng không nêu số (một nguồn số).
  const shownRefill = unavailableText ? null : refillAsChip && refillOffer ? { ...refillOffer, comparison: null } : refillOffer?.atFlash ? { ...refillOffer, comparison: null } : refillOffer;
  const linkFaq = pdpGeneratedFaq({
    name: product.name,
    ingredients: product.ingredients,
    usage: originView?.rows.find((r) => r.key === 'usage')?.lines,
    refill: shownRefill,
  });
  const linkCategory =
    categoryTrail.length > 0 ? { trail: categoryTrail, products: pdpCategoryLinks(sameCategory?.data, { currentId: product.id, exclude: related }) } : null;
  const linkRefill = shownRefill ? pdpRefillLink(shownRefill) : null;
  const hasLinkHub = linkFaq.length > 0 || linkCategory !== null || linkRefill !== null;
  const buyNotes = (
    <div data-section="pdp-buy-notes" className="empty:hidden md:mt-3 md:[&>.tubu-rebuy]:px-0">
      <ZoneDeliveryNotes lines={zoneLines} initialConfig={publicConfig} className="mx-4 mb-2 md:mx-0" />
      <PdpRebuyRow productId={product.id} slug={product.slug} productName={product.name} variations={product.variations} blocked={!!unavailableText} />
    </div>
  );
  const buyModes = (
    <div data-section="pdp-subscribe" className="empty:hidden md:mt-3 md:[&>.tubu-buy-modes]:px-0">
      <PdpBuyModeStrip
        slug={product.slug}
        variations={product.variations}
        initialConfig={publicConfig}
        refill={shownRefill}
        retailOnly={retailOnly}
        subscribeProgram={unavailableText ? null : (product.subscribeProgram ?? null)}
        programShipping={product.fulfiller?.kind === 'MERCHANT' ? product.fulfiller : null}
        refillAsChip={refillAsChip}
        refillExtra={shownRefill ? <PdpRefillLandingLink entry={refillEntryLink()} /> : null}
      />
    </div>
  );

  const shipDecision = <PdpShipDecision product={product} initialConfig={publicConfig} freeship={!fromStore && <PdpFreeship initialConfig={publicConfig} />} />;

  const brandHref = pdpBrandHref(product, publicConfig);
  const brandName = (
    <>
      <span data-testid="brand-dot" aria-hidden="true" className="hidden h-2 w-2 rounded-full max-md:block" style={{ background: brandAccent(product.brand) }} />
      {product.brand}
    </>
  );

  return (
    <main data-page-bleed className={`${PAGE_WIDE} pb-6 pt-2 max-md:px-0 max-md:py-0`}>
      {/* Không có đường dẫn chữ: thương hiệu và tên món đứng ngay đầu khối thông tin, lối về Trang chủ là logo. Máy tìm kiếm đọc BreadcrumbList ở JSON-LD. */}
      <RecordRecentlyViewed slug={product.slug} name={product.name} thumbnail={product.thumbnail ?? product.images[0] ?? null} />
      <ProductViewTracker
        slug={product.slug}
        hasVideo={pdpHasVideo([...(product.videos ?? []), ...(product.youtubeVideos ?? [])], { youtube: true })}
        imageCount={images.length}
        inStock={!unavailableText && product.variations.some((v) => v.stock > 0)}
        sku={initialVariation?.sku ?? null}
        price={initialVariation ? (initialVariation.salePrice ?? initialVariation.retailPrice) : 0}
      />
      <FlashSalesSeed items={flash} now={generatedAt}>
      <PdpSelectionProvider initialId={initialVariation?.id ?? ''} variations={product.variations.map((v) => ({ id: v.id, stock: v.stock }))}>
      <PdpAddOnScope hasBundles={hasBundles} productId={product.id} slug={product.slug} initialBoughtTogether={boughtTogether} {...fbtHost}>
        {/*
          Thứ tự khối theo `PDP_BLOCK_ORDER` (app-core, chung với Mini App), mỗi gốc khối có `data-pdp-block`; khối không có dữ liệu thì không có phần tử.
          Thứ tự HTML là thứ tự nhìn ở điện thoại và thứ tự Tab/TalkBack ở mọi khổ: cột thông tin không còn xếp lại bằng `order`, nên nút "Thêm vào giỏ"
          ở máy tính đứng ngay sau giá. Từ lg phần dưới là lưới hai cột xếp dày (`grid-flow-row-dense`): Đánh giá cạnh So sánh, còn dải Chi tiết sản phẩm,
          câu chuyện, mua kèm, cam kết và các dải gợi ý chiếm cả hàng.
        */}
        <PdpLayout
          gallery={
            <div data-pdp-block="gallery" className="min-w-0">
              <ProductGallery images={images} videos={[...(product.videos ?? []), ...(product.youtubeVideos ?? [])]} name={product.name} variationImages={variationImages} pdpSlug={product.slug} chodeliFood={isChodeliProduct({ brand: product.brand, sku: product.variations[0]?.sku })} illustrative={product.imageIllustrative === true} />
              {product.variations.some((v) => isChodeliMuaHoSku(v.sku)) && (
                <div className="px-4 pt-2 md:px-0"><Badge tone="info">{fillCopy('pdp.muaHo')}</Badge></div>
              )}
              {/* Giờ vàng: giá deal nằm ngay dưới ảnh (đồng hồ, đã bán, giới hạn mua); hết giờ thì thanh biến mất, giá thường quay lại. */}
              <PdpFlashBar product={product} />
            </div>
          }
          info={
            // Điện thoại: mỗi khối là một dải trắng riêng trên nền canvas như Mini App; cột thông tin tự nó không tô nền.
            <div data-testid="pdp-info" className="flex min-w-0 flex-col">
              {/* Cuộn qua ảnh và tên (400px, như `PDP_TITLE_BAR_FROM` của Mini): thanh đầu điện thoại mang tên sản phẩm rút gọn, không để dải 56px trống. */}
              <ShopTopBar title={product.name} threshold={400} />
              <div data-pdp-block="main" data-section="pdp-main" className={`flex min-w-0 flex-col ${phoneBandPad} max-md:py-4`}>
              {/* items-start: nhãn và xuất xứ có thể thành hai dòng; Tim/Chia sẻ đứng cùng hàng với dòng nhãn, không lơ lửng giữa hai dòng. */}
              <div className="flex items-start justify-between gap-2">
                {/* Nhãn và chip xuất xứ xuống dòng trong nhóm này (flex-wrap, min-w-0) để cụm Tim/Chia sẻ bên phải không bị đẩy tràn ở 320px. */}
                <div className="flex min-w-0 flex-wrap items-center gap-x-3">
                {/* Như Mini App: tên nhãn mở danh mục lọc theo nhãn (brandBrowsePath), không rẽ sang trang nhãn; hàng của khu Thực phẩm, Hoa mở trang khu, khu đóng thì chỉ là chữ. */}
                {brandHref ? (
                  <Link
                    href={brandHref}
                    aria-label={`Xem sản phẩm thương hiệu ${product.brand}`}
                    className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[color:var(--color-text-link)] underline max-md:text-xs max-md:text-[var(--color-text-secondary)] max-md:no-underline"
                  >
                    {brandName}
                    <ChevronRight className="hidden h-4 w-4 text-[var(--color-text-tertiary)] max-md:block" aria-hidden="true" />
                  </Link>
                ) : (
                  <span data-testid="pdp-brand-name" className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)] md:text-sm">
                    {brandName}
                  </span>
                )}
                {originLink && (
                  <Link
                    href={`/cau-chuyen?brand=${encodeURIComponent(originLink.id)}`}
                    data-testid="pdp-origin-link"
                    aria-label={originLink.ariaLabel}
                    className="tubu-hit-44 inline-flex min-h-11 min-w-11 max-w-full items-center gap-1 text-xs text-[var(--color-text-secondary)]"
                  >
                    <MapPin className="h-3.5 w-3.5 flex-none text-[color:var(--color-text-brand)]" aria-hidden="true" />
                    <span className="min-w-0 truncate">{originLink.label}</span>
                  </Link>
                )}
                </div>
                <div className="flex flex-none items-center">
                  <WishlistHeart productId={product.id} pdpSlug={product.slug} />
                  <ShareButton title={product.name} path={`/san-pham/${encodeURIComponent(product.slug)}`} description={shortDesc} pdpSlug={product.slug} multiVariation={product.variations.length > 1} />
                </div>
              </div>
              <h1 className="font-display text-2xl font-semibold text-[color:var(--color-text-primary)] max-md:font-[family-name:var(--font-ui)] max-md:text-lg max-md:leading-[1.44] sm:text-3xl max-md:sm:text-lg">{product.name}</h1>
              {/* Giờ vàng: dòng giá trống nên "Đã bán" ở dòng đánh giá (PdpSold chọn chỗ); rỗng cả hai thì dòng không chiếm chỗ. */}
              <div className="mt-1.5 flex items-center justify-between gap-2 empty:hidden">
                <PdpRating average={product.ratingAvg} count={product.reviewCount} />
                {soldText && <PdpSold text={soldText} product={product} slot="rating" />}
              </div>
              <div className="flex flex-wrap items-baseline gap-x-3 empty:hidden">
                <PdpPrice product={product} />
                {soldText && <PdpSold text={soldText} product={product} slot="price" />}
                <PdpUnitPrice product={product} initialConfig={publicConfig} />
              </div>
              {/* Điện thoại: tồn kho · ngày nhận (chung một dòng chữ) rồi câu miễn phí giao đứng ngay dưới giá để có trong màn đầu, trên khung "Mua nhiều giảm sâu".
                  Từ md chúng ở khối mua và hàng Vận chuyển như cũ. Gian hàng tạm nghỉ thì khối mua không dựng ("Tạm thời chưa mua được"), nên không nhắc chốt sớm. */}
              <div data-testid="pdp-perks" className="tubu-pdp-perks">
              {!unavailableText && (
                <div
                  data-testid="pdp-first-facts"
                  className="py-1.5 text-xs text-[var(--color-text-secondary)] [&:not(:has(p))]:hidden md:hidden [&>p]:inline [&>p+p]:before:content-['_·_']"
                >
                  <PdpLowStock slug={product.slug} variations={product.variations} />
                  <PdpShipDecision compact product={product} initialConfig={publicConfig} freeship={!fromStore && <PdpFreeship initialConfig={publicConfig} />} />
                </div>
              )}
              <PdpQuantityTiers product={product} />
              <PdpPointsEarn product={product} initialConfig={publicConfig} />
              </div>
              </div>

              {/* Gốc AddToCart là `contents` ở điện thoại; khung khối này là khối thường nên chip và Số lượng nằm đúng chỗ HTML (lớp `order` bên trong không còn tác dụng).
                  Hàng chip không tự có đệm trên (vốn nối tiếp dải Vận chuyển), nên khung tách dải và đệm thay; một phân loại thì dải Số lượng tự tách.
                  Dòng nhỏ "Bạn đã mua · Mua lại" (`beforeActions`) rồi MỘT dải chọn cách mua (Mua lẻ / Túi Refill / Định kỳ, `afterActions`): điện thoại hai khối nối
                  liền sau Số lượng như Mini App, máy tính có hai nút mua ở giữa; rỗng thì không chiếm chỗ. Từ md hai dòng thẳng lề với cột thông tin. */}
              {product.variations.length > 0 ? (
                <div
                  data-pdp-block="variations"
                  className={`min-w-0 ${product.variations.length > 1 ? 'max-md:mt-2 max-md:bg-[var(--color-bg-surface)] max-md:pt-4' : ''}`}
                >
                  <AddToCart
                    slug={product.slug}
                    variations={product.variations}
                    blockedReason={unavailableText}
                    productName={product.name}
                    brand={product.brand}
                    thumbnail={product.thumbnail}
                    pdpSlug={product.slug}
                    productId={product.id}
                    initialConfig={publicConfig}
                    refillPair={chipPair}
                    beforeActions={buyNotes}
                    afterActions={buyModes}
                  />
                </div>
              ) : (
                <>
                  {buyNotes}
                  {buyModes}
                </>
              )}

              <div data-pdp-block="shipping" className="mt-3 max-md:mt-2">
                {/* Dòng thông tin kiểu Mini App: Ưu đãi › và Vận chuyển › (mở chính sách vận chuyển). */}
                <div data-section="pdp-offers" className={`${phoneBandPad} empty:hidden`}>
                  <PdpCoupons productId={product.id} product={product} divider={Boolean(fulfillerText || !fromStore)} />
                  {(fulfillerText || !fromStore) && (
                    <PdpShippingRow pressable={!fromStore}>
                      {fulfillerText && (
                        <p
                          data-testid="pdp-fulfiller"
                          className={`text-sm text-[color:var(--color-text-primary)] ${fulfillerIsTubu ? phoneBrandLabel : ''}`}
                        >
                          {fulfillerText}
                        </p>
                      )}
                      <div className="hidden md:contents">{shipDecision}</div>
                      <PdpEtaCutoff product={product} initialConfig={publicConfig} />
                    </PdpShippingRow>
                  )}
                </div>
                {/* Lưu ý dài (gian hàng tạm nghỉ, hàng đối tác chỉ bán giá lẻ) là chữ thường dưới dòng, không nằm trong nút "Vận chuyển ›". */}
                {(unavailableText || partnerNote) && (
                  <div data-testid="pdp-shipping-notes" data-section="pdp-notes" className={`flex flex-col gap-1 py-2 ${phoneBandPad}`}>
                    {unavailableText && (
                      <p
                        data-testid="pdp-unavailable"
                        role="status"
                        className="flex items-start gap-1.5 rounded-control bg-warning-bg px-3 py-2 text-sm font-medium text-warning-fg"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{unavailableText}</span>
                      </p>
                    )}
                    {partnerNote && (
                      <PdpPartnerNote note={partnerNote} openNote={pdpPartnerNote(product, true) ?? partnerNote} subscribeProgram={product.subscribeProgram} initialConfig={publicConfig} />
                    )}
                  </div>
                )}
              </div>

              {/* Điểm nổi bật: tối đa 3 dòng gộp mô tả ngắn, Điểm cộng xanh, chứng nhận (`pdpHighlights`). */}
              <div className="empty:hidden md:[&>.tubu-highlights]:px-0">
                <PdpHighlightsBlock
                  benefit={showShortDesc ? shortDesc : null}
                  certifications={product.certifications}
                  ecoFacts={(product as { ecoFacts?: unknown }).ecoFacts}
                  productSlug={product.slug}
                  ecoSwap={(product as { ecoSwap?: unknown }).ecoSwap}
                />
              </div>
            </div>
          }
          below={
            // Gốc khối nằm trong khung lưới `empty:hidden`: khối tự ẩn (trả null) thì ô lưới cũng không chiếm chỗ.
            <div data-testid="pdp-below-cols" className="min-w-0 lg:grid lg:grid-flow-row-dense lg:grid-cols-2 lg:items-start lg:gap-x-8">
              {/* Chi tiết sản phẩm: một thẻ bo góc mở sẵn (cam kết theo vùng, thông số nhanh, Cách dùng, Mô tả có Xem thêm/Thu gọn), Thành phần là dòng gập cuối; cả hàng ở lg. */}
              {hasDetails && (
                <div className="min-w-0 md:mt-8 md:[&>.tubu-pdp-details]:mx-0 lg:col-span-2">
                  <section data-pdp-group="details" aria-labelledby="pdp-details-title" className="tubu-pdp-details">
                    <h2 id="pdp-details-title" className="tubu-pdp-details-title">
                      {fillCopy('pdp.details')}
                    </h2>
                    <PdpQuickSpecs view={quickSpecs} map={originView?.map ?? null} foodSchedule={foodSchedule.daysOff?.food ? foodSchedule : undefined} />
                    <PdpDescription source={product.description} lead={descriptionLead} shownUsage={quickSpecs.usage} />
                    <PdpIngredients ingredients={product.ingredients} />
                  </section>
                </div>
              )}
              <div className="min-w-0 empty:hidden lg:col-span-2">
                <RelatedArticles items={guides} />
              </div>
              <div className="min-w-0 empty:hidden lg:col-span-2">
                <PdpStory product={product} storyV2={publicConfig?.storyV2Enabled === true}
            highlightBenefit={showShortDesc ? shortDesc : null} />
              </div>
              <div className="min-w-0 empty:hidden lg:col-span-2">
                <PdpAddOns
                  bundles={
                    // Điện thoại: Combo/Mua kèm là hai dải trắng riêng như Mini App. Lớp dải đặt ở đây vì khối combo (pdp-bundles) tự nó chỉ có đệm dọc.
                    <div data-section="pdp-bundles" className="md:mt-8 max-md:[&>div]:mt-2 max-md:[&_section]:bg-[var(--color-bg-surface)] max-md:[&_section]:p-4">
                      <PdpBundles slug={product.slug} productName={product.name} initialBundles={bundles} initialFetchedAt={bundlesFetchedAt} />
                    </div>
                  }
                  fbt={{ productId: product.id, slug: product.slug, initialBoughtTogether: boughtTogether, ...fbtHost }}
                />
              </div>
              {/* Đọc tham số ?danh-gia= (mở form cho đúng lần mua) cần Suspense để phần còn lại của trang vẫn dựng sẵn được. */}
              <div className={`min-w-0 ${hasCompare ? '' : 'lg:col-span-2'}`}>
                <Suspense fallback={<ProductReviewsFallback />}>
                  <ProductReviews slug={product.slug} />
                </Suspense>
              </div>
              {/* Như Mini App: Hỏi đáp đứng giữa Đánh giá và So sánh. Từ lg ô này chiếm cả hàng; lưới xếp dày nên So sánh vẫn lấp ô trống cạnh Đánh giá. */}
              <div className="min-w-0 empty:hidden lg:col-span-2">
                <PdpQa data={questions} productSlug={product.slug} productName={product.name} />
              </div>
              {hasCompare && (
                <div className="min-w-0">
                  <PdpCompare data={compare} />
                </div>
              )}
              {natureCompareShown(publicConfig?.pdpNatureCompareEnabled, product) && (
                <div className="min-w-0 lg:col-span-2">
                  <PdpNatureCompare />
                </div>
              )}
              <div className="min-w-0 lg:col-span-2">
                <PdpPromises
                  fulfillerKind={product.fulfiller?.kind}
                  initialConfig={publicConfig}
                  rows={
                    <>
                      {!retailOnly && <PdpGroupBuyRow productId={product.id} slug={product.slug} />}
                      <PdpContentKitRow slug={product.slug} />
                    </>
                  }
                >
                  <PdpChatButton productName={product.name} productSlug={product.slug} />
                </PdpPromises>
              </div>
              {/* Điện thoại: trang không đệm (ảnh tràn mép), nên dải gợi ý tự đệm 16px; các khối trên là dải trắng tự đệm. */}
              <div className="min-w-0 empty:hidden max-md:px-4 max-md:pb-6 lg:col-span-2">
                <PdpRails productId={product.id} slug={product.slug} brand={product.brand} initialRelated={related} />
              </div>
              {hasLinkHub && (
                <div className="min-w-0 lg:col-span-2">
                  <PdpLinkHub faq={linkFaq} category={linkCategory} refill={linkRefill} />
                </div>
              )}
            </div>
          }
        />
      </PdpAddOnScope>
      </PdpSelectionProvider>
      </FlashSalesSeed>

      {pdpJsonLd({ product, url: productUrl, policy: productPolicy, flash, now: generatedAt, faq: linkFaq, categoryTrail, questions, config: publicConfig }).map((ld, i) => (
        <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />
      ))}
    </main>
  );
}
