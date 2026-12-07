'use client';

import { useId, useState } from 'react';
import type { ArticleHeading } from '@/lib/article-reader';
import { READER_COPY as C } from '@/lib/article-reader-copy';

/** Ít đề mục hơn mức này thì không cần mục lục. */
export const TOC_MIN_HEADINGS = 3;

/**
 * Mục lục của bài (các h2). Điện thoại: thu gọn mặc định, nút bấm mở ra; từ md trở lên luôn mở sẵn (nút ẩn). Chọn một mục thì nhảy tới đề mục (link #id)
 * và mục lục gập lại để khỏi che bài.
 */
export function ArticleToc({ headings }: { headings: readonly ArticleHeading[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (headings.length < TOC_MIN_HEADINGS) return null;
  return (
    <nav aria-label={C.tocTitle} data-testid="article-toc" className="mt-4 rounded-card border border-stone-200 bg-stone-0 px-4 py-3">
      <p className="m-0 hidden font-semibold text-stone-900 md:block" style={{ fontSize: 'var(--type-title-sm-size)' }}>
        {C.tocTitle}
      </p>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center justify-between bg-transparent p-0 text-left font-semibold text-stone-900 md:hidden"
        style={{ fontSize: 'var(--type-title-sm-size)' }}
      >
        <span>{open ? C.tocClose : C.tocOpen}</span>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" style={{ transform: open ? 'rotate(180deg)' : undefined }}>
          <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <ol id={listId} className={`${open ? 'block' : 'hidden'} m-0 mt-2 flex-col gap-1 p-0 md:mt-2 md:block`} style={{ listStyle: 'none' }}>
        {headings.map((h, i) => (
          <li key={h.id}>
            <a href={`#${h.id}`} onClick={() => setOpen(false)} className="inline-flex min-h-11 items-center text-stone-800 underline-offset-2 hover:underline" style={{ fontSize: 'var(--type-body-md-size)' }}>
              {`${i + 1}. ${h.text}`}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
