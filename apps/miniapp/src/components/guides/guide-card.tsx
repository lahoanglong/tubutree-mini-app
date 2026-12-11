import { articleCoverUrl, type ArticleSummary } from '@tubutree/app-core/api/articles';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { formatDate } from '../../utils/format';
import { Text } from '../ui/text';
import '../../css/guides.css';

/**
 * Một dòng bài trong danh sách Cẩm nang: ảnh nhỏ, tiêu đề, mô tả ngắn, ngày đăng. Cả dòng là một nút.
 * `tile` (Trang chủ, lưới 2 cột): ảnh bìa 16:9 trên, tiêu đề dưới, không mô tả, để khối gọn.
 */
export function GuideCard({ article, onOpen, tile }: { article: ArticleSummary; onOpen: () => void; tile?: boolean }) {
  const cover = articleCoverUrl(article);
  return (
    <button type="button" className={`tubu-guide-row tubu-press${tile ? ' tubu-guide-row--tile' : ''}`} data-testid="guide-card" onClick={onOpen}>
      {cover && <img className="tubu-guide-row__img" src={cover} alt="" loading="lazy" decoding="async" onError={hideBrokenImage} />}
      <span className="tubu-guide-row__text">
        <Text variant="body-md" as="span" className="tubu-guide-clamp-2" style={{ fontWeight: 700 }}>
          {article.title}
        </Text>
        {!tile && (
          <Text variant="caption" tone="secondary" as="span" className="tubu-guide-clamp-2">
            {article.description}
          </Text>
        )}
        <Text variant="caption" tone="tertiary" as="span" numeric>
          {fillCopy('guide.published', { date: formatDate(article.publishedAt) })}
        </Text>
      </span>
    </button>
  );
}
