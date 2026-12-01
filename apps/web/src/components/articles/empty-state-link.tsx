'use client';

import { useRouter } from 'next/navigation';
import { EmptyState } from '@/components/mini';

/** Trạng thái rỗng của Cẩm nang (chưa có bài, bài đã gỡ): minh hoạ lá, một nút đi tới `href`. */
export function EmptyStateLink({ heading, body, ctaLabel, href }: { heading: string; body: string; ctaLabel: string; href: string }) {
  const router = useRouter();
  return (
    <div className="px-2 py-6">
      <EmptyState art="sprout" heading={heading} body={body} ctaLabel={ctaLabel} onCta={() => router.push(href)} />
    </div>
  );
}
