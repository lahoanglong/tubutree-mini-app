'use client';

import { useEffect, useRef, useState } from 'react';
import { READER_COPY as C } from '@/lib/article-reader-copy';

type Note = 'done' | 'fail' | null;
const NOTE_MS = 2500;

/** Một kiểu cho các nút công cụ đứng cạnh nhau dưới tên bài. */
export const ARTICLE_TOOL_CLASS =
  'inline-flex min-h-11 items-center gap-2 rounded-control border border-stone-450 bg-stone-0 px-4 text-[length:var(--type-body-sm-size)] font-semibold text-stone-800 transition active:scale-[0.97] motion-reduce:active:scale-100';

/**
 * Nút "Chia sẻ" của bài. Máy có `navigator.share` (điện thoại) mở bảng chia sẻ của máy; không có (hoặc bảng lỗi) thì sao chép link và báo ngắn.
 * Khách tự đóng bảng chia sẻ (AbortError) thì im lặng. Link là địa chỉ tuyệt đối của chính trang bài, không kèm tham số theo dõi.
 */
export function ArticleShare({ title, path }: { title: string; path: string }) {
  const [note, setNote] = useState<Note>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const show = (n: Exclude<Note, null>) => {
    setNote(n);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(null), NOTE_MS);
  };

  const copy = async (url: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(url);
      show('done');
    } catch {
      show('fail');
    }
  };

  const press = async () => {
    const url = new URL(path, window.location.origin).toString();
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url });
        return;
      } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') return;
      }
    }
    await copy(url);
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" data-testid="article-share" onClick={() => void press()} className={ARTICLE_TOOL_CLASS}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="3.5" r="1.8" />
          <circle cx="4" cy="8" r="1.8" />
          <circle cx="12" cy="12.5" r="1.8" />
          <path d="M5.6 7.1l4.8-2.7M5.6 8.9l4.8 2.7" />
        </svg>
        {C.share}
      </button>
      <span role="status" className="text-sm text-stone-700">
        {note === 'done' ? C.shareDone : note === 'fail' ? C.shareFail : ''}
      </span>
    </div>
  );
}
