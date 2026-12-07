import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { clipLabel, clipProductCard } from '@tubutree/app-core/api/clips';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ClipProducts, ClipVideo } from '@/components/clips/clip-detail';
import { HomeQuickAddProvider } from '@/components/home/home-quick-add';
import { SectionHeader } from '@/components/mini';
import { JsonLd } from '@/components/seo/json-ld';
import { PageHeader } from '@/components/ui/page-header';
import { clipJsonLd, clipMetadata, fetchClip, VIDEO_PATH, type ClipCard } from '@/lib/clips';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { formatDate } from '@/lib/format-date';
import { PAGE_NARROW } from '@/lib/page-frame';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

// Gỡ video hay sửa chữ không làm mới được trang này ngay: tối đa ~10 phút (cache công khai của API 5 phút cộng ISR 5 phút).
export const revalidate = 300;

// Không dựng sẵn video nào lúc build; video đầu tiên dựng khi có người vào rồi giữ theo revalidate.
export function generateStaticParams() {
  return [];
}

/** null chỉ khi API nói 404 (nháp, hẹn giờ chưa tới, đã gỡ, không có). API tạm lỗi thì ném: Next giữ bản đã dựng thay vì báo "không tìm thấy" nhầm. */
async function loadClip(id: string): Promise<ClipCard | null> {
  try {
    return await fetchClip(createServerHttp({ revalidate }), id);
  } catch (e) {
    if (e instanceof ApiNotFoundError) return null;
    throw e;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const c = await loadClip(id);
  if (!c) return { title: fillWebCopy('clip.notFound'), robots: { index: false, follow: true } };
  return clipMetadata(c);
}

export default async function ClipPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await loadClip(id);
  if (!c) notFound();
  const title = clipLabel(c) || fillCopy('clip.title');
  const products = c.products.map(clipProductCard);
  return (
    <main className={`${PAGE_NARROW} pb-10 md:pt-6`}>
      {c.indexable && <JsonLd data={clipJsonLd(c)} />}
      <article>
        <PageHeader title={title} subtitle={fillCopy('guide.published', { date: formatDate(c.publishedAt) })} backHref={VIDEO_PATH} backLabel={fillWebCopy('clip.backList')} dense />
        <div className="mt-3">
          <ClipVideo clip={c} label={fillWebCopy('clip.playAria', { title })} />
        </div>
        {c.caption.trim() && (
          <p className="mx-auto mt-3 max-w-sm" style={{ fontSize: 'var(--type-body-md-size)', lineHeight: 'var(--type-body-md-lh)', color: 'var(--color-text-primary)' }}>
            {c.caption}
          </p>
        )}
      </article>

      {products.length > 0 && (
        <section aria-label={fillWebCopy('clip.productsTitle')} className="mt-8" data-testid="clip-products">
          <SectionHeader title={fillWebCopy('clip.productsTitle')} as="h2" action={{ label: fillWebCopy('clip.seeAll'), to: VIDEO_PATH }} />
          <HomeQuickAddProvider>
            <ClipProducts clipId={c.id} items={products} />
          </HomeQuickAddProvider>
        </section>
      )}
    </main>
  );
}
