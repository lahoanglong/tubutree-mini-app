import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { FLOWER_BADGE_TEXT, FLOWER_OCCASIONS, FLOWER_ZONE_PATH, type FlowerOccasionKey } from '@tubutree/app-core/flower-zone';
import { collectionPageJsonLd, FLOWER_PRICE_BANDS, flowerFilterHref } from '@tubutree/app-core/zone-filters';
import { zoneTabsOf } from '@tubutree/app-core/zone-switcher';
import { FlowerPartnerBadge } from '@/components/flower/flower-partner-badge';
import { FlowerTop } from '@/components/flower/flower-top';
import { ZoneSwitcher } from '@/components/zones/zone-switcher';
import { createServerHttp } from '@/lib/core-http-server';
import { OCCASION_COPY, occasionFaq, priceRangeText } from '@/lib/flower-occasion-copy';
import { cardPrice, flowerOccasionOf, flowerOccasionPages, flowerOccasionPath, loadFlowerOccasion, priceRange } from '@/lib/flower-occasions';
import { faqPageJsonLd, staticPageMetadata } from '@/lib/page-seo';
import { jsonLdScript } from '@/lib/product-seo';
import { SITE_URL } from '@/lib/site';
import { FLOWER_PAGE_SIZE } from '@/lib/zone-paging';
import { FlowerGrid } from '../flower-grid';
import { OrderingPausedNotice } from '@/components/ordering-pause';

export const revalidate = 300;

// Trang đầu tiên của mỗi dịp dựng khi có người vào rồi giữ theo revalidate; lúc build API thường chưa lên.
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ dip: string }> };

/** Dùng chung cho metadata và trang trong một lượt dựng. */
const load = cache((key: FlowerOccasionKey) => loadFlowerOccasion(createServerHttp({ revalidate }), key));

const seoOf = (key: FlowerOccasionKey, products: readonly ProductCard[], paused: boolean) => {
  const copy = paused ? { ...OCCASION_COPY[key], ...OCCASION_COPY[key].paused } : OCCASION_COPY[key];
  const price = priceRangeText(priceRange(products));
  return { path: flowerOccasionPath(key), title: copy.title, description: price ? `${copy.description} ${price}.` : copy.description, price };
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const key = flowerOccasionOf((await params).dip);
  const data = key && (await load(key));
  return key && data ? staticPageMetadata(seoOf(key, data.products, data.config.orderingPaused === true)) : { title: 'Hoa tươi', robots: { index: false, follow: true } };
}

export default async function FlowerOccasionPage({ params }: Props) {
  const key = flowerOccasionOf((await params).dip);
  if (!key) notFound();
  const data = await load(key);
  if (!data) notFound();
  const { config, products } = data;
  const copy = OCCASION_COPY[key];
  const shown = products.slice(0, FLOWER_PAGE_SIZE);
  const paused = config.orderingPaused === true;
  const seo = seoOf(key, products, paused);
  // Hai câu đầu tả cách đặt hàng (giờ chốt, viết thiệp khi đặt) nên tạm ngưng thì chỉ còn câu phạm vi giao.
  const faq = occasionFaq(copy).slice(paused ? 2 : 0);
  // Trang chia buồn không có chip giá: chip dẫn về trang lọc chung, nơi có lời chúc và dòng hoả tốc.
  const bands = copy.solemn ? [] : FLOWER_PRICE_BANDS.filter((b) => products.some((p) => cardPrice(p) >= (b.minPrice ?? 0) && cardPrice(p) <= (b.maxPrice ?? Infinity)));
  // Trang chia buồn không mời dịp khác, các trang còn lại không dẫn sang chia buồn. Hàng chip này là phụ: đếm lỗi thì ẩn, không làm hỏng trang.
  const pages = copy.solemn ? [] : await flowerOccasionPages(createServerHttp({ revalidate })).catch(() => []);
  const others = FLOWER_OCCASIONS.filter((o) => o.key !== key && pages.includes(o.key) && !OCCASION_COPY[o.key].solemn);
  const ld = collectionPageJsonLd({ siteUrl: SITE_URL, path: seo.path, name: copy.h1, description: seo.description, products: shown });
  return (
    <div className={`fz-root${copy.solemn ? ' fz-solemn' : ''}`} data-testid="flower-occasion">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />
      {!paused && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(faqPageJsonLd(faq)) }} />}
      <div className="fz-wrap">
        <FlowerTop title={copy.h1} count={`${products.length} mẫu`} config={config} solemn={copy.solemn === true} />

        {(bands.length > 0 || others.length > 0) && (
          <section className="fz-filters" aria-label="Lọc hoa">
            <div className="fz-filters-scroll">
              {bands.length > 0 && (
                <nav aria-label="Tầm giá">
                  <ul>
                    {bands.map((b) => (
                      <li key={b.key}>
                        <Link href={flowerFilterHref(FLOWER_ZONE_PATH, { occasion: key, band: b.key, kind: null })} className="fz-filter-chip" prefetch={false}>{b.label}</Link>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}
              {others.length > 0 && (
                <nav aria-label="Dịp khác">
                  <ul>
                    {others.map((o) => (
                      <li key={o.key}>
                        <Link href={flowerOccasionPath(o.key)} className="fz-filter-chip" prefetch={false}>{o.label}</Link>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}
            </div>
          </section>
        )}

        <h2 className="sr-only">Chọn mẫu hoa</h2>
        <FlowerGrid products={shown} />
        {products.length > shown.length && (
          <p className="fz-more">
            <Link href={`${flowerFilterHref(FLOWER_ZONE_PATH, { occasion: key, band: null, kind: null })}&trang=2`} prefetch={false}>Xem thêm mẫu</Link>
          </p>
        )}

        <section className="fz-story" aria-label={copy.h1}>
          {paused ? <OrderingPausedNotice /> : <p className="fz-lede">{copy.intro}</p>}
          {seo.price && <p className="fz-range" data-testid="occasion-price">{seo.price}</p>}
          <FlowerPartnerBadge />
        </section>

        <section className="fz-faq" aria-labelledby="occasion-faq-h" data-testid="occasion-faq">
          <h2 id="occasion-faq-h">Câu hỏi thường gặp</h2>
          {faq.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </section>

        <div className="fz-zones">
          <ZoneSwitcher tabs={zoneTabsOf(config)} current="flower" tone="floral" />
        </div>
        <footer className="fz-foot">{FLOWER_BADGE_TEXT}. Đơn hoa do tiệm hoa chuẩn bị và giao; Tubu Tree thu tiền và hỗ trợ sau bán.</footer>
      </div>
    </div>
  );
}
