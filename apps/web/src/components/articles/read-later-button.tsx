'use client';

import { useEffect, useState } from 'react';
import { Bookmark } from 'lucide-react';
import { isReadLater, toggleReadLater, type ReadLaterStore } from '@tubutree/app-core/guide/read-later';
import { fillCopy } from '@tubutree/app-core/shop-copy';

export function readLaterStore(): ReadLaterStore | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Nút "Lưu đọc sau" của bài (ghi ở máy này, không cần đăng nhập). Chưa biết trạng thái lưu thì chưa vẽ để khỏi nhấp nháy khi tải trang. */
export function ReadLaterButton({ slug, title }: { slug: string; title: string }) {
  const [saved, setSaved] = useState<boolean | null>(null);
  useEffect(() => setSaved(isReadLater(slug, readLaterStore())), [slug]);
  if (saved === null) return null;
  return (
    <button
      type="button"
      aria-pressed={saved}
      onClick={() => setSaved(toggleReadLater({ slug, title }, Date.now(), readLaterStore()).some((e) => e.slug === slug))}
      className="tubu-press inline-flex min-h-11 items-center gap-1.5 px-1 text-sm font-semibold text-[color:var(--color-text-brand)]"
    >
      <Bookmark className="h-4 w-4" aria-hidden="true" fill={saved ? 'currentColor' : 'none'} />
      {saved ? fillCopy('guide.saved') : fillCopy('guide.saveLater')}
    </button>
  );
}
