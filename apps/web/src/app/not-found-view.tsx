'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { EmptyState } from '@/components/mini';
import { SR_ONLY } from '@/components/mini/sr-only';
import SiteSearch from '@/components/site-search';
import { SEGMENT_ENTRIES } from '@/lib/browse-categories';
import { EMPTY_SEARCH_STATE, browseHref } from '@/lib/search-state';
import { DEFAULT_HOTLINE, hotlineTelHref } from '@/lib/support-hotline-default';

const PILL = 'inline-flex min-h-11 items-center rounded-control border border-stone-450 bg-stone-0 px-4 text-sm font-medium text-stone-900';

/**
 * 404 cùng chữ và hình với `pages/not-found.tsx` của Mini App, thêm lối đi để khách không cụt đường (W318): ô tìm (chỉ dưới md, nơi thanh đầu không có ô tìm; từ md đã có ở thanh đầu),
 * bốn nhóm hàng và hotline mặc định (404 dựng sau khi layout đã vỡ cũng không phụ thuộc cấu hình).
 */
export function NotFoundView() {
  const router = useRouter();
  return (
    <main className="mx-auto max-w-3xl px-4">
      <h1 style={SR_ONLY}>Không tìm thấy trang</h1>
      <div style={{ minHeight: '80vh', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <EmptyState
          art="search"
          heading="Trang này lạc vào vườn rồi"
          body="Có thể liên kết đã cũ hoặc trang không tồn tại. Quay về trang chủ để tiếp tục dạo vườn nhé."
          ctaLabel="Về trang chủ"
          onCta={() => router.replace('/')}
        />
        <div className="mx-auto flex w-full max-w-sm flex-col items-center gap-4 pb-8">
          <div data-testid="not-found-search" className="flex w-full md:hidden">
            <SiteSearch inputId="not-found-q" />
          </div>
          <nav aria-label="Xem theo nhóm hàng" className="flex flex-wrap justify-center gap-2">
            {SEGMENT_ENTRIES.map((e) => (
              <Link key={e.key} href={browseHref({ ...EMPTY_SEARCH_STATE, segment: e.key })} className={PILL}>
                {e.label}
              </Link>
            ))}
          </nav>
          <p className="text-sm text-stone-600">
            Cần hỗ trợ?{' '}
            <a href={hotlineTelHref(DEFAULT_HOTLINE)} className="inline-flex min-h-11 items-center whitespace-nowrap px-2 font-semibold tabular-nums text-forest-700 underline">
              {`Gọi ${DEFAULT_HOTLINE}`}
            </a>
          </p>
        </div>
      </div>
    </main>
  );
}
