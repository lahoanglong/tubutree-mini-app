import type { ArticleTopicSummary } from '@tubutree/app-core/api/articles';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Text } from '../ui/text';
import '../../css/guides.css';

/** Ô chủ đề ở lưới Cẩm nang: tên (tối đa 2 dòng) và số bài đã đăng. */
export function GuideTopicTile({ topic, onOpen }: { topic: Pick<ArticleTopicSummary, 'name' | 'articleCount'>; onOpen: () => void }) {
  return (
    <button type="button" className="tubu-guide-topic tubu-press" onClick={onOpen}>
      <Text variant="label" as="span" className="tubu-guide-clamp-2">
        {topic.name}
      </Text>
      <Text variant="caption" tone="tertiary" as="span" numeric>
        {fillCopy('guide.topicCount', { n: topic.articleCount })}
      </Text>
    </button>
  );
}
