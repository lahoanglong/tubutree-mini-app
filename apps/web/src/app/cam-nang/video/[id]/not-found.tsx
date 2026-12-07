import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyStateLink } from '@/components/articles/empty-state-link';
import { PageHeader } from '@/components/ui/page-header';
import { VIDEO_PATH } from '@/lib/clips';
import { PAGE_NARROW } from '@/lib/page-frame';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

/** Video nháp, hẹn giờ chưa tới, đã gỡ hay không có: một lối về lưới Video mẹo. */
export default function ClipNotFound() {
  return (
    <main className={PAGE_NARROW}>
      <PageHeader title={fillCopy('clip.title')} backHref={VIDEO_PATH} backLabel={fillWebCopy('clip.backList')} />
      <EmptyStateLink heading={fillWebCopy('clip.notFound')} body={fillWebCopy('clip.notFoundBody')} ctaLabel={fillWebCopy('clip.backList')} href={VIDEO_PATH} />
    </main>
  );
}
