import { Page, useNavigate, useParams } from 'zmp-ui';
import { useQuery } from '@tanstack/react-query';
import { articleTopicQuery } from '@tubutree/app-core/queries/articles';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '../services/core-http';
import { getLoadErrorMessage, isNotFoundError } from '../services/api';
import { GuideList } from '../components/guides/guide-list';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { PageHeader } from '../components/ui/page-header';
import { Skeleton } from '../components/ui/skeleton';
import { Text } from '../components/ui/text';
import '../css/guides.css';

const STALE_MS = 5 * 60_000;

/** Một chủ đề của Cẩm nang: tên là h1, lời giới thiệu, rồi các bài của chủ đề. Chủ đề không có hoặc đã tắt thì 404 như nhau. */
export default function GuideTopicPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const q = useQuery({ ...articleTopicQuery(coreHttp, slug), staleTime: STALE_MS });
  const topic = q.data;

  if (!topic) {
    return (
      <Page className="tubu-guide-page">
        <PageHeader title={fillCopy('guide.title')} />
        {q.isLoading ? (
          <div className="tubu-guide-main" data-testid="guide-topic-loading" aria-hidden>
            <Skeleton width="80%" height={16} />
            <Skeleton height={88} radius="var(--radius-media)" />
          </div>
        ) : (
          <div className="tubu-guide-main">
            {isNotFoundError(q.error) ? (
              <EmptyState
                art="search"
                heading={fillCopy('guide.topicNotFound')}
                body={fillCopy('guide.topicNotFoundBody')}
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

  return (
    <Page className="tubu-guide-page">
      <PageHeader title={topic.name} />
      <div className="tubu-guide-main">
        {topic.intro && (
          <Text variant="body-md" tone="secondary" as="p">
            {topic.intro}
          </Text>
        )}
        <GuideList
          topic={topic.slug}
          empty={<EmptyState variant="inline" art="leaf" heading={fillCopy('guide.topicEmpty')} body={fillCopy('guide.topicEmptyBody')} ctaLabel={fillCopy('guide.backList')} onCta={() => navigate('/guides', { replace: true })} />}
        />
      </div>
    </Page>
  );
}
