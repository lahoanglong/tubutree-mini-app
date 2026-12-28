import { useState } from 'react';
import { Page, useNavigate } from 'zmp-ui';
import {
  useQuery,
  useInfiniteQuery,
  type UseQueryResult,
  type UseInfiniteQueryResult,
  type InfiniteData,
} from '@tanstack/react-query';
import { ChevronLeft, Gift } from 'lucide-react';
import { listEvents, eventPosts, type CommunityEvent, type FeedPage } from '../services/feed-api';
import { getLoadErrorMessage } from '../services/api';
import { useAuthStore } from '../store/auth';
import { SessionUnavailable, useBlockedMessage } from '../components/ui/auth-gate';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { vi } from '../i18n/vi';
import { viCommunity } from '../i18n/vi-community';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { Skeleton } from '../components/ui/skeleton';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Icon } from '../components/ui/icon';
import { PageHeader } from '../components/ui/page-header';
import { rowKeyboardProps } from '../components/ui/row-keyboard';
import { Heading, Text } from '../components/ui/text';
import PostCard from '../components/community/post-card';
import { formatDate, formatPoints } from '../utils/format';
import { haptic } from '../utils/haptic';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';

/** Sự kiện đã qua endAt → không nhận bài dự thi nữa. */
function isEventEnded(event: Pick<CommunityEvent, 'endAt'>): boolean {
  return new Date(event.endAt).getTime() < Date.now();
}

const PAGE_BG = { background: 'var(--color-bg-canvas)' } as const;

function CardSkeletons({ height, gap }: { height: number; gap: number }) {
  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap }}>
      {Array.from({ length: 3 }, (_, i) => (
        <Skeleton key={i} height={height} radius="var(--radius-card)" />
      ))}
    </div>
  );
}

/**
 * Cách tham gia (dòng chính), rồi hạn kết thúc, điểm thưởng (dòng phụ) và nhãn đã kết thúc; dùng chung cho thẻ danh sách và trang chi
 * tiết. Mini App chỉ đọc: khách dự thi trên web nên không có nút hay liên kết.
 */
function EventMeta({ event }: { event: CommunityEvent }) {
  const ended = isEventEnded(event);
  return (
    <div style={{ marginTop: 8 }}>
      {!ended && (
        <Text variant="caption" tone="brand" as="div" style={{ fontWeight: 600 }}>
          {viCommunity.eventJoinOnWeb}
        </Text>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: ended ? 0 : 4, flexWrap: 'wrap' }}>
        <Text variant="caption" tone="tertiary">
          {viCommunity.eventEnds}: {formatDate(event.endAt)}
        </Text>
        {event.rewardPoints > 0 && (
          <Text variant="caption" tone="tertiary" numeric style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Icon icon={Gift} size="sm" tone="muted" />
            {formatPoints(event.rewardPoints)}
          </Text>
        )}
        {ended && (
          <Badge tone="neutral" size="sm">
            {viCommunity.eventEnded}
          </Badge>
        )}
      </div>
    </div>
  );
}

export default function CommunityEventsPage() {
  const phase = useAuthPhase();
  const login = useAuthStore((s) => s.login);
  const blocked = useBlockedMessage();
  const authed = phase === 'authenticated';
  const [selected, setSelected] = useState<CommunityEvent | null>(null);

  const eventsQ = useQuery({ queryKey: ['community', 'events'], queryFn: listEvents, enabled: authed });
  const entriesQ = useInfiniteQuery({
    queryKey: ['community', 'event-posts', selected?.id],
    queryFn: ({ pageParam }) => eventPosts(selected!.id, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: authed && Boolean(selected),
  });

  // Đang silent-login lúc mở app (restore chưa xong) → skeleton thay vì chớp cổng đăng nhập.
  if (phase === 'loading') {
    return (
      <Page style={PAGE_BG}>
        <PageHeader title={viCommunity.events} />
        <CardSkeletons height={140} gap={12} />
      </Page>
    );
  }


  // Mất kết nối lúc khôi phục phiên: không phải khách — nói đúng vậy + Thử lại, không mời đăng nhập lại.
  if (phase === 'unavailable') {
    return (
      <Page style={PAGE_BG}>
        <PageHeader title={viCommunity.events} />
        <SessionUnavailable />
      </Page>
    );
  }

  if (!authed) {
    return (
      <Page style={PAGE_BG}>
        <PageHeader title={viCommunity.events} />
        <EmptyState art="sprout" heading={viCommunity.loginToView} body={blocked ?? undefined} ctaLabel={vi.auth.loginCta} onCta={() => void login()} />
      </Page>
    );
  }

  return (
    <Page style={{ ...PAGE_BG, paddingBottom: 40 }}>
      <PageHeader title={viCommunity.events} />

      {selected ? (
        <EventEntries
          event={selected}
          entriesQ={entriesQ}
          onBack={() => setSelected(null)}
        />
      ) : (
        <EventsList eventsQ={eventsQ} onSelect={setSelected} />
      )}

    </Page>
  );
}

function EventsList({
  eventsQ,
  onSelect,
}: {
  eventsQ: UseQueryResult<CommunityEvent[]>;
  onSelect: (event: CommunityEvent) => void;
}) {
  const navigate = useNavigate();
  if (eventsQ.isLoading) {
    return <CardSkeletons height={140} gap={12} />;
  }
  if (eventsQ.isError && !eventsQ.data) {
    return <ErrorState message={getLoadErrorMessage(eventsQ.error)} onRetry={() => eventsQ.refetch()} />;
  }
  if (!eventsQ.data || eventsQ.data.length === 0) {
    return <EmptyState art="leaf" heading={viCommunity.noEvents} ctaLabel={viCommunity.goFeed} onCta={() => navigate('/feed')} />;
  }
  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
      {eventsQ.data.map((event) => (
        <EventCard
          key={event.id}
          event={event}
          onClick={() => {
            haptic('light');
            onSelect(event);
          }}
        />
      ))}
    </div>
  );
}

function EventCard({ event, onClick }: { event: CommunityEvent; onClick: () => void }) {
  return (
    <div
      role="button"
      {...rowKeyboardProps()}
      onClick={onClick}
      className="tubu-press"
      style={{
        background: 'var(--color-bg-surface)',
        borderRadius: 'var(--radius-card)',
        boxShadow: 'var(--elevation-1)',
        overflow: 'hidden',
        cursor: 'pointer',
      }}
    >
      {event.coverUrl && (
        <img
          src={event.coverUrl}
          alt=""
          loading="lazy"
          style={{ width: '100%', aspectRatio: '2 / 1', maxHeight: 160, objectFit: 'cover', display: 'block' }}
          onError={hideBrokenImage}
        />
      )}
      <div style={{ padding: 12 }}>
        <Text variant="body-lg" as="div" style={{ fontWeight: 600 }}>
          {event.title}
        </Text>
        {event.description && (
          <Text
            variant="body-sm"
            tone="secondary"
            as="div"
            style={{
              marginTop: 4,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {event.description}
          </Text>
        )}
        <EventMeta event={event} />
      </div>
    </div>
  );
}

function EventEntries({
  event,
  entriesQ,
  onBack,
}: {
  event: CommunityEvent;
  entriesQ: UseInfiniteQueryResult<InfiniteData<FeedPage>>;
  onBack: () => void;
}) {
  const navigate = useNavigate();
  const entries = entriesQ.data?.pages.flatMap((pg) => pg.posts) ?? [];
  return (
    <div>
      <div style={{ padding: '12px 12px 0' }}>
        <Button
          variant="ghost"
          icon={ChevronLeft}
          onPress={() => {
            haptic('light');
            onBack();
          }}
        >
          {viCommunity.events}
        </Button>

        <div
          style={{
            marginTop: 12,
            background: 'var(--color-bg-surface)',
            borderRadius: 'var(--radius-card)',
            boxShadow: 'var(--elevation-1)',
            overflow: 'hidden',
          }}
        >
          {event.coverUrl && (
            <img
              src={event.coverUrl}
              alt=""
              loading="lazy"
              style={{ width: '100%', aspectRatio: '2 / 1', maxHeight: 180, objectFit: 'cover', display: 'block' }}
              onError={hideBrokenImage}
            />
          )}
          <div style={{ padding: 12 }}>
            <Heading variant="title-md">{event.title}</Heading>
            {event.description && (
              <Text variant="body-sm" tone="secondary" as="div" style={{ marginTop: 6 }}>
                {event.description}
              </Text>
            )}
            <EventMeta event={event} />
          </div>
        </div>

        <Heading variant="title-sm" as="h2" style={{ marginTop: 16, marginBottom: 4 }}>
          {viCommunity.eventEntries}
        </Heading>
      </div>

      {entriesQ.isLoading ? (
        <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} height={100} radius="var(--radius-card)" />
          ))}
        </div>
      ) : entriesQ.isError ? (
        <ErrorState message={getLoadErrorMessage(entriesQ.error)} onRetry={() => entriesQ.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState art="leaf" heading={viCommunity.emptyHeading} body={viCommunity.eventNoEntries} ctaLabel={viCommunity.goFeed} onCta={() => navigate('/feed')} />
      ) : (
        <>
          {entries.map((post) => (
            <PostCard key={post.id} post={post} onClick={() => navigate(`/feed/${post.id}`)} />
          ))}
          {entriesQ.hasNextPage && (
            <div style={{ padding: 12 }}>
              <Button fullWidth variant="secondary" loading={entriesQ.isFetchingNextPage} onPress={() => entriesQ.fetchNextPage()}>
                Xem thêm bài dự thi
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
