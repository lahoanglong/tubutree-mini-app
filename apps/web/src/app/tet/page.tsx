import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchGiftLanding, type GiftLanding } from '@tubutree/app-core/api/bundle';
import { fetchTetLanding, type TetLanding } from '@tubutree/app-core/api/campaign';
import { giftCombosProducts, giftCombosViews } from '@tubutree/app-core/commerce/gift-combos';
import { ApiUnavailableError } from '@/lib/api';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { PAGE_WIDE } from '@/lib/page-frame';
import { jsonLdScript } from '@/lib/product-seo';
import { browseCollectionJsonLd, withBrowseSocial } from '@/lib/seo/browse-structured-data';
import { TET_COPY } from '@/lib/tet-landing-copy';
import GiftCombosView from '../bo-qua-tang/gift-combos-view';
import { TetCountdown } from './tet-countdown';
import { TetCouponBanner } from './tet-coupon-banner';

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
  let initial: GiftLanding | undefined;
  try {
    initial = await fetchGiftLanding(createServerHttp());
  } catch (e) {
    if (process.env.NEXT_PHASE !== 'phase-production-build') throw e;
  }
  const fetchedAt = Date.now();
  const products = giftCombosProducts(giftCombosViews(initial, fetchedAt));
  const meta: Metadata = { title: TET_COPY.metaTitle, description: TET_COPY.metaDescription, alternates: { canonical: PATH } };
  const ld = browseCollectionJsonLd(meta, [{ name: 'Trang chủ', href: '/' }, { name: TET_COPY.breadcrumb }], products);
  return (
    <main className={`${PAGE_WIDE} py-6`}>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />}
      <header>
        <h1 className="font-display text-2xl font-semibold text-forest-800">{TET_COPY.h1}</h1>
        <p className="mt-2 text-stone-700">{TET_COPY.sub}</p>
      </header>
      {tet.countdownTo && (
        <div className="mt-4">
          <TetCountdown endsAt={tet.countdownTo} initialNowMs={fetchedAt} />
        </div>
      )}
      {tet.coupon && (
        <div className="mt-4">
          <TetCouponBanner coupon={tet.coupon} />
        </div>
      )}
      <div className="mt-6">
        <GiftCombosView initial={initial} initialFetchedAt={fetchedAt} bare />
      </div>
    </main>
  );
}
