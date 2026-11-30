import { useNavigate } from 'zmp-ui';
import { useQuery } from '@tanstack/react-query';
import { articleCoverUrl } from '@tubutree/app-core/api/articles';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { articlesForProductQuery } from '@tubutree/app-core/queries/articles';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '../../services/core-http';
import { SectionHeader } from '../ui/section-header';
import { Text } from '../ui/text';
import '../../css/guides.css';

const STALE_MS = 300_000;

/**
 * "Cẩm nang liên quan" ở trang sản phẩm: tối đa 3 bài đã đăng có gắn sản phẩm này. Không có bài, đang tải hay lỗi thì không vẽ gì
 * (khối phụ không được chiếm chỗ hay báo lỗi trên trang mua hàng).
 */
export function RelatedGuides({ productSlug }: { productSlug: string }) {
  const navigate = useNavigate();
  const q = useQuery({ ...articlesForProductQuery(coreHttp, productSlug), staleTime: STALE_MS, retry: false });
  const items = q.data?.slice(0, 3) ?? [];
  if (items.length === 0) return null;
  return (
    <section className="tubu-guide-related" data-pdp-block="guides" aria-labelledby="pdp-guides-title">
      <SectionHeader id="pdp-guides-title" title={fillCopy('guide.relatedGuides')} />
      <ul className="tubu-guide-list">
        {items.map((a) => {
          const cover = articleCoverUrl(a);
          return (
            <li key={a.slug}>
              <button type="button" className="tubu-guide-related__row tubu-press" onClick={() => navigate(`/guides/${encodeURIComponent(a.slug)}`)}>
                {cover && <img className="tubu-guide-related__img" src={cover} alt="" loading="lazy" decoding="async" onError={hideBrokenImage} />}
                <Text variant="body-sm" as="span" className="tubu-guide-clamp-2" style={{ fontWeight: 600 }}>
                  {a.title}
                </Text>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
