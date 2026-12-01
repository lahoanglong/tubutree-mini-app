import type { Metadata } from 'next';
import { cache } from 'react';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyStateLink } from '@/components/articles/empty-state-link';
import { JsonLd } from '@/components/seo/json-ld';
import { PageHeader } from '@/components/ui/page-header';
import { fetchArticlePage, GUIDE_SEO, type ArticlePage } from '@/lib/articles';
import { ApiUnavailableError } from '@/lib/api';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { PAGE_WIDE } from '@/lib/page-frame';
import { staticPageJsonLd, staticPageMetadata } from '@/lib/page-seo';
import { ArticleList } from './article-list';

// Bài mới đăng hay vừa gỡ hiện ra sau tối đa 5 phút (cùng hạn cache công khai của API).
export const revalidate = 300;

/** Chưa có bài nào thì không cho Google lập chỉ mục trang rỗng (link "Cẩm nang" ở chân trang có từ trước khi nhập bài). */
export async function generateMetadata(): Promise<Metadata> {
  const first = await firstPage();
  const base = staticPageMetadata(GUIDE_SEO);
  return first.data.length > 0 ? base : { ...base, robots: { index: false, follow: true } };
}

const EMPTY: ArticlePage = { data: [], meta: { page: 1, limit: 12, total: 0 } };

/**
 * Trang 1 của danh sách. Lúc `next build` API thường chưa chạy (và 404 là API bản cũ chưa có endpoint): dựng trang rỗng, ISR thay sau `revalidate`.
 * Lúc chạy, lỗi tạm thì ném để Next giữ bản đã dựng trước thay vì lưu trang rỗng.
 */
const firstPage = cache(async (): Promise<ArticlePage> => {
  try {
    return await fetchArticlePage(createServerHttp({ revalidate }), 1);
  } catch (err) {
    if (err instanceof ApiNotFoundError) return EMPTY;
    if (err instanceof ApiUnavailableError && process.env.NEXT_PHASE === 'phase-production-build') return EMPTY;
    throw err;
  }
});

export default async function GuideListPage() {
  const first = await firstPage();
  return (
    <main className={`${PAGE_WIDE} pb-10 md:pt-6`}>
      <PageHeader title={fillCopy('guide.title')} subtitle={fillCopy('guide.intro')} backHref="/" backLabel={fillCopy('campaign.backHome')} />
      <div className="mt-4">
        {first.data.length > 0 ? (
          <ArticleList initial={first} />
        ) : (
          <EmptyStateLink heading={fillCopy('guide.empty')} body={fillCopy('guide.emptyBody')} ctaLabel={fillCopy('guide.seeProducts')} href="/san-pham" />
        )}
      </div>
      <JsonLd data={staticPageJsonLd({ ...GUIDE_SEO, trail: [{ name: fillCopy('guide.title'), href: GUIDE_SEO.path }] })} />
    </main>
  );
}
