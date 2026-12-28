'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { actionErrorText } from '@/lib/admin-error-text';
import { BTN_XS_PRIMARY, BTN_XS_SECONDARY } from '@/components/admin/ui';
import { saveTitle, suggestTitles } from './article-autopilot-api';
import { ARTICLES_KEY } from './articles-api';

/** Gợi ý tiêu đề cho bài đang đăng ít người đọc: bấm mới gọi AI, chọn một câu mới đổi tiêu đề. */
export function ArticleTitleHelp({ articleId, title }: { articleId: string; title: string }) {
  const qc = useQueryClient();
  const ask = useMutation({ mutationFn: () => suggestTitles(articleId), onMutate: () => { save.reset(); } });
  const save = useMutation({
    mutationFn: (v: { title: string; updatedAt: string }) => saveTitle(articleId, v.title, v.updatedAt),
    // Bài vừa bị người khác sửa thì mốc đang giữ đã cũ: bỏ gợi ý để hỏi lại được.
    onError: () => { ask.reset(); },
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['admin', 'article-health'] }), qc.invalidateQueries({ queryKey: ARTICLES_KEY })]),
  });
  const error = save.error ?? ask.error;
  return (
    <div className="mt-2">
      {ask.data ? (
        <ul aria-label={`Tiêu đề gợi ý cho ${title}`} className="flex flex-col gap-2">
          {ask.data.titles.map((t) => (
            <li key={t} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 break-words text-sm text-stone-900">{t}</span>
              <button type="button" className={`${BTN_XS_PRIMARY} shrink-0`} disabled={save.isPending} aria-label={`Dùng tiêu đề ${t}`} onClick={() => save.mutate({ title: t, updatedAt: ask.data.updatedAt })}>
                Dùng
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <button type="button" className={BTN_XS_SECONDARY} disabled={ask.isPending} aria-label={`Gợi ý tiêu đề cho ${title}`} onClick={() => ask.mutate()}>
          {ask.isPending ? 'Đang nghĩ…' : 'Gợi ý tiêu đề'}
        </button>
      )}
      {error && (
        <p role="alert" className="mt-1 text-xs text-danger-fg">
          {actionErrorText(error)}
        </p>
      )}
    </div>
  );
}
