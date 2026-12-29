import { useEffect, useMemo, useState } from 'react';
import { Page, useNavigate, useParams } from 'zmp-ui';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, Share2 } from 'lucide-react';
import { isReadLater, toggleReadLater } from '@tubutree/app-core/guide/read-later';
import { parseArticleHtml } from '@tubutree/shared-types';
import { articleCoverUrl, articleShopProducts } from '@tubutree/app-core/api/articles';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { productTokenSlugs } from '@tubutree/app-core/content/article-product-tokens';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { articleProductsQuery, articleQuery } from '@tubutree/app-core/queries/articles';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '../services/core-http';
import { trackContent } from '../services/content-tracker';
import { getLoadErrorMessage, isNotFoundError } from '../services/api';
import { GuideFaq } from '../components/guides/guide-faq';
import { MiniArticleBody } from '../components/guides/mini-article-body';
import { useShareWithFallback } from '../components/share-sheet';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { IconButton } from '../components/ui/icon-button';
import { PageHeader } from '../components/ui/page-header';
import { SectionHeader } from '../components/ui/section-header';
import { Skeleton } from '../components/ui/skeleton';
import { Heading, Text } from '../components/ui/text';
import { haptic } from '../utils/haptic';
import { browserStorage } from '../utils/browser-storage';
import { formatDate } from '../utils/format';
import { ProductCard } from '../components/ui/product-card';
import { miniAppLink } from '../utils/miniapp-link';
import '../css/guides.css';

const STALE_MS = 5 * 60_000;

/** Đọc một bài Cẩm nang. Bài nháp, đã gỡ hay không có đều 404 như nhau: màn "không tìm thấy" kèm đường về danh sách. */
export default function GuideArticlePage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const share = useShareWithFallback();
  const [saved, setSaved] = useState(false);
  const q = useQuery({ ...articleQuery(coreHttp, slug), staleTime: STALE_MS });
  const a = q.data;
  // Mở bằng slug cũ của bài đã gộp thì API trả bài đích: phần lưu đọc sau theo slug của bài đang hiện.
  const shownSlug = a?.slug ?? slug;
  useEffect(() => setSaved(isReadLater(shownSlug, browserStorage())), [shownSlug]);
  const nodes = useMemo(() => (a ? parseArticleHtml(a.bodyHtml) : []), [a]);
  const tokenSlugs = useMemo(() => productTokenSlugs(nodes), [nodes]);
  const productsQ = useQuery({ ...articleProductsQuery(coreHttp, tokenSlugs), enabled: tokenSlugs.length > 0, staleTime: 60_000 });
  // Sản phẩm gắn kèm bài về cùng bài nên có ngay; kết quả theo slug (giá, còn hàng hiện hành) ghi đè khi về.
  const products = useMemo(() => {
    const map = new Map<string, ProductCardData>();
    for (const p of a?.products ?? []) map.set(p.slug, p);
    for (const p of productsQ.data ?? []) map.set(p.slug, p);
    return map;
  }, [a, productsQ.data]);
  const viewedSlug = a?.slug;
  useEffect(() => {
    if (viewedSlug) trackContent({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: viewedSlug });
  }, [viewedSlug]);

  if (!a) {
    return (
      <Page className="tubu-guide-page">
        <PageHeader title={fillCopy('guide.title')} />
        {q.isLoading ? (
          <div className="tubu-guide-main" data-testid="guide-article-loading" aria-hidden>
            <Skeleton height="auto" radius="var(--radius-media)" style={{ aspectRatio: '16 / 9' }} />
            <Skeleton width="60%" height={14} />
            <Skeleton height={14} />
            <Skeleton height={14} />
            <Skeleton width="80%" height={14} />
          </div>
        ) : (
          <div className="tubu-guide-main">
            {isNotFoundError(q.error) ? (
              <EmptyState
                art="search"
                heading={fillCopy('guide.notFound')}
                body={fillCopy('guide.notFoundBody')}
                ctaLabel={fillCopy('guide.backList')}
                onCta={() => navigate('/guides', { replace: true })}
              />
            ) : (
              <ErrorState message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />
            )}
          </div>
        )}
      </Page>
    );
  }

  const cover = articleCoverUrl(a);
  const faq = a.faq ?? [];
  const sources = a.sources ?? [];
  const expert = a.expertName ? (a.expertTitle ? `${a.expertName}, ${a.expertTitle}` : a.expertName) : null;
  // Món do máy chủ gợi ý theo từ khoá (biên tập chưa gắn) không được gọi là "Mua chính hãng".
  const isSuggested = a.products.length === 0 && (a.suggestedProducts?.length ?? 0) > 0;
  const shopTitle = isSuggested ? fillCopy('guide.suggestedTitle') : fillCopy('guide.shopTitle');
  const shopProducts = articleShopProducts(isSuggested ? (a.suggestedProducts ?? []) : a.products, tokenSlugs);
  const dateLine = fillCopy('guide.updated', { date: formatDate(a.updatedAt) });
  const bylineLine = a.bylineName ? `${a.bylineName} · ${dateLine}` : dateLine;
  const onOpenProduct = (p: ProductCardData) => trackContent({ kind: 'PRODUCT_TAP', contentType: 'ARTICLE', contentId: a.slug, productId: p.id });
  const onSave = () => {
    haptic('light');
    setSaved(toggleReadLater({ slug: a.slug, title: a.title }, Date.now(), browserStorage()).some((e) => e.slug === a.slug));
  };
  const onShare = () => {
    haptic('light');
    const path = `/guides/${encodeURIComponent(a.slug)}`;
    void share({ title: a.title, description: a.description, ...(cover ? { thumbnail: cover } : {}), path }, miniAppLink(path));
  };

  return (
    <Page className="tubu-guide-page">
      <PageHeader title={fillCopy('guide.title')} titleAs="p" />
      <article className="tubu-guide-main">
        <Heading variant="title-lg" as="h1">
          {a.title}
        </Heading>
        {cover && <img className="tubu-guide-cover" src={cover} alt={a.coverAlt ?? ''} decoding="async" onError={hideBrokenImage} />}
        {/* Nút nằm trong thân bài như web: để trên thanh đầu thì tên bài chỉ còn nửa bề ngang, bị cắt mất phần sau. */}
        <div className="tubu-guide-meta">
          <div className="tubu-guide-byline">
            <Text variant="caption" tone="tertiary" as="span" numeric>
              {bylineLine}
            </Text>
            {expert && (
              <Text variant="caption" tone="tertiary" as="span">
                {expert}
              </Text>
            )}
          </div>
          <div className="tubu-guide-tools">
            <IconButton icon={Bookmark} label={saved ? fillCopy('guide.saved') : fillCopy('guide.saveLater')} onPress={onSave} />
            <IconButton icon={Share2} label={fillCopy('guide.share')} onPress={onShare} />
          </div>
        </div>
        <MiniArticleBody nodes={nodes} products={products} attached={a.products} onOpenPath={(path) => navigate(path)} onOpenProduct={onOpenProduct} />
        {faq.length > 0 && (
          <section className="tubu-guide-section" aria-labelledby="guide-faq-title">
            <SectionHeader id="guide-faq-title" title={fillCopy('guide.faqTitle')} />
            <GuideFaq items={faq} />
          </section>
        )}
        {sources.length > 0 && (
          <section className="tubu-guide-section" aria-labelledby="guide-sources-title">
            <SectionHeader id="guide-sources-title" title={fillCopy('guide.sourcesTitle')} />
            <ol className="tubu-guide-sources">
              {sources.map((s, i) => (
                <li key={`${i}-${s.url}`}>
                  <Text variant="body-sm" tone="secondary" as="span">
                    {s.label}
                  </Text>
                </li>
              ))}
            </ol>
          </section>
        )}
        {shopProducts.length > 0 && (
          <section className="tubu-guide-section" aria-labelledby="guide-shop-title" data-testid="guide-products">
            <SectionHeader id="guide-shop-title" title={shopTitle} action={{ label: fillCopy('guide.seeProducts'), to: '/browse' }} />
            <div className="tubu-guide-shop">
              {shopProducts.map((p) => (
                <ProductCard key={p.slug} product={p} variant="line" showWishlist={false} listSource="guide_article" onOpen={() => onOpenProduct(p)} />
              ))}
            </div>
          </section>
        )}
        <Text variant="caption" tone="tertiary" as="p" data-testid="guide-disclaimer">
          {fillCopy('guide.disclaimer')}
        </Text>
      </article>
    </Page>
  );
}
