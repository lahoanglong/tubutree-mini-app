import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fetchHolidayLanding, type HolidayLanding } from '@tubutree/app-core/api/campaign';
import { fetchProducts, type ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { FLOWER_OCCASIONS, FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH } from '@tubutree/app-core/flower-zone';
import { FOOD_GROUPS } from '@tubutree/app-core/zone-filters';
import { PRIORITY_CARDS, ProductCard } from '@/components/mini/product-card';
import { ApiUnavailableError, getFoodZonePage } from '@/lib/api';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { HOLIDAY_COPY, holidaySub } from '@/lib/holiday-landing-copy';
import { PAGE_WIDE } from '@/lib/page-frame';
import { jsonLdScript } from '@/lib/product-seo';
import { browseCollectionJsonLd, withBrowseSocial } from '@/lib/seo/browse-structured-data';
import { ui } from '@/lib/guest-ui';
import { TetCountdown } from '../tet/tet-countdown';
import { TetCouponBanner } from '../tet/tet-coupon-banner';

export const revalidate = 300;

const PATH = '/mua-le';
const SECTION_LIMIT = 8;
/** Thẻ dịp Noel của khu hoa (nhân viên gắn hàng loạt trong admin, hoặc importer gắn theo tên): sản phẩm có thẻ này mới lên khối hoa thông. */
const PINE_TAG = FLOWER_OCCASIONS.find((o) => o.key === 'noel')!.tag;
const PARTY_TAG = FOOD_GROUPS.find((g) => g.key === 'bua-an-gia-dinh')!.tag;

/**
 * Trang landing mùa lễ (r73), mặc định TẮT: cờ `campaign.holiday_landing_enabled` chưa bật thì trang là 404 và không có trong sitemap.
 * Chữ nằm ở lib/holiday-landing-copy.ts (bản nháp chờ chủ duyệt). API cũ chưa có endpoint (404) cũng coi như tắt.
 */
async function loadHoliday(): Promise<HolidayLanding | null> {
  try {
    const t = await fetchHolidayLanding(createServerHttp());
    return t.enabled ? t : null;
  } catch (e) {
    if (e instanceof ApiNotFoundError) return null;
    // `next build` thường chạy khi API chưa lên: dựng như đang tắt (404) rồi ISR 5 phút thay bản đúng, thay vì làm hỏng cả build.
    if (e instanceof ApiUnavailableError && process.env.NEXT_PHASE === 'phase-production-build') return null;
    throw e;
  }
}

/** Khối sản phẩm lỗi hay rỗng thì ẩn khối đó, không làm sập cả trang mùa lễ. */
const productsOf = (query: Record<string, string | number>): Promise<ProductCardData[]> =>
  fetchProducts(createServerHttp({ revalidate }), { ...query, limit: SECTION_LIMIT }).then((p) => p.data, () => []);

const descriptionOf = (t: HolidayLanding): string => (t.wheelEnabled === true ? HOLIDAY_COPY.metaDescription : HOLIDAY_COPY.metaDescriptionNoWheel);

export async function generateMetadata(): Promise<Metadata> {
  const t = await loadHoliday();
  if (!t) return { robots: { index: false, follow: false } };
  return withBrowseSocial({ title: HOLIDAY_COPY.metaTitle, description: descriptionOf(t), alternates: { canonical: PATH } });
}

function Shelf({ id, title, body, products, moreHref, moreLabel }: { id: string; title: string; body: string; products: ProductCardData[]; moreHref: string; moreLabel: string }) {
  if (products.length === 0) return null;
  return (
    <section data-testid={id} aria-labelledby={`${id}-h`} className="mt-8">
      <h2 id={`${id}-h`} className="font-display text-xl font-semibold text-forest-800">{title}</h2>
      <p className="mt-1 text-stone-700">{body}</p>
      <ul role="list" className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-4">
        {products.map((p, i) => (
          <li key={p.id} className="min-w-0">
            <ProductCard product={p} variant="grid" showWishlist={false} priority={id === 'holiday-pine' && i < PRIORITY_CARDS} shelf={id === 'holiday-pine' ? 'holidayPine' : 'holidayParty'} position={i + 1} />
          </li>
        ))}
      </ul>
      <Link href={moreHref} className="mt-3 inline-block text-sm font-medium text-forest-800 underline">{moreLabel}</Link>
    </section>
  );
}

export default async function HolidayPage() {
  const holiday = await loadHoliday();
  if (!holiday) notFound();
  const http = createServerHttp({ revalidate });
  const [config, foodZone] = await Promise.all([getPublicConfig(http).catch(() => undefined), getFoodZonePage()]);
  const [pine, party] = await Promise.all([
    config?.flowerZoneEnabled === true ? productsOf({ storefront: FLOWER_STOREFRONT_SLUG, q: PINE_TAG, inStock: 'true' }) : [],
    foodZone ? productsOf({ storefront: foodZone.slug, q: PARTY_TAG }) : [],
  ]);
  const wheel = holiday.wheelEnabled === true;
  const fetchedAt = Date.now();
  const meta: Metadata = { title: HOLIDAY_COPY.metaTitle, description: descriptionOf(holiday), alternates: { canonical: PATH } };
  const ld = browseCollectionJsonLd(meta, [{ name: 'Trang chủ', href: '/' }, { name: HOLIDAY_COPY.breadcrumb }], [...pine, ...party]);
  return (
    <main className={`${PAGE_WIDE} py-6`}>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />}
      <header>
        <h1 className="font-display text-2xl font-semibold text-forest-800">{HOLIDAY_COPY.h1}</h1>
        <p className="mt-2 text-stone-700">{holidaySub({ pine: pine.length > 0, wheel })}</p>
      </header>
      {holiday.coupon && holiday.countdownTo && (
        <div className="mt-4">
          <TetCountdown endsAt={holiday.countdownTo} initialNowMs={fetchedAt} />
        </div>
      )}
      {holiday.coupon && <TetCouponBanner coupon={holiday.coupon} />}
      {wheel && (
        <section data-testid="holiday-wheel" aria-labelledby="holiday-wheel-h" className="mt-6 rounded-card border border-forest-200 bg-forest-50 p-4">
          <h2 id="holiday-wheel-h" className="font-display text-xl font-semibold text-forest-800">{HOLIDAY_COPY.wheel.title}</h2>
          <p className="mt-1 text-stone-700">{HOLIDAY_COPY.wheel.body}</p>
          <Link href="/vuon-xanh?tab=games#game-wheel" className={`${ui.btnPrimary} mt-3 inline-block w-full text-center md:w-auto`}>{HOLIDAY_COPY.wheel.cta}</Link>
        </section>
      )}
      <Shelf id="holiday-pine" title={HOLIDAY_COPY.pine.title} body={HOLIDAY_COPY.pine.body} products={pine} moreHref={FLOWER_ZONE_PATH} moreLabel={HOLIDAY_COPY.pine.more} />
      <Shelf id="holiday-party" title={HOLIDAY_COPY.party.title} body={HOLIDAY_COPY.party.body} products={party} moreHref="/thuc-pham" moreLabel={HOLIDAY_COPY.party.more} />
    </main>
  );
}
