'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { HelpCircle, Hash, Plus, Search, X, type LucideIcon } from 'lucide-react';
import type { FeedPreviewItem, FeedSort } from '@tubutree/app-core/api/feed';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import type { ProductSuggestion } from '@tubutree/app-core/api/catalog';
import { POST_CARD_SKELETON_COUNT } from '@tubutree/app-core/community-skeleton';
import { feedCategoriesQuery, feedListQuery, feedPublicPreviewQuery } from '@tubutree/app-core/queries/feed';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { PostCard } from '@/components/community/post-card';
import { PostComposer } from '@/components/community/post-composer';
import { PublicPreviewList } from '@/components/community/public-preview-list';
import { useDebounced } from '@/components/community/use-debounced';
import { LoginRequired, SessionUnavailable } from '@/components/login-required';
import { ErrorState } from '@/components/ui/error-state';
import { PostCardSkeleton } from '@/components/mini/skeleton';
import { useScrollHints } from '@/components/mini/use-scroll-hints';
import { useAuthPhase } from '@/lib/auth-phase';
import { usePressLock } from '@/lib/use-press-lock';
import { coreHttp } from '@/lib/core-http';
import { ui } from '@/lib/guest-ui';
import { isWebRouteReady } from '@/lib/route-map';
import { communityReturnTo } from '@/lib/pdp-qa';
import { miniBleed, miniBtnSecondary } from '@/components/loyalty/mini-surface';
import { FeedShell } from './feed-shell';
import { loadErrorText } from '@/lib/error-text';

const SORTS: { key: FeedSort; label: string }[] = [
  { key: 'new', label: 'Mới nhất' },
  { key: 'popular', label: 'Nổi bật' },
];

const errorText = loadErrorText;

function Chip({ selected, onClick, icon: Icon, label, children, pressed = true, soft }: { selected: boolean; onClick: () => void; icon?: LucideIcon; label?: string; children: ReactNode; pressed?: boolean; soft?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed ? selected : undefined}
      onClick={onClick}
      className={`tubu-hit-44 inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium ${
        selected
          ? soft
            ? 'border-[var(--color-action-secondary-border)] bg-[var(--color-action-secondary-bg)] text-[var(--color-action-secondary-fg)]'
            : 'border-forest-600 bg-forest-600 text-stone-0'
          : 'border-stone-450 bg-stone-0 text-stone-800 hover:bg-stone-50 max-md:border-transparent max-md:bg-stone-100 max-md:text-stone-600'
      }`}
    >
      {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
      {children}
    </button>
  );
}

/** Danh sách bài (và khung chờ của nó) cách nhau 12px, ở điện thoại 8px như dải nền giữa các thẻ của Mini App. */
const POST_LIST = 'grid gap-3 max-md:gap-2';

function ListSkeleton({ testId }: { testId?: string }) {
  return (
    <div data-testid={testId} className={POST_LIST}>
      {Array.from({ length: POST_CARD_SKELETON_COUNT }, (_, i) => (
        <PostCardSkeleton key={i} className={miniBleed} />
      ))}
    </div>
  );
}

/**
 * Bảng tin cộng đồng (cùng nội dung với `feed.tsx` của Mini App). Khách thấy bản xem trước công khai khi cờ
 * community.public_preview bật (server nạp sẵn vào HTML, lỗi thì trình duyệt tự tải); đã đăng nhập thì tải bảng tin ở trình duyệt.
 */
export function FeedView({ initialPreview, initialConfig }: { initialPreview?: FeedPreviewItem[]; initialConfig?: PublicConfig }) {
  const phase = useAuthPhase();
  const authed = phase === 'authenticated';
  const router = useRouter();
  const params = useSearchParams();
  const urlTag = params.get('tag') ?? undefined;
  const urlTagName = params.get('tagName') ?? undefined;

  const [category, setCategory] = useState<string | undefined>(undefined);
  const [sort, setSort] = useState<FeedSort>('new');
  const [composing, setComposing] = useState(false);
  const [askProduct, setAskProduct] = useState<ProductSuggestion | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(params.get('deleted') === '1' ? 'Đã xoá bài' : null);
  const [q, setQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [unanswered, setUnanswered] = useState(false);
  const [tag, setTag] = useState<string | undefined>(urlTag);
  const [tagName, setTagName] = useState<string | undefined>(urlTagName);
  const dq = useDebounced(q, 300);
  const filterHints = useScrollHints<HTMLDivElement>();

  // Cờ ?deleted=1 chỉ để báo một lần: gỡ khỏi URL để Back, tải lại hay chia sẻ liên kết không báo lại.
  useEffect(() => {
    if (params.get('deleted') !== '1') return;
    const sp = new URLSearchParams(params.toString());
    sp.delete('deleted');
    const rest = sp.toString();
    router.replace(rest ? `/cong-dong?${rest}` : '/cong-dong');
  }, [params, router]);

  // "Đặt câu hỏi" ở trang sản phẩm vào đây với ?hoi=<slug>&hoiTen=<tên>: mở khung soạn đã gắn sẵn món, một lần cho mỗi món, rồi gỡ hai tham số khỏi URL.
  // Khách chưa đăng nhập không mở gì (giữ cổng đăng nhập); đang khôi phục phiên thì chờ, vì chưa biết là khách hay thành viên.
  const askedSlug = useRef<string | null>(null);
  useEffect(() => {
    const slug = params.get('hoi')?.trim().slice(0, 200);
    if (!slug || !authed || askedSlug.current === slug) return;
    askedSlug.current = slug;
    const sp = new URLSearchParams(params.toString());
    const name = sp.get('hoiTen')?.trim().slice(0, 160) || slug;
    sp.delete('hoi');
    sp.delete('hoiTen');
    setAskProduct({ slug, name, thumbnail: null, basePrice: 0, salePrice: null });
    setNotice(null);
    setComposing(true);
    const rest = sp.toString();
    router.replace(rest ? `/cong-dong?${rest}` : '/cong-dong');
  }, [authed, params, router]);

  // Bấm hashtag ở thẻ bài đổi URL khi trang đã mở: đồng bộ lại bộ lọc theo URL.
  useEffect(() => {
    setTag(urlTag);
    setTagName(urlTagName);
  }, [urlTag, urlTagName]);

  const config = useQuery({ ...publicConfigQuery(coreHttp), ...(initialConfig ? { initialData: initialConfig } : {}), staleTime: 60_000 });
  const cats = useQuery({ ...feedCategoriesQuery(coreHttp), enabled: authed, staleTime: 60_000 });
  const feed = useInfiniteQuery({
    ...feedListQuery(coreHttp, { category, sort, dq, unanswered, tag }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: authed,
  });
  const previewOn = phase === 'guest' && config.data?.communityPublicPreview === true;
  const preview = useQuery({
    ...feedPublicPreviewQuery(coreHttp),
    ...(initialPreview ? { initialData: { posts: initialPreview } } : {}),
    enabled: previewOn,
    // Nội dung người dùng tự viết, API cache 60 giây: bộ nhớ đệm trình duyệt không giữ lâu hơn để bài đã gỡ biến mất nhanh.
    staleTime: 30_000,
    retry: false,
  });
  // Khoá chạm lặp là ref trong `usePressLock` (hai cú chạm cùng khung hình). `isFetchingNextPage` chặn khi màn dựng lại với khoá mới mà lượt nạp trang kế cũ còn chạy:
  // `fetchNextPage` mặc định huỷ lượt đang chạy rồi gửi lại, tức một yêu cầu thừa.
  const loadMore = usePressLock(() => (feed.isFetchingNextPage ? undefined : feed.fetchNextPage()));
  const posts = feed.data?.pages.flatMap((p) => p.posts) ?? [];
  const filtering = Boolean(dq || unanswered || tag);
  // Khách bấm "Đặt câu hỏi" ở trang sản phẩm đi qua cổng đăng nhập: mang theo món để khung soạn mở lại sau khi đăng nhập.
  const returnTo = communityReturnTo(params.get('hoi'), params.get('hoiTen'));

  if (phase === 'loading') {
    // Bản xem trước đã có trong HTML: giữ nguyên tới khi phiên khôi phục xong, đổi sang khung chờ thì bố cục nhảy.
    if (initialPreview && initialPreview.length > 0) {
      return (
        <FeedShell subtitle>
          <PublicPreviewList posts={initialPreview} returnTo={returnTo} />
        </FeedShell>
      );
    }
    return (
      <FeedShell>
        <ListSkeleton />
      </FeedShell>
    );
  }
  if (phase === 'unavailable') {
    return (
      <FeedShell>
        <SessionUnavailable />
      </FeedShell>
    );
  }

  if (!authed) {
    const settling = config.isPending || (previewOn && preview.isPending && preview.fetchStatus !== 'idle');
    if (settling) {
      return (
        <FeedShell>
          <ListSkeleton testId="feed-preview-loading" />
        </FeedShell>
      );
    }
    // Xem trước lỗi hoặc chưa có bài nào thì về cổng đăng nhập: khách chưa đăng nhập không cần thấy lỗi của phần phụ này.
    if (previewOn && preview.data && preview.data.posts.length > 0) {
      return (
        <FeedShell subtitle>
          <PublicPreviewList posts={preview.data.posts} returnTo={returnTo} />
        </FeedShell>
      );
    }
    return (
      <FeedShell subtitle>
        <section
          data-testid="community-guest-intro"
          className="rounded-card border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-5 [box-shadow:var(--elevation-1)]"
        >
          <h2 className="font-display text-lg font-semibold text-[var(--color-text-primary)]">
            Góc chia sẻ thực tế của các gia đình sống xanh
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--color-text-secondary)]">
            Cùng hỏi đáp mẹo chăm sóc nhà cửa an toàn cho trẻ nhỏ, khoe cây vừa thu hoạch tại Vườn Xanh và chia sẻ hành trình phân loại vỏ chai nhận Điểm Xanh.
          </p>
        </section>
        <LoginRequired message="Đăng nhập để xem cộng đồng" returnTo={returnTo} />
      </FeedShell>
    );
  }

  const openComposer = () => {
    setNotice(null);
    setComposing(true);
  };

  return (
    <FeedShell
      actions={
        // Một đầu trang gọn (UAT iPhone): tên trang và nút "+ Đăng" cùng một hàng; chữ ngắn để tiêu đề không xuống dòng ở 360px.
        <button type="button" onClick={openComposer} aria-label="Đăng bài" className={`${ui.btnPrimary} flex-none whitespace-nowrap max-md:px-3`}>
          <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
          Đăng
        </button>
      }
    >
      <div className="flex flex-col gap-3 max-md:-mx-4 max-md:gap-2 max-md:bg-stone-0 max-md:px-3 max-md:pb-1 md:contents">
        {/* Vùng live luôn có trong DOM (trống thì sr-only, không chiếm khoảng cách): chèn vùng live cùng lúc với chữ thì nhiều trình đọc không đọc. */}
        <div role="status" className={notice ? 'rounded-control bg-forest-50 px-3 py-2 text-sm text-forest-800' : 'sr-only'}>
          {notice}
        </div>

        <form role="search" aria-label="Tìm kiếm" onSubmit={(e) => e.preventDefault()} className={`relative ${searchOpen || q ? '' : 'max-md:hidden'}`}>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" aria-hidden="true" />
          <input
            type="search"
            aria-label="Tìm kiếm"
            placeholder="Tìm câu hỏi, mẹo, bài viết…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className={`${ui.field} pl-9 pr-11 max-md:rounded-full max-md:border-stone-200`}
          />
          {q && (
            <button type="button" aria-label="Xoá từ khoá" onClick={() => setQ('')} className="absolute right-0 top-0 inline-flex h-11 min-h-11 w-11 items-center justify-center text-stone-700">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </form>

        {/* Điện thoại: danh mục và sắp xếp nằm chung một hàng cuộn ngang để bài đầu lên sớm hơn. */}
        <div {...filterHints} className="tubu-scroll-fade flex flex-col gap-3 max-md:-mx-3 max-md:flex-row max-md:items-center max-md:gap-2 max-md:overflow-x-auto max-md:px-3 max-md:py-1">
          <button
            type="button"
            aria-label="Mở ô tìm kiếm"
            aria-expanded={searchOpen || q !== ''}
            onClick={() => setSearchOpen((v) => !v)}
            className="inline-flex h-11 min-h-11 w-11 flex-none items-center justify-center rounded-full bg-stone-100 text-stone-700 hover:bg-stone-50 md:hidden"
          >
            <Search className="h-5 w-5" aria-hidden="true" />
          </button>
          <div role="group" aria-label="Chọn danh mục" className="flex gap-2 overflow-x-auto max-md:shrink-0 max-md:overflow-visible md:flex-wrap">
            {isWebRouteReady('/cong-dong/su-kien') && (
              <Link
                href="/cong-dong/su-kien"
                aria-label="Sự kiện"
                className="tubu-hit-44 inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-stone-450 bg-stone-0 px-3.5 text-sm font-medium text-stone-800 hover:bg-stone-50 max-md:border-transparent max-md:bg-stone-100 max-md:text-stone-600"
              >
                Sự kiện
              </Link>
            )}
            <Chip selected={!category} onClick={() => setCategory(undefined)}>
              Tất cả
            </Chip>
            {cats.data?.map((c) => (
              <Chip key={c.id} selected={category === c.slug} onClick={() => setCategory(c.slug)}>
                {`${c.icon ?? ''} ${c.name}`.trim()}
              </Chip>
            ))}
          </div>

          <div role="group" aria-label="Sắp xếp" className="flex gap-2 overflow-x-auto max-md:shrink-0 max-md:overflow-visible md:flex-wrap">
            {SORTS.map((s) => (
              <Chip key={s.key} soft selected={sort === s.key} onClick={() => setSort(s.key)}>
                {s.label}
              </Chip>
            ))}
            <Chip icon={HelpCircle} soft selected={unanswered} onClick={() => setUnanswered((v) => !v)}>
              Chưa trả lời
            </Chip>
          </div>
        </div>

        {tag && (
          <div>
            <Chip
              selected
              pressed={false}
              icon={Hash}
              label="Bỏ lọc thẻ"
              onClick={() => {
                setTag(undefined);
                setTagName(undefined);
                router.replace('/cong-dong');
              }}
            >
              {tagName ?? tag}
              <X className="h-4 w-4" aria-hidden="true" />
            </Chip>
          </div>
        )}

      </div>

      {feed.isLoading ? (
        <ListSkeleton />
      ) : feed.isError ? (
        <ErrorState message={errorText(feed.error)} onRetry={() => feed.refetch()} />
      ) : posts.length === 0 ? (
        filtering ? (
          <p className="py-10 text-center text-stone-700">Không tìm thấy bài phù hợp</p>
        ) : (
          <section aria-label="Chưa có bài viết nào" className="rounded-card border border-stone-200 bg-stone-0 p-8 text-center shadow-card">
            <h2 className="font-display text-base font-semibold text-stone-900">Chưa có bài viết nào</h2>
            <p className="mx-auto mt-1 max-w-sm text-sm text-stone-600">Hãy là người đầu tiên chia sẻ hoặc đặt câu hỏi!</p>
            <button type="button" onClick={openComposer} className={`${ui.btnPrimary} mt-4`}>
              Đăng bài đầu tiên
            </button>
          </section>
        )
      ) : (
        <>
          <div className={POST_LIST}>
            {posts.map((post) => (
              <PostCard key={post.id} post={post} />
            ))}
          </div>
          {feed.hasNextPage && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                aria-busy={loadMore.busy || feed.isFetchingNextPage || undefined}
                aria-disabled={loadMore.busy || feed.isFetchingNextPage || undefined}
                onClick={loadMore.press}
                className={`${miniBtnSecondary} min-w-40`}
              >
                {feed.isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
              </button>
            </div>
          )}
        </>
      )}

      <PostComposer
        key={askProduct?.slug ?? 'free'}
        initialProduct={askProduct}
        open={composing}
        onClose={() => {
          setComposing(false);
          setAskProduct(undefined);
        }}
        categories={cats.data ?? []}
        onPosted={(message) => {
          setComposing(false);
          setAskProduct(undefined);
          setNotice(message);
          void feed.refetch();
        }}
      />
    </FeedShell>
  );
}
