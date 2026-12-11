import { useQuery } from '@tanstack/react-query';
import { HOME_GUIDES_COUNT } from '@tubutree/app-core/home-layout';
import { articlePageQuery } from '@tubutree/app-core/queries/articles';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '../../services/core-http';
import { useSmartNavigate } from '../../lib/smart-nav';
import { GuideCard } from '../guides/guide-card';
import { SectionHeader } from '../ui/section-header';

/**
 * Cẩm nang Sống Xanh cuối Trang chủ (bản Mini của `home-guides.tsx` web): `HOME_GUIDES_COUNT` bài mới nhất, lưới 2 cột ảnh 16:9, "Xem tất cả" tới /guides.
 * Chưa có bài hay lỗi tải thì không vẽ gì (khối phụ, không để tiêu đề trên khoảng trống, không làm vỡ Trang chủ).
 */
export function HomeGuides() {
  const navigate = useSmartNavigate();
  const q = useQuery({ ...articlePageQuery(coreHttp, { page: 1, limit: HOME_GUIDES_COUNT }), staleTime: 5 * 60_000, retry: false });
  const items = (q.data?.data ?? []).slice(0, HOME_GUIDES_COUNT);
  if (items.length === 0) return null;
  const title = fillCopy('guide.homeTitle');
  return (
    <section aria-label={title} data-testid="home-guides" style={{ marginTop: 'var(--space-block)' }}>
      <SectionHeader title={title} action={{ to: '/guides' }} />
      <ul className="tubu-guide-tiles">
        {items.map((a) => (
          <li key={a.slug}>
            <GuideCard tile article={a} onOpen={() => navigate(`/guides/${encodeURIComponent(a.slug)}`)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
