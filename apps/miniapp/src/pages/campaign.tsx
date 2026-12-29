import { useEffect, useMemo, useState } from 'react';
import { Page, useNavigate, useParams } from 'zmp-ui';
import { useQueries, useQuery } from '@tanstack/react-query';
import { campaignDateRange, campaignProductPages } from '@tubutree/app-core/commerce/campaign';
import { campaignVoucherViews } from '@tubutree/app-core/commerce/campaign-vouchers';
import type { VoucherView } from '@tubutree/app-core/commerce/voucher';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { campaignProductsQuery, campaignQuery } from '@tubutree/app-core/queries/campaign';
import { coreHttp } from '../services/core-http';
import { getLoadErrorMessage, isNotFoundError } from '../services/api';
import { useSmartNavigate } from '../lib/smart-nav';
import { trackEvent } from '../services/analytics';
import { useCouponUse } from '../hooks/use-coupon-use';
import { useCategories } from '../hooks/use-categories';
import { CategoryRow } from '../components/home/category-row';
import { serverNow } from '../utils/server-clock';
import { Button } from '../components/ui/button';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { PageHeader } from '../components/ui/page-header';
import { ProductGrid } from '../components/ui/product-grid';
import { ScrollRow } from '../components/ui/scroll-row';
import { SectionHeader } from '../components/ui/section-header';
import { Skeleton } from '../components/ui/skeleton';
import { SR_ONLY } from '../components/ui/sr-only';
import { Text } from '../components/ui/text';
import { VoucherTicket } from '../components/ui/voucher-ticket';

/** Tiêu đề khi chưa có tên chương trình (đang tải, lỗi); tải xong thì tên chương trình là h1 duy nhất của trang. */
const PAGE_TITLE = 'Chương trình';
const STALE_MS = 60_000;

function Products({ slug }: { slug: string }) {
  const [pages, setPages] = useState(1);
  const results = useQueries({
    queries: Array.from({ length: pages }, (_, i) => ({ ...campaignProductsQuery(coreHttp, slug, i + 1), staleTime: STALE_MS })),
  });
  const view = useMemo(() => campaignProductPages(results.map((r) => r.data)), [results]);
  const last = results[results.length - 1];
  const first = results[0];
  if (first?.isPending) return <ProductGrid items={[]} variant="grid" loading />;
  if (first?.isError) return <ErrorState variant="inline" message={getLoadErrorMessage(first.error)} onRetry={() => first.refetch()} retrying={first.isFetching} />;
  return (
    <>
      <ProductGrid items={view.items} variant="grid" listSource="campaign" />
      {last?.isError && <ErrorState variant="inline" message={getLoadErrorMessage(last.error)} onRetry={() => last.refetch()} retrying={last.isFetching} />}
      {view.hasMore && !last?.isError && (
        <div style={{ marginTop: 16 }}>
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
  const goSmart = useSmartNavigate();
  const { entries, isLoading, placeholderCount } = useCategories();
  return (
    // Hàng danh mục tự đệm 16px như ở Trang chủ, nên tràn ra khỏi lề của cột.
    <div className="tubu-bleed">
      <CategoryRow
        entries={entries}
        isLoading={isLoading}
        placeholderCount={placeholderCount}
        onSelect={(e) => goSmart(`/browse?${e.kind === 'category' ? 'category' : 'segment'}=${encodeURIComponent(e.key)}`)}
        onSeeAll={() => goSmart('/browse')}
      />
    </div>
  );
}

/**
 * Trang một chiến dịch (banner bấm vào): tên, ảnh banner rộng hết cột, phụ đề và thời gian, dòng mã giảm giá bấm để chép (khách chưa đăng nhập cũng xem), rồi
 * ngay lưới sản phẩm "Xem thêm" từng 20 món. Chiến dịch hết hạn, chưa mở hay không có đều 404 như nhau nên cùng một màn "đã kết thúc" kèm đường về Trang chủ.
 */
export default function CampaignPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { copy } = useCouponUse();
  const [brokenImage, setBrokenImage] = useState<string | null>(null);
  const q = useQuery({ ...campaignQuery(coreHttp, slug), staleTime: STALE_MS });
  const c = q.data;
  const campaignId = c?.id;
  useEffect(() => {
    if (campaignId) trackEvent('campaign_landing_view', 'miniapp', { campaignId });
  }, [campaignId]);
  const vouchers = useMemo(() => (c ? campaignVoucherViews(c.coupons, serverNow()) : []), [c]);

  if (!c) {
    return (
      <Page style={{ background: 'var(--color-bg-canvas)' }}>
        <PageHeader title={PAGE_TITLE} />
        {q.isLoading ? (
          <div data-testid="campaign-loading" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width="100%" height="auto" radius="var(--radius-media)" style={{ aspectRatio: 'var(--banner-ratio)' }} />
            <ProductGrid items={[]} variant="grid" loading />
          </div>
        ) : (
          <div style={{ padding: 24 }}>
            {isNotFoundError(q.error) ? (
              <EmptyState
                art="search"
                heading={fillCopy('campaign.endedTitle')}
                body={fillCopy('campaign.endedBody')}
                ctaLabel={fillCopy('campaign.backHome')}
                onCta={() => navigate('/', { replace: true })}
              />
            ) : (
              <ErrorState message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />
            )}
          </div>
        )}
      </Page>
    );
  }

  const range = campaignDateRange(c);
  const couponsLabel = fillCopy('campaign.sectionCoupons');
  const productsLabel = fillCopy('campaign.sectionProducts');
  const showProducts = c.productCount > 0;
  // Ảnh hỏng thì bỏ hẳn thay vì ẩn: ẩn đi vẫn để lại khoảng trống.
  const image = c.image === brokenImage ? null : c.image;
  const ticket = (v: VoucherView) => <VoucherTicket voucher={v} variant="line" primary={{ label: fillCopy('campaign.copyCode'), onClick: () => void copy(v.code) }} />;
  return (
    <Page style={{ background: 'var(--color-bg-canvas)', paddingBottom: 32 }}>
      <PageHeader title={c.title} />
      <div style={{ padding: 'var(--space-stack-sm) var(--p-space-5) 0', display: 'flex', flexDirection: 'column', gap: 'var(--p-space-4)' }}>
        {(image || c.subtitle || range) && (
          <div data-testid="campaign-intro" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-sm)' }}>
            {image && (
              <img
                src={image}
                alt=""
                loading="eager"
                decoding="async"
                style={{ display: 'block', width: '100%',aspectRatio: 'var(--banner-ratio)', objectFit: 'cover', borderRadius: 'var(--radius-media)' }}
                onError={() => setBrokenImage(c.image)}
              />
            )}
            <div style={{ minWidth: 0 }}>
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
          <div style={{ minWidth: 0 }}>
            {/* Dòng mã đã tự nói nó là gì nên tiêu đề chỉ dành cho trình đọc màn hình. */}
            <h2 style={SR_ONLY}>{couponsLabel}</h2>
            {vouchers.length > 1 ? (
              <ScrollRow label={couponsLabel} style={{ gap: 'var(--space-inline-sm)' }}>
                {vouchers.map((v) => (
                  <div key={v.code} style={{ flex: '0 0 auto', maxWidth: '85%' }}>
                    {ticket(v)}
                  </div>
                ))}
              </ScrollRow>
            ) : (
              <section aria-label={couponsLabel}>{ticket(vouchers[0]!)}</section>
            )}
          </div>
        )}
        {showProducts ? (
          <section aria-label={productsLabel}>
            <SectionHeader title={productsLabel} />
            <Products slug={slug} />
          </section>
        ) : (
          <SellingCategories />
        )}
      </div>
    </Page>
  );
}
