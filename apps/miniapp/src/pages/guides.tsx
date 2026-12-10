import { useEffect, useId, useState } from 'react';
import { Page, useNavigate } from 'zmp-ui';
import { useQuery } from '@tanstack/react-query';
import { ARTICLE_PAGE_SIZE } from '@tubutree/app-core/api/articles';
import { instantGuideMatches } from '@tubutree/app-core/guide/instant-search';
import { readLaterList, type ReadLaterEntry } from '@tubutree/app-core/guide/read-later';
import { articlePageQuery, articleTopicsQuery } from '@tubutree/app-core/queries/articles';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '../services/core-http';
import { useSmartNavigate } from '../lib/smart-nav';
import { GuideCard } from '../components/guides/guide-card';
import { GuideList } from '../components/guides/guide-list';
import { browserStorage } from '../utils/browser-storage';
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
  const typed = text.trim();
  // Cùng khoá với trang 1 của `GuideList` nên không thêm lời gọi: dùng để lọc tức thì trong lúc đợi kết quả tìm của máy chủ.
  const latestQ = useQuery({ ...articlePageQuery(coreHttp, { page: 1, limit: ARTICLE_PAGE_SIZE }), staleTime: STALE_MS });
  const instant = typed !== '' && typed !== q ? instantGuideMatches(latestQ.data?.data ?? [], typed) : null;
  const [saved, setSaved] = useState<ReadLaterEntry[]>([]);
  useEffect(() => setSaved(readLaterList(browserStorage())), []);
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
        {!searching && typed === '' && saved.length > 0 && (
          <section className="tubu-guide-section" aria-labelledby="guide-saved" data-testid="guide-read-later">
            <SectionHeader id="guide-saved" title={fillCopy('guide.savedTitle')} />
            <ul className="tubu-guide-list">
              {saved.map((e) => (
                <li key={e.slug}>
                  <button type="button" className="tubu-guide-row tubu-press" onClick={() => goSmart(`/guides/${encodeURIComponent(e.slug)}`)}>
                    <span className="tubu-guide-row__text tubu-guide-clamp-2">{e.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!searching && typed === '' && <Topics />}
        <section className="tubu-guide-section" aria-labelledby="guide-latest">
          <SectionHeader id="guide-latest" title={fillCopy('guide.latestTitle')} />
          {instant ? (
            <ul className="tubu-guide-list" data-testid="guide-instant">
              {instant.map((a) => (
                <li key={a.slug}>
                  <GuideCard article={a} onOpen={() => goSmart(`/guides/${encodeURIComponent(a.slug)}`)} />
                </li>
              ))}
            </ul>
          ) : (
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
          )}
        </section>
      </div>
    </Page>
  );
}
