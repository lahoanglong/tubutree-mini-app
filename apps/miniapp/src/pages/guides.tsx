import { useEffect, useId, useState } from 'react';
import { Page, useNavigate } from 'zmp-ui';
import { useQuery } from '@tanstack/react-query';
import { articleTopicsQuery } from '@tubutree/app-core/queries/articles';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '../services/core-http';
import { useSmartNavigate } from '../lib/smart-nav';
import { GuideList } from '../components/guides/guide-list';
import { GuideTopicTile } from '../components/guides/guide-topic-tile';
import { EmptyState } from '../components/ui/empty-state';
import { PageHeader } from '../components/ui/page-header';
import { SectionHeader } from '../components/ui/section-header';
import { Skeleton } from '../components/ui/skeleton';
import '../css/guides.css';

const STALE_MS = 5 * 60_000;

/** Lưới chủ đề. Đang tải thì giữ chỗ để danh sách bài dưới không nhảy; lỗi hoặc chưa có chủ đề nào thì ẩn cả khối (danh sách bài vẫn đủ dùng). */
function Topics() {
  const navigate = useNavigate();
  const q = useQuery({ ...articleTopicsQuery(coreHttp), staleTime: STALE_MS });
  const title = fillCopy('guide.topicsTitle');
  if (q.isPending) {
    return (
      <section className="tubu-guide-section" aria-hidden data-testid="guide-topics-loading">
        <ul className="tubu-guide-topics">
          {[0, 1, 2, 3].map((i) => (
            <li key={i}>
              <Skeleton height={56} radius="var(--radius-card)" />
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const topics = (q.data ?? []).filter((t) => t.articleCount > 0);
  if (topics.length === 0) return null;
  return (
    <section className="tubu-guide-section" aria-labelledby="guide-topics">
      <SectionHeader id="guide-topics" title={title} />
      <ul className="tubu-guide-topics">
        {topics.map((t) => (
          <li key={t.slug}>
            <GuideTopicTile topic={t} onOpen={() => navigate(`/guides/topic/${encodeURIComponent(t.slug)}`)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Cẩm nang trên Mini App: chủ đề (lưới 2 cột) rồi bài mới (danh sách, xem thêm). Bài đọc ở `/guides/:slug`, chủ đề ở `/guides/topic/:slug`. */
export default function GuidesPage() {
  const goSmart = useSmartNavigate();
  const inputId = useId();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  const searching = q !== '';
  const latestEmpty = (
    <EmptyState
      variant="inline"
      art="leaf"
      heading={fillCopy('guide.empty')}
      body={fillCopy('guide.emptyBody')}
      ctaLabel={fillCopy('guide.seeProducts')}
      onCta={() => goSmart('/browse')}
    />
  );
  return (
    <Page className="tubu-guide-page">
      <PageHeader title={fillCopy('guide.title')} />
      <div className="tubu-guide-main">
        <form
          role="search"
          className="tubu-guide-search"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(text.trim());
          }}
        >
          <label htmlFor={inputId} className="tubu-sr-only">
            {fillCopy('guide.searchLabel')}
          </label>
          <input
            id={inputId}
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={80}
            placeholder={fillCopy('guide.searchPlaceholder')}
            autoComplete="off"
            enterKeyHint="search"
          />
          {text !== '' && (
            <button
              type="button"
              onClick={() => {
                setText('');
                setQ('');
              }}
            >
              {fillCopy('guide.searchClear')}
            </button>
          )}
        </form>
        {!searching && <Topics />}
        <section className="tubu-guide-section" aria-labelledby="guide-latest">
          <SectionHeader id="guide-latest" title={fillCopy('guide.latestTitle')} />
          <GuideList
            key={q}
            {...(searching ? { q } : {})}
            empty={
              searching ? (
                <div data-testid="guide-search-empty">
                  <EmptyState variant="inline" art="search" heading={fillCopy('guide.searchEmpty', { q })} body={fillCopy('guide.searchEmptyBody')} />
                  <GuideList empty={latestEmpty} />
                </div>
              ) : (
                latestEmpty
              )
            }
          />
        </section>
      </div>
    </Page>
  );
}
