'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueries, useQuery } from '@tanstack/react-query';
import { categoriesQuery } from '@tubutree/app-core/queries/catalog';
import { CategoryRow } from '@/components/home/category-row';
import { categoryEntries, entryHref } from '@/lib/browse-categories';
import { smartPush } from '@/lib/root-link-guard';
import { browseHref, EMPTY_SEARCH_STATE } from '@/lib/search-state';
import type { CampaignDetail } from '@tubutree/app-core/api/campaign';
import type { PageResponse, ProductCard } from '@tubutree/app-core/api/catalog';
import { campaignDateRange, campaignProductPages } from '@tubutree/app-core/commerce/campaign';
import { campaignVoucherViews } from '@tubutree/app-core/commerce/campaign-vouchers';
import type { VoucherView } from '@tubutree/app-core/commerce/voucher';
import { campaignProductsQuery } from '@tubutree/app-core/queries/campaign';
import { serverNow } from '@tubutree/app-core/server-clock';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { trackWebEvent } from '@/lib/analytics';
import { coreHttp } from '@/lib/core-http';
import { fallBackToOriginal, sizedImage } from '@/lib/image-src';
import { CAMPAIGN_HERO_SIZES } from '@/lib/image-sizes';
import { loadErrorText } from '@/lib/error-text';
import { useCouponUse } from '@/lib/use-coupon-use';
import { Button, ProductGrid, SectionHeader, Text, VoucherTicket } from '@/components/mini';
import { ScrollRow } from '@/components/mini/scroll-row';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';

const STALE_MS = 60_000;

function Products({ slug, initial }: { slug: string; initial?: PageResponse<ProductCard> | undefined }) {
  const [pages, setPages] = useState(1);
  const results = useQueries({
    queries: Array.from({ length: pages }, (_, i) => ({
      ...campaignProductsQuery(coreHttp, slug, i + 1),
      staleTime: STALE_MS,
      retry: false,
      // Trang 1 do server dựng sẵn (cùng khoá với lần tải của client): có ngay trong HTML đầu, không gọi lại.
      ...(i === 0 && initial ? { initialData: initial } : {}),
    })),
  });
  const view = useMemo(() => campaignProductPages(results.map((r) => r.data)), [results]);
  const first = results[0];
  const last = results[results.length - 1];
  if (first?.isPending) return <ProductGrid items={[]} variant="grid" loading />;
  if (first?.isError) return <ErrorState variant="inline" message={loadErrorText(first.error)} onRetry={() => first.refetch()} />;
  return (
    <>
      <ProductGrid items={view.items} variant="grid" />
      {last?.isError && <ErrorState variant="inline" message={loadErrorText(last.error)} onRetry={() => last.refetch()} />}
      {view.hasMore && !last?.isError && (
        <div className="mt-4">
          <Button variant="secondary" fullWidth loading={last?.isPending} onPress={() => setPages((n) => n + 1)}>
            {fillCopy('shop.loadMore')}
          </Button>
        </div>
      )}
    </>
  );
}

/** Chiến dịch chưa có món: dẫn khách sang nhóm hàng đang bán (cùng hàng danh mục của Trang chủ). */
function SellingCategories() {
  const router = useRouter();
  const q = useQuery({ ...categoriesQuery(coreHttp), staleTime: STALE_MS, retry: false });
  return (
    <CategoryRow
      entries={categoryEntries(q.data)}
      isLoading={q.isLoading}
      onSelect={(e) => smartPush(router, entryHref(e))}
      onSeeAll={() => smartPush(router, browseHref(EMPTY_SEARCH_STATE))}
    />
  );
}

/** Bề rộng ảnh đầu trang ở điện thoại lớn (khung ~430px); từ md là 192px (`w-48`). */
const HERO_MAX_WIDTH = 430;

/**
 * Thân trang một chiến dịch (banner bấm vào), bản web của `pages/campaign.tsx` ở Mini App: tên (h1 duy nhất), ảnh banner, phụ đề và thời gian, dòng mã
 * giảm giá bấm để chép (khách chưa đăng nhập cũng xem), rồi ngay lưới sản phẩm "Xem thêm" từng 20 món. Trang 1 của lưới do server dựng sẵn.
 * Từ md ảnh và mã nằm cùng một hàng.
 */
export function CampaignBody({ campaign: c, initialProducts }: { campaign: CampaignDetail; initialProducts?: PageResponse<ProductCard> | undefined }) {
  const { copy, notice } = useCouponUse();
  useEffect(() => {
    trackWebEvent('campaign_landing_view', { campaignId: c.id });
  }, [c.id]);
  const vouchers = useMemo(() => campaignVoucherViews(c.coupons, serverNow()), [c.coupons]);
  const range = campaignDateRange(c);
  const couponsLabel = fillCopy('campaign.sectionCoupons');
  const productsLabel = fillCopy('campaign.sectionProducts');
  const showProducts = c.productCount > 0;
  const hero = sizedImage(c.image ?? '', HERO_MAX_WIDTH, CAMPAIGN_HERO_SIZES, true, true);
  const ticket = (v: VoucherView) => <VoucherTicket voucher={v} variant="line" primary={{ label: fillCopy('campaign.copyCode'), onClick: () => void copy(v.code) }} />;
  return (
    <>
      <PageHeader title={c.title} backHref="/" backLabel={fillCopy('campaign.backHome')} />
      <div className="mt-2 flex flex-col gap-3">
        <div className="flex flex-col gap-3 empty:hidden md:flex-row md:items-center md:gap-6">
          {(c.image || c.subtitle || range) && (
            <div data-testid="campaign-intro" className="flex flex-col gap-2 md:min-w-0 md:flex-1 md:flex-row md:items-center md:gap-3">
              {c.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={hero.src}
                  srcSet={hero.srcSet}
                  sizes={hero.sizes}
                  onError={fallBackToOriginal(c.image)}
                  alt="" // trang trí: h1 ngay trên đã gọi tên
                  loading="eager"
                  fetchPriority="high"
                  decoding="async"
                  className="block w-full flex-none md:w-48"
                  style={{ aspectRatio: 'var(--banner-ratio)', objectFit: 'cover', borderRadius: 'var(--radius-media)' }}
                />
              )}
              <div className="min-w-0 md:flex-1">
                {c.subtitle && (
                  <Text variant="body-sm" tone="secondary" as="p" style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {c.subtitle}
                  </Text>
                )}
                {range && (
                  <Text variant="caption" tone="tertiary" as="p">
                    {range}
                  </Text>
                )}
              </div>
            </div>
          )}
          {vouchers.length > 0 && (
            <div className="min-w-0 md:flex-1">
              {/* Dòng mã đã tự nói nó là gì nên tiêu đề chỉ dành cho trình đọc màn hình. */}
              <h2 className="sr-only">{couponsLabel}</h2>
              {vouchers.length > 1 ? (
                <ScrollRow arrows label={couponsLabel} className="gap-2">
                  {vouchers.map((v) => (
                    <div key={v.code} className="max-w-[85%] flex-none">
                      {ticket(v)}
                    </div>
                  ))}
                </ScrollRow>
              ) : (
                <section aria-label={couponsLabel}>{ticket(vouchers[0]!)}</section>
              )}
              {notice && (
                <p role={notice.error ? 'alert' : 'status'} className={`mt-1.5 text-caption ${notice.error ? 'text-danger-fg' : 'text-stone-700'}`}>
                  {notice.code}: {notice.text}
                </p>
              )}
            </div>
          )}
        </div>
        {showProducts ? (
          <section aria-label={productsLabel}>
            <SectionHeader title={productsLabel} />
            <Products slug={c.slug} initial={initialProducts} />
          </section>
        ) : (
          <SellingCategories />
        )}
      </div>
    </>
  );
}
