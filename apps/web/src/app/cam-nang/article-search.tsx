'use client';

import { useEffect, useId, useState } from 'react';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { ArticlePage } from '@/lib/articles';
import { ArticleList } from './article-list';

const DEBOUNCE_MS = 300;
const MAX_LENGTH = 80;

/** Ô tìm trong Cẩm nang rồi danh sách: ô trống thì là danh sách mới nhất do máy chủ dựng; có chữ thì tìm theo từ khoá (không phân biệt dấu, hoa/thường). */
export function ArticleSearch({ initial }: { initial: ArticlePage }) {
  const id = useId();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text]);
  return (
    <div>
      <form
        role="search"
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(text.trim());
        }}
      >
        <label htmlFor={id} className="sr-only">
          {fillCopy('guide.searchLabel')}
        </label>
        <input
          id={id}
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_LENGTH}
          placeholder={fillCopy('guide.searchPlaceholder')}
          autoComplete="off"
          enterKeyHint="search"
          className="min-h-11 min-w-0 flex-1 rounded-control border border-stone-450 bg-stone-0 px-3 text-sm text-stone-900 placeholder:text-stone-500"
        />
        {text !== '' && (
          <button type="button" className="tubu-press min-h-11 px-3 text-sm font-semibold text-[color:var(--color-text-brand)]" onClick={() => { setText(''); setQ(''); }}>
            {fillCopy('guide.searchClear')}
          </button>
        )}
      </form>
      <div className="mt-3">
        <ArticleList key={q} initial={initial} {...(q ? { q } : {})} />
      </div>
    </div>
  );
}
