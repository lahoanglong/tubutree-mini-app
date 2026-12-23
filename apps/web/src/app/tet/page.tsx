import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchGiftLanding, type GiftLanding } from '@tubutree/app-core/api/bundle';
import { fetchTetLanding, type TetLanding } from '@tubutree/app-core/api/campaign';
import { giftCombosProducts, giftCombosViews } from '@tubutree/app-core/commerce/gift-combos';
import { ArticleCard } from '@/components/articles/article-card';
import { SectionHeader } from '@/components/mini';
import { ApiUnavailableError } from '@/lib/api';
import { loadTetArticles } from '@/lib/article-tet-combos';
import { GUIDE_PATH } from '@/lib/articles';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { PAGE_WIDE } from '@/lib/page-frame';
import { jsonLdScript } from '@/lib/product-seo';
import { browseCollectionJsonLd, withBrowseSocial } from '@/lib/seo/browse-structured-data';
import { TET_COPY, tetCountdownLead } from '@/lib/tet-landing-copy';
import GiftCombosView from '../bo-qua-tang/gift-combos-view';
import { TetCountdown } from './tet-countdown';
import { TetCouponBanner } from './tet-coupon-banner';
import { TetOrderBy } from './tet-order-by';

export const revalidate = 300;

const PATH = '/tet';

/**
 * Trang landing Tết (tubu-w99), mặc định TẮT: cờ `campaign.tet_landing_enabled` chưa bật thì trang là 404 và không có trong sitemap.
 * Chữ nằm ở lib/tet-landing-copy.ts (bản nháp chờ chủ duyệt). API cũ chưa có endpoint (404) cũng coi như tắt.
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

export async function generateMetadata(): Promise<Metadata> {
  const t = await loadTet();
  if (!t) return { robots: { index: false, follow: false } };
  return withBrowseSocial({ title: TET_COPY.metaTitle, description: TET_COPY.metaDescription, alternates: { canonical: PATH } });
}

export default async function TetPage() {
  const tet = await loadTet();
  if (!tet) notFound();
  const articlesPromise = loadTetArticles(createServerHttp());
  let initial: GiftLanding | undefined;
  try {
    initial = await fetchGiftLanding(createServerHttp());
  } catch (e) {
    if (process.env.NEXT_PHASE !== 'phase-production-build') throw e;
  }
  const articles = await articlesPromise;
  const fetchedAt = Date.now();
  const views = giftCombosViews(initial, fetchedAt);
  const products = giftCombosProducts(views);
  const meta: Metadata = { title: TET_COPY.metaTitle, description: TET_COPY.metaDescription, alternates: { canonical: PATH } };
  const ld = browseCollectionJsonLd(meta, [{ name: 'Trang chủ', href: '/' }, { name: TET_COPY.breadcrumb }], products);
  return (
    <main className={`${PAGE_WIDE} py-6`}>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />}
      <header>
        <h1 className="font-display text-2xl font-semibold text-forest-800">{TET_COPY.h1}</h1>
        <p className="mt-2 text-stone-700">{views.length > 0 ? TET_COPY.sub : TET_COPY.subNoCombo}</p>
        {tet.orderBy && <TetOrderBy orderBy={tet.orderBy} />}
      </header>
      {tet.countdownTo && (
        <div className="mt-4">
          <TetCountdown endsAt={tet.countdownTo} initialNowMs={fetchedAt} lead={tetCountdownLead(tet.countdownTo)} />
        </div>
      )}
      {tet.coupon && (
        <TetCouponBanner coupon={tet.coupon} />
      )}
      <div className="mt-6">
        <GiftCombosView initial={initial} initialFetchedAt={fetchedAt} bare filters />
      </div>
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
