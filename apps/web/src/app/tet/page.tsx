import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchGiftLanding } from '@tubutree/app-core/api/bundle';
import { fetchTetLanding, type TetLanding } from '@tubutree/app-core/api/campaign';
import { giftCombosProducts, giftCombosViews } from '@tubutree/app-core/commerce/gift-combos';
import { fetchTetGiftSets, tetGiftProducts, type TetGiftSets } from '@tubutree/app-core/commerce/tet-gift-sets';
import { ArticleCard } from '@/components/articles/article-card';
import { SectionHeader } from '@/components/mini';
import { ApiUnavailableError } from '@/lib/api';
import { loadTetArticles } from '@/lib/article-tet-combos';
import { GUIDE_PATH } from '@/lib/articles';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { PAGE_WIDE } from '@/lib/page-frame';
import { jsonLdScript } from '@/lib/product-seo';
import { browseCollectionJsonLd, withBrowseSocial } from '@/lib/seo/browse-structured-data';
import { TET_COPY, TET_EVE, TET_GIFT_COPY, TET_OFFERS_ON, tetCountdownLead } from '@/lib/tet-landing-copy';
import { serverOrderingPaused } from '@/lib/server-ordering-paused';
import GiftCombosView from '../bo-qua-tang/gift-combos-view';
import { TetCountdown } from './tet-countdown';
import { TetCouponBanner } from './tet-coupon-banner';
import { TetGiftSetsView } from './tet-gift-sets-view';
import { TetOrderBy } from './tet-order-by';

export const revalidate = 300;

const PATH = '/tet';

/**
 * Trang landing Tết (tubu-w99), mặc định TẮT: cờ `campaign.tet_landing_enabled` chưa bật thì trang là 404 và không có trong sitemap.
 * Chữ nằm ở lib/tet-landing-copy.ts. API cũ chưa có endpoint (404) cũng coi như tắt.
 */
async function loadTet(): Promise<TetLanding | null> {
  try {
    const t = await fetchTetLanding(createServerHttp());
    return t.enabled ? t : null;
  } catch (e) {
    if (e instanceof ApiNotFoundError) return null;
    // `next build` thường chạy khi API chưa lên: dựng như đang tắt (404) rồi ISR 5 phút thay bản đúng, thay vì làm hỏng cả build.
    if (e instanceof ApiUnavailableError && process.env.NEXT_PHASE === 'phase-production-build') return null;
    throw e;
  }
}

/** Trang kèm kệ bộ quà. Máy chủ ẩn kệ (kho còn quá ít món) thì trang và metadata vẽ như chưa bật bộ quà. */
async function loadTetWithShelf(): Promise<{ tet: TetLanding; giftSets?: TetGiftSets } | null> {
  const tet = await loadTet();
  if (!tet?.giftSets) return tet && { tet };
  const giftSets = await loadOrBuildGap(fetchTetGiftSets(createServerHttp()));
  return giftSets?.enabled === false ? { tet: { ...tet, giftSets: undefined } } : { tet, giftSets };
}

export async function generateMetadata(): Promise<Metadata> {
  const loaded = await loadTetWithShelf();
  if (!loaded) return { robots: { index: false, follow: false } };
  return withBrowseSocial(metaOf(loaded.tet, await serverOrderingPaused()));
}

/** Tạm ngưng đặt hàng: cắt vế mời thêm vào giỏ, phần còn lại giữ nguyên chữ. */
const noCart = (text: string, paused: boolean) => (paused ? text.replace(/, (?:thêm vào giỏ một chạm|bấm một lần là cả bộ vào giỏ|thêm cả bộ một lần)/, '') : text);

function metaOf(t: TetLanding, paused: boolean): Metadata {
  const plain = { metaTitle: TET_COPY.h1, metaDescription: TET_COPY.subNoCombo };
  const copy = t.giftSets ? TET_GIFT_COPY : TET_OFFERS_ON ? TET_COPY : plain;
  return { title: copy.metaTitle, description: noCart(copy.metaDescription, paused), alternates: { canonical: PATH } };
}

/** Lúc chạy: ném để Next giữ bản đã dựng. `next build` thường chạy khi API chưa lên: dựng không dữ liệu, view tự tải phía trình duyệt. */
async function loadOrBuildGap<T>(load: Promise<T>): Promise<T | undefined> {
  try {
    return await load;
  } catch (e) {
    if (process.env.NEXT_PHASE !== 'phase-production-build') throw e;
    return undefined;
  }
}

export default async function TetPage() {
  const loaded = await loadTetWithShelf();
  if (!loaded) notFound();
  const { tet, giftSets } = loaded;
  const showCombos = TET_OFFERS_ON && !tet.giftSets;
  const showCountdown = TET_OFFERS_ON || tet.countdownTo === TET_EVE;
  const [initial, articles, paused] = await Promise.all([
    showCombos ? loadOrBuildGap(fetchGiftLanding(createServerHttp())) : undefined,
    loadTetArticles(createServerHttp()),
    serverOrderingPaused(),
  ]);
  const fetchedAt = Date.now();
  const views = giftCombosViews(initial, fetchedAt);
  const products = tet.giftSets ? tetGiftProducts(giftSets) : giftCombosProducts(views);
  const comboSub = views.length > 0 ? TET_COPY.sub : TET_COPY.subNoCombo;
  const ld = browseCollectionJsonLd(metaOf(tet, paused),[{ name: 'Trang chủ', href: '/' }, { name: TET_COPY.breadcrumb }], products);
  return (
    <main className={`${PAGE_WIDE} py-6`}>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />}
      <header>
        <h1 className="font-display text-2xl font-semibold text-forest-800">{tet.giftSets ? TET_GIFT_COPY.h1 : TET_COPY.h1}</h1>
        <p className="mt-2 text-stone-700">{noCart(tet.giftSets ? TET_GIFT_COPY.sub : comboSub, paused)}</p>
        {tet.giftSets && <p className="mt-1 text-sm text-stone-700">{TET_GIFT_COPY.priceNote}</p>}
        {tet.orderBy && !paused && <TetOrderBy orderBy={tet.orderBy} />}
      </header>
      {showCountdown && tet.countdownTo && (
        <div className="mt-4">
          <TetCountdown endsAt={tet.countdownTo} initialNowMs={fetchedAt} lead={tetCountdownLead(tet.countdownTo)} />
        </div>
      )}
      {TET_OFFERS_ON && tet.coupon && (
        <TetCouponBanner coupon={tet.coupon} />
      )}
      {tet.giftSets && (
        <div className="mt-3">
          <TetGiftSetsView initial={giftSets} initialFetchedAt={fetchedAt} />
        </div>
      )}
      {showCombos && (
        <div className="mt-6">
          <GiftCombosView initial={initial} initialFetchedAt={fetchedAt} bare filters />
        </div>
      )}
      {articles.length > 0 && (
        <section aria-labelledby="tet-articles-title" className="mt-8" data-testid="tet-articles">
          <SectionHeader id="tet-articles-title" title={TET_COPY.articlesTitle} as="h2" action={{ to: GUIDE_PATH }} />
          <ul role="list" className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {articles.map((a) => (
              <li key={a.slug}>
                <ArticleCard article={a} compact />
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
