import { cache, Suspense } from 'react';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import type { WheelAttribution } from '@tubutree/app-core/api/event-wheel';
import { wheelAttributionFrom } from '@tubutree/app-core/commerce/event-wheel';
import { EventWheelView } from '@/components/event-wheel/wheel-view';
import { PageHeader } from '@/components/ui/page-header';
import { getOpenWheel } from '@/lib/api';
import { PrebuiltGuest } from '@/lib/auth-phase';
import { SESSION_COOKIE } from '@/lib/home-restore-hint';
import { PAGE_WIDE } from '@/lib/page-frame';
import { wheelPageMetadata } from '@/lib/wheel-share-meta';

/** Dựng mỗi lần mở: bản dựng sẵn lúc build (API chưa lên) mang thẻ mặc định, bot chia sẻ đọc trúng thì Facebook và Zalo nhớ thẻ đó rất lâu. */
export const dynamic = 'force-dynamic';

/** Thẻ chia sẻ và thân trang dùng chung một lượt đọc API. */
const openWheel = cache(() => getOpenWheel());

export function generateMetadata(): Promise<Metadata> {
  return wheelPageMetadata(openWheel);
}

type Search = Promise<Record<string, string | string[] | undefined>>;

async function OpenWheelView({ entry }: { entry: WheelAttribution | null }) {
  const wheel = await openWheel().catch(() => null);
  return <EventWheelView initial={wheel} entry={entry} />;
}

/**
 * Vòng quay nằm trong HTML đầu, không đợi JS tải xong rồi mới gọi API. Suspense: API chậm thì khung trang vẫn ra ngay. Khách không có cookie phiên
 * được vẽ thẳng bản khách (nút Đăng nhập bấm được trước khi hydrate); có cookie thì vẽ vòng quay với nút chờ, không chớp nút Đăng nhập.
 */
export default async function QuayQuaPage({ searchParams }: { searchParams: Search }) {
  const [jar, search] = await Promise.all([cookies(), searchParams]);
  const query = new URLSearchParams(Object.entries(search).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])));
  const view = (
    <Suspense
      fallback={
        <main data-skeleton="" className={`${PAGE_WIDE} pb-8`}>
          <PageHeader title="Quay quà" parentHref="/" />
          <p role="status" className="mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4 text-center">
            Đang mở vòng quay…
          </p>
        </main>
      }
    >
      <OpenWheelView entry={wheelAttributionFrom(query)} />
    </Suspense>
  );
  return jar.get(SESSION_COOKIE)?.value === '1' ? view : <PrebuiltGuest>{view}</PrebuiltGuest>;
}
