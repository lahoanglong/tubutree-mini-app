'use client';

import { useEffect } from 'react';
import { trackContent } from '@/lib/content-tracker';

/** Không vẽ gì: ghi một lượt xem bài (theo slug) và nhớ bài là nội dung chạm cuối của khách. */
export function ArticleViewTracker({ slug }: { slug: string }) {
  useEffect(() => {
    trackContent({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: slug });
  }, [slug]);
  return null;
}
