import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchGiftLanding } from '@tubutree/app-core/api/bundle';
import { fetchTetLanding, type TetLanding } from '@tubutree/app-core/api/campaign';
import { giftCombosProducts, giftCombosViews } from '@tubutree/app-core/commerce/gift-combos';
import { fetchTetGiftSets, tetGiftProducts } from '@tubutree/app-core/commerce/tet-gift-sets';
import { ApiUnavailableError } from '@/lib/api';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { PAGE_WIDE } from '@/lib/page-frame';
import { jsonLdScript } from '@/lib/product-seo';
import { browseCollectionJsonLd, withBrowseSocial } from '@/lib/seo/browse-structured-data';
import { TET_COPY, TET_GIFT_COPY } from '@/lib/tet-landing-copy';
import GiftCombosView from '../bo-qua-tang/gift-combos-view';
import { TetCountdown } from './tet-countdown';
import { TetCouponBanner } from './tet-coupon-banner';
import { TetGiftSetsView } from './tet-gift-sets-view';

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
  return withBrowseSocial(metaOf(t));
}

function metaOf(t: TetLanding): Metadata {
  const copy = t.giftSets ? TET_GIFT_COPY : TET_COPY;
  return { title: copy.metaTitle, description: copy.metaDescription, alternates: { canonical: PATH } };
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
  const tet = await loadTet();
  if (!tet) notFound();
  const giftSets = tet.giftSets ? await loadOrBuildGap(fetchTetGiftSets(createServerHttp())) : undefined;
  const initial = tet.giftSets ? undefined : await loadOrBuildGap(fetchGiftLanding(createServerHttp()));
  const fetchedAt = Date.now();
  const products = tet.giftSets ? tetGiftProducts(giftSets) : giftCombosProducts(giftCombosViews(initial, fetchedAt));
  const copy = tet.giftSets ? TET_GIFT_COPY : TET_COPY;
  const ld = browseCollectionJsonLd(metaOf(tet), [{ name: 'Trang chủ', href: '/' }, { name: TET_COPY.breadcrumb }], products);
  return (
    <main className={`${PAGE_WIDE} py-6`}>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />}
      <header>
        <h1 className="font-display text-2xl font-semibold text-forest-800">{copy.h1}</h1>
        <p className="mt-2 text-stone-700">{copy.sub}</p>
        {tet.giftSets && <p className="mt-1 text-sm text-stone-700">{TET_GIFT_COPY.priceNote}</p>}
      </header>
      {tet.countdownTo && (
        <div className="mt-4">
          <TetCountdown endsAt={tet.countdownTo} initialNowMs={fetchedAt} />
        </div>
      )}
      {tet.coupon && (
        <TetCouponBanner coupon={tet.coupon} />
      )}
      {tet.giftSets ? (
        <div className="mt-3">
          <TetGiftSetsView initial={giftSets} initialFetchedAt={fetchedAt} />
        </div>
      ) : (
        <div className="mt-6">
          <GiftCombosView initial={initial} initialFetchedAt={fetchedAt} bare />
        </div>
      )}
    </main>
  );
}
