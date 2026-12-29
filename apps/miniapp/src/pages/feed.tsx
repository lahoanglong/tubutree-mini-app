import { useEffect, useMemo, useState } from 'react';
import { Page, useLocation, useNavigate } from 'zmp-ui';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { HelpCircle, Hash, MessageCircle, Search, X } from 'lucide-react';
import { getFeed, getFeedPublicPreview, getCategories, type FeedSort } from '../services/feed-api';
import { getLoadErrorMessage } from '../services/api';
import { useAuthStore } from '../store/auth';
import { SessionUnavailable, useBlockedMessage, useLoginWithNotice } from '../components/ui/auth-gate';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { usePublicConfig } from '../hooks/use-public-config';
import { POST_CARD_SKELETON, POST_CARD_SKELETON_COUNT } from '@tubutree/app-core/community-skeleton';
import { vi } from '../i18n/vi';
import { viCommunity } from '../i18n/vi-community';
import { PullToRefresh } from '../components/pull-to-refresh';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { PostCardSkeleton } from '../components/ui/skeleton';
import { Button } from '../components/ui/button';
import { IconButton } from '../components/ui/icon-button';
import { Chip } from '../components/ui/chip';
import { Icon } from '../components/ui/icon';
import { PageHeader } from '../components/ui/page-header';
import { ScrollRow } from '../components/ui/scroll-row';
import { SearchField } from '../components/ui/search-field';
import PostCard from '../components/community/post-card';
import { PublicPreviewList } from '../components/community/public-preview-list';
import { hasOA, openOAChat } from '../services/zmp-bridge';
import { capsuleExtra } from '../utils/capsule';
import { haptic } from '../utils/haptic';
import { useDebounced } from '../utils/use-debounced';

/** Lề phải sẵn có của `PageHeader` (padding 12px 16px). */
const PAGE_HEADER_GUTTER = 16;

const SORTS: { key: FeedSort; label: string }[] = [
  { key: 'new', label: viCommunity.sortNew },
  { key: 'popular', label: viCommunity.sortPopular },
];

/** Khung chờ danh sách bài: thẻ chờ cách nhau và cách đầu danh sách đúng khe 8px của thẻ thật (`marginTop` 8), nên bài về không làm trang nhảy. */
function PostListSkeleton({ testId }: { testId?: string }) {
  return (
    <div
      {...(testId ? { 'data-testid': testId } : null)}
      style={{ display: 'flex', flexDirection: 'column', gap: POST_CARD_SKELETON.gap, paddingTop: POST_CARD_SKELETON.gap }}
    >
      {Array.from({ length: POST_CARD_SKELETON_COUNT }, (_, i) => (
        <PostCardSkeleton key={i} />
      ))}
    </div>
  );
}

export default function FeedPage() {
  const phase = useAuthPhase();
  const login = useAuthStore((s) => s.login);
  // Danh sách xem trước không có chỗ nói lời khoá như cổng đăng nhập bên dưới (body={blocked}): báo bằng thanh thông báo.
  const loginWithNotice = useLoginWithNotice({ sessionErrorShown: true });
  const blocked = useBlockedMessage();
  const authed = phase === 'authenticated';
  const navigate = useNavigate();
  const location = useLocation();
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [sort, setSort] = useState<FeedSort>('new');
  const [q, setQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [unanswered, setUnanswered] = useState(false);
  const initialTag = useMemo(
    () => new URLSearchParams(location.search).get('tag') ?? undefined,
    [location.search],
  );
  const initialTagName = useMemo(
    () => new URLSearchParams(location.search).get('tagName') ?? undefined,
    [location.search],
  );
  const [tag, setTag] = useState<string | undefined>(initialTag);
  const [tagName, setTagName] = useState<string | undefined>(initialTagName);
  const dq = useDebounced(q, 300);

  // Tag-nav từ post-card (điều hướng /feed?tag=slug&tagName=...) khi trang đã mounted → đồng bộ lại state.
  useEffect(() => {
    setTag(initialTag);
    setTagName(initialTagName);
  }, [initialTag, initialTagName]);

  const cats = useQuery({ queryKey: ['community', 'categories'], queryFn: getCategories, enabled: authed, staleTime: 60_000 });
  const feed = useInfiniteQuery({
    queryKey: ['community', category, sort, dq, unanswered, tag],
    queryFn: ({ pageParam }) =>
      getFeed({
        category,
        sort,
        cursor: pageParam as string | undefined,
        q: dq || undefined,
        unanswered: unanswered || undefined,
        tag,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: authed,
  });
  // Khách chưa đăng nhập xem trước vài bài khi admin bật cờ community.public_preview (API vẫn tự kiểm cờ).
  const config = usePublicConfig();
  const preview = useQuery({
    queryKey: ['community', 'public-preview'],
    queryFn: getFeedPublicPreview,
    enabled: phase === 'guest' && config.communityPublicPreview === true,
    // Nội dung người dùng tự viết, API cache 60 giây: bộ nhớ đệm máy khách không giữ lâu hơn để bài đã gỡ biến mất nhanh.
    staleTime: 30_000,
  });
  const posts = feed.data?.pages.flatMap((p) => p.posts) ?? [];
  const filtering = Boolean(dq || unanswered || tag);

  // Đang silent-login lúc mở app (restore chưa xong) → skeleton thay vì chớp cổng đăng nhập.
  if (phase === 'loading') {
    return (
      <Page style={{ background: 'var(--color-bg-canvas)' }}>
        <PageHeader dense title={viCommunity.title} />
        <PostListSkeleton />
      </Page>
    );
  }


  // Mất kết nối lúc khôi phục phiên: không phải khách — nói đúng vậy + Thử lại, không mời đăng nhập lại.
  if (phase === 'unavailable') {
    return (
      <Page style={{ background: 'var(--color-bg-canvas)' }}>
        <PageHeader dense title={viCommunity.title} />
        <SessionUnavailable />
      </Page>
    );
  }

  // Chỉ hiện cổng đăng nhập khi đã chắc chắn user chưa đăng nhập (status settled, không authenticated).
  if (!authed) {
    if (preview.isPending && preview.fetchStatus !== 'idle') {
      return (
        <Page style={{ background: 'var(--color-bg-canvas)' }}>
          <PageHeader dense title={viCommunity.title} />
          <PostListSkeleton testId="feed-preview-loading" />
        </Page>
      );
    }
    // Xem trước lỗi hoặc chưa có bài nào thì về cổng đăng nhập: khách chưa đăng nhập không cần thấy lỗi của phần phụ này.
    if (preview.data && preview.data.posts.length > 0) {
      return (
        <Page style={{ background: 'var(--color-bg-canvas)' }}>
          <PageHeader dense title={viCommunity.title} subtitle={viCommunity.subtitle} />
          <PublicPreviewList posts={preview.data.posts} onLogin={() => void loginWithNotice()} />
        </Page>
      );
    }
    return (
      <Page style={{ background: 'var(--color-bg-canvas)' }}>
        <PageHeader dense title={viCommunity.title} />
        <EmptyState art="sprout" heading={viCommunity.loginToView} body={blocked ?? undefined} ctaLabel={vi.auth.loginCta} onCta={() => void login()} />
      </Page>
    );
  }

  return (
    <Page style={{ background: 'var(--color-bg-canvas)', paddingBottom: 'calc(96px + var(--safe-bottom))' }}>
      <PullToRefresh onRefresh={() => feed.refetch()} />

      <PageHeader
        dense
        title={viCommunity.title}
        actions={
          // `PageHeader` đã có lề phải 16; bù phần còn lại để hai nút nằm bên trái viên thuốc của Zalo.
          <div style={{ display: 'flex', alignItems: 'center', marginRight: capsuleExtra(PAGE_HEADER_GUTTER) }}>
            {hasOA && (
              <IconButton
                icon={MessageCircle}
                label={viCommunity.askTubu}
                onPress={() => {
                  haptic('light');
                  void openOAChat(viCommunity.askTubuMessage);
                }}
              />
            )}
            <IconButton icon={Search} label={viCommunity.search} onPress={() => setSearchOpen((v) => !v)} />
          </div>
        }
      />

      {(searchOpen || q) && (
        <div style={{ padding: '0 12px 4px', background: 'var(--color-bg-surface)' }}>
          <SearchField
            value={q}
            onChange={setQ}
            onSubmit={setQ}
            label={viCommunity.search}
            clearLabel={vi.browse.clearSearch}
            placeholder={viCommunity.searchPlaceholder}
          />
        </div>
      )}

      <ScrollRow
        label={viCommunity.pickCategory}
        style={{ display: 'flex', gap: 8, padding: '4px 12px 6px', background: 'var(--color-bg-surface)', minWidth: 0, maxWidth: '100%' }}
      >
        <Chip
          onPress={() => {
            haptic('light');
            navigate('/feed/events');
          }}
        >
          {viCommunity.events}
        </Chip>
        <Chip selected={!category} onPress={() => setCategory(undefined)}>
          {viCommunity.tabAll}
        </Chip>
        {cats.data?.map((c) => (
          <Chip key={c.id} selected={category === c.slug} onPress={() => setCategory(c.slug)}>
            {`${c.icon ?? ''} ${c.name}`.trim()}
          </Chip>
        ))}
        {SORTS.map((s) => (
          <Chip key={s.key} tone="soft" selected={sort === s.key} onPress={() => setSort(s.key)}>
            {s.label}
          </Chip>
        ))}
        <Chip
          icon={HelpCircle}
          tone="soft"
          selected={unanswered}
          onPress={() => {
            haptic('light');
            setUnanswered((v) => !v);
          }}
        >
          {viCommunity.unanswered}
        </Chip>
      </ScrollRow>

      {tag && (
        <div style={{ padding: '0 12px 8px', background: 'var(--color-bg-surface)' }}>
          <Chip
            selected
            size="sm"
            icon={Hash}
            ariaLabel={viCommunity.clearTag}
            onPress={() => {
              haptic('light');
              setTag(undefined);
              setTagName(undefined);
              navigate('/feed', { replace: true });
            }}
          >
            {tagName ?? tag}
            <Icon icon={X} size="sm" tone="inverse" />
          </Chip>
        </div>
      )}

      {feed.isLoading ? (
        <PostListSkeleton />
      ) : feed.isError ? (
        <ErrorState message={getLoadErrorMessage(feed.error)} onRetry={() => feed.refetch()} />
      ) : posts.length === 0 ? (
        filtering ? (
          <EmptyState art="search" heading={viCommunity.noResult} />
        ) : (
          <EmptyState
            art="leaf"
            heading={viCommunity.emptyHeading}
            body={viCommunity.emptyBody}
          />
        )
      ) : (
        <>
          {posts.map((post) => (
            <PostCard key={post.id} post={post} onClick={() => navigate(`/feed/${post.id}`)} />
          ))}
          {feed.hasNextPage && (
            <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 16 }}>
              <Button
                variant="secondary"
                loading={feed.isFetchingNextPage}
                onPress={() => feed.fetchNextPage()}
                style={{ minWidth: 160 }}
              >
                {viCommunity.loadMore}
              </Button>
            </div>
          )}
        </>
      )}

    </Page>
  );
}
