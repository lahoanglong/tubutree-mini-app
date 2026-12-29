import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyStateLink } from '@/components/articles/empty-state-link';
import { PageHeader } from '@/components/ui/page-header';
import { GUIDE_PATH } from '@/lib/articles';
import { PAGE_NARROW } from '@/lib/page-frame';

/** Chủ đề không có hoặc đã tắt: một lối về danh sách Cẩm nang. */
export default function GuideTopicNotFound() {
  return (
    <main className={PAGE_NARROW}>
      <PageHeader title={fillCopy('guide.title')} backHref={GUIDE_PATH} backLabel={fillCopy('guide.backList')} />
      <EmptyStateLink heading={fillCopy('guide.topicNotFound')} body={fillCopy('guide.topicNotFoundBody')} ctaLabel={fillCopy('guide.backList')} href={GUIDE_PATH} />
    </main>
  );
}
