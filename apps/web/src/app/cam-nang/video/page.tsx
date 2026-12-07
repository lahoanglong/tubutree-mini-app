import type { Metadata } from 'next';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyStateLink } from '@/components/articles/empty-state-link';
import { ClipList } from '@/components/clips/clip-list';
import { JsonLd } from '@/components/seo/json-ld';
import { PageHeader } from '@/components/ui/page-header';
import { fetchClips, VIDEO_PAGE_SIZE, VIDEO_SEO, type ClipPage } from '@/lib/clips';
import { ApiUnavailableError } from '@/lib/api';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { PAGE_WIDE } from '@/lib/page-frame';
import { staticPageJsonLd, staticPageMetadata } from '@/lib/page-seo';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

// Video mới đăng hay vừa gỡ đổi trên trang này sau tối đa ~10 phút: cache công khai của API (CDN 5 phút) cộng ISR của trang (5 phút).
export const revalidate = 300;

export const metadata: Metadata = staticPageMetadata(VIDEO_SEO);

const EMPTY: ClipPage = { items: [], nextCursor: null };

/**
 * Trang 1 của lưới. Lúc `next build` API thường chưa chạy (và 404 là API bản cũ chưa có endpoint): dựng trang rỗng, ISR thay sau `revalidate`.
 * Lúc chạy, lỗi tạm thì ném để Next giữ bản đã dựng trước thay vì lưu trang rỗng.
 */
async function firstPage(): Promise<ClipPage> {
  try {
    return await fetchClips(createServerHttp({ revalidate }), { limit: VIDEO_PAGE_SIZE });
  } catch (err) {
    if (err instanceof ApiNotFoundError) return EMPTY;
    if (err instanceof ApiUnavailableError && process.env.NEXT_PHASE === 'phase-production-build') return EMPTY;
    throw err;
  }
}

export default async function ClipListPage() {
  const first = await firstPage();
  return (
    <main className={`${PAGE_WIDE} pb-10 md:pt-6`}>
      <PageHeader title={fillCopy('clip.title')} subtitle={fillWebCopy('clip.intro')} backHref="/cam-nang" backLabel={fillCopy('guide.backList')} />
      <div className="mt-4">
        {first.items.length > 0 ? (
          <ClipList initial={first} />
        ) : (
          <EmptyStateLink heading={fillCopy('clip.empty')} body={fillCopy('clip.emptyBody')} ctaLabel={fillCopy('guide.seeProducts')} href="/san-pham" />
        )}
      </div>
      <JsonLd data={staticPageJsonLd({ ...VIDEO_SEO, trail: [{ name: fillCopy('guide.title'), href: '/cam-nang' }, { name: fillCopy('clip.title'), href: VIDEO_SEO.path }] })} />
    </main>
  );
}
