import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyStateLink } from '@/components/articles/empty-state-link';
import { PageHeader } from '@/components/ui/page-header';
import { VIDEO_PATH } from '@/lib/clips';
import { PAGE_NARROW } from '@/lib/page-frame';

/** Video nháp, hẹn giờ chưa tới, đã gỡ hay không có: một lối về lưới Video mẹo. */
export default function ClipNotFound() {
  return (
    <main className={PAGE_NARROW}>
      <PageHeader title={fillCopy('clip.title')} backHref={VIDEO_PATH} backLabel={fillCopy('clip.backList')} />
      <EmptyStateLink heading={fillCopy('clip.notFound')} body={fillCopy('clip.notFoundBody')} ctaLabel={fillCopy('clip.backList')} href={VIDEO_PATH} />
    </main>
  );
}
