'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth-context';
import { getOpsAccess } from '@/lib/admin-client';
import { readUrlParam } from '@/lib/admin-url-filters';
import { ArticleCommentsCard } from '@/components/admin/article-comments-card';
import { ArticleHealthCard } from '@/components/admin/article-health-card';
import { ArticleIdeasCard } from '@/components/admin/article-ideas-card';
import { ArticlesCard } from '@/components/admin/articles-card';
import { ClipsCard } from '@/components/admin/clips-card';
import { ContentStatsCard } from '@/components/admin/content-stats-card';
import { SearchStatsCard } from '@/components/admin/search-stats-card';
import { chipClass, LoadError } from '@/components/admin/ui';
import { useDiscardGuard } from '@/components/admin/use-discard-guard';
import BackLink from '@/components/back-link';

const TABS = [
  { id: 'articles', label: 'Bài viết' },
  { id: 'ideas', label: 'Ý tưởng' },
  { id: 'comments', label: 'Bình luận' },
  { id: 'clips', label: 'Video' },
  { id: 'stats', label: 'Hiệu quả' },
  { id: 'health', label: 'Sức khoẻ' },
  { id: 'google', label: 'Google' },
] as const;

/**
 * "Cẩm nang": bài SEO ở tubutree.com/cam-nang và video ngắn. ADMIN và nhân viên nhóm MARKETING soạn, lưu nháp và gửi duyệt bài (API `admin/articles` cho
 * `@AllowStaff('MARKETING')`); chỉ ADMIN đăng và gỡ. Tab Video, Hiệu quả, Sức khoẻ và Google chỉ ADMIN thấy: thẻ video có nút Đăng / Hẹn giờ mà API chỉ nhận ADMIN.
 */
export default function GuideAdminPage() {
  const { user, status, initialized } = useAuth();
  const role = user?.role;
  const accessQ = useQuery({ queryKey: ['admin-ops-access'], queryFn: getOpsAccess, enabled: status === 'authenticated' && role === 'STAFF' });
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('articles');
  const [openId, setOpenId] = useState<string | null>(null);
  const [reviewOnly, setReviewOnly] = useState(false);
  // Đọc sau khi gắn: HTML dựng sẵn không biết query, đọc lúc render sẽ lệch hydrate.
  useEffect(() => {
    const view = readUrlParam('xem');
    if (view === 'binh-luan-cho-duyet') setTab('comments');
    if (view === 'bai-cho-duyet') setReviewOnly(true);
  }, []);
  const goTo = (next: typeof tab, articleId: string | null = null) => {
    setOpenId(articleId);
    setReviewOnly(false);
    // Bỏ ?xem= để tải lại trang không quay về danh sách của thẻ Hôm nay.
    if (readUrlParam('xem')) window.history.replaceState(null, '', window.location.pathname);
    setTab(next);
  };
  const router = useRouter();
  const [dirty, setDirty] = useState(false);
  const { guard, dialog } = useDiscardGuard(dirty);
  // Thanh đầu của khu quản trị nằm ngoài trang này, và link trong app chuyển trang không qua `beforeunload`: bắt ở document, trước khi Link kịp chạy.
  // Link mở tab mới (target, Ctrl, Cmd, Shift) không rời trang nên không hỏi.
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest('a') : null;
      const href = link?.getAttribute('href');
      // Bản xem trước tự giữ link của nó lại (article-preview.tsx), không rời trang.
      if (link?.closest('[data-inert-links]')) return;
      if (!href?.startsWith('/') || link?.target || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      guard(() => router.push(href));
    };
    document.addEventListener('click', onLeave, true);
    return () => document.removeEventListener('click', onLeave, true);
  }, [dirty, guard, router]);

  if (!initialized || status === 'loading') return <Center>Đang tải…</Center>;
  if (status !== 'authenticated')
    return (
      <Center>
        Cần đăng nhập tài khoản quản trị.{' '}
        <Link href="/dang-nhap" className="inline-flex min-h-[44px] items-center font-semibold text-forest-700 underline">
          Đăng nhập
        </Link>
      </Center>
    );
  if (role === 'STAFF' && accessQ.isLoading) return <Center>Đang tải…</Center>;
  if (role === 'STAFF' && accessQ.isError)
    return (
      <Center>
        <LoadError message="Không tải được quyền của bạn." onRetry={() => accessQ.refetch()} retrying={accessQ.isFetching} />
      </Center>
    );
  const isAdmin = role === 'ADMIN';
  const isMarketing = role === 'STAFF' && (accessQ.data?.staffPermissions ?? []).includes('MARKETING');
  if (!isAdmin && !isMarketing) return <Center>Chỉ quản trị viên và nhân viên nhóm Marketing soạn được bài Cẩm nang.</Center>;

  return (
    <main id="admin-main" className="mx-auto w-full max-w-2xl px-4 py-6 text-stone-900 md:max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="min-w-0 break-words font-display text-xl font-semibold">Cẩm nang</h1>
        <BackLink href="/admin" showOnPhone>
          ← Trang quản trị
        </BackLink>
      </div>
      {dialog}
      <p className="mt-1 text-sm text-stone-600">
        Bài viết mẹo, hướng dẫn, gợi ý quà ở tubutree.com/cam-nang. Bài nháp khách không thấy.{' '}
        {isAdmin
          ? 'Bài đăng vào sitemap và hiện trên web sau tối đa 10 phút (gỡ bài cũng vậy). Câu nêu công dụng y tế, chứng nhận, con số hay lời hứa bị chặn khi đăng, cùng luật với mô tả sản phẩm. Tab Bình luận: duyệt, ẩn, xoá, ghim bình luận của khách (mục Chờ duyệt có bình luận chờ duyệt, dính từ cấm hoặc link lạ). Tab Video: tải tệp mp4, gắn sản phẩm, đăng hoặc hẹn giờ. Tab Hiệu quả: lượt xem, bấm sản phẩm, thêm giỏ và doanh thu theo từng bài, video. Tab Sức khoẻ: bài nào cần làm mới, gộp hoặc ẩn khỏi Google. Tab Google: nhập số liệu Search Console.'
          : 'Soạn xong bấm "Gửi duyệt", quản trị viên sẽ đọc và đăng.'}
      </p>
      {/* Ý tưởng, Bình luận: API cho ADMIN và MARKETING như quản bài; các tab còn lại chỉ ADMIN. */}
      <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Chọn mục">
          {TABS.filter((t) => isAdmin || t.id === 'articles' || t.id === 'ideas' || t.id === 'comments').map((t) => (
            <button key={t.id} type="button" aria-pressed={tab === t.id} className={chipClass(tab === t.id)} onClick={() => t.id !== tab && guard(() => goTo(t.id))}>
              {t.label}
            </button>
          ))}
      </div>
      <div className="mt-3">
        {tab === 'comments' ? (
          <ArticleCommentsCard />
        ) : tab === 'ideas' ? (
          <ArticleIdeasCard role={isAdmin ? 'ADMIN' : 'STAFF'} onOpenArticle={(id) => goTo('articles', id)} />
        ) : !isAdmin || tab === 'articles' ? (
          <ArticlesCard key={reviewOnly ? 'review' : 'all'} role={isAdmin ? 'ADMIN' : 'STAFF'} openId={openId} initialReviewOnly={reviewOnly} onDirtyChange={setDirty} />
        ) : tab === 'clips' ? (
          <ClipsCard />
        ) : tab === 'health' ? (
          <ArticleHealthCard onEdit={(id) => goTo('articles', id)} />
        ) : tab === 'google' ? (
          <SearchStatsCard />
        ) : (
          <ContentStatsCard />
        )}
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
