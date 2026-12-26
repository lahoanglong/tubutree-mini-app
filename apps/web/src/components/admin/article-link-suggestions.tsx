'use client';

import { useQuery } from '@tanstack/react-query';
import { articleLinkPaths, hasArticleLink, insertArticleLink } from '@tubutree/app-core/content/article-link-insert';
import { PLAN_MAX_LINKS } from '@tubutree/app-core/content/article-link-plan';
import { loadErrorText } from '@/lib/admin-error-text';
import { BTN_XS_SECONDARY, ListSkeleton, LoadError } from '@/components/admin/ui';
import { ARTICLES_KEY, listArticleLinkSuggestions, type ArticleLinkSuggestion } from './articles-api';

const KIND: Record<ArticleLinkSuggestion['kind'], string> = { article: 'Bài', topic: 'Chủ đề', product: 'Sản phẩm', page: 'Trang' };

/**
 * Danh sách gợi ý liên kết của một bài. Máy chủ tính trên bản đã lưu (`version`), còn "Chèn" sửa chữ đang soạn: trạng thái từng dòng suy thẳng từ `bodyHtml`,
 * nên người soạn xoá liên kết hay sửa câu thì nút đổi theo ngay. Bài đủ liên kết thì chỉ còn các dòng đã chèn, để người soạn đổi ý mà gỡ.
 */
export function ArticleLinkSuggestions({
  articleId,
  version,
  bodyHtml,
  disabled,
  onInsert,
}: {
  articleId: string;
  version: string | null;
  bodyHtml: string;
  disabled: boolean;
  onInsert: (html: string) => void;
}) {
  const full = articleLinkPaths(bodyHtml).size >= PLAN_MAX_LINKS;
  const q = useQuery({ queryKey: [...ARTICLES_KEY, articleId, 'links', version], queryFn: () => listArticleLinkSuggestions(articleId), staleTime: Infinity, enabled: !full });
  const rows = (q.data ?? []).filter((s) => !full || hasArticleLink(bodyHtml, s.href));

  return (
    <div data-testid="link-suggestions" className="mt-2 rounded-control border border-stone-200 p-3">
      {full && (
        <p role="status" className="text-xs text-stone-600">
          Bài đã đủ {PLAN_MAX_LINKS} liên kết tới trang Tubu Tree. Thêm nữa dễ rối nên không gợi ý tiếp.
        </p>
      )}
      {full && rows.length === 0 ? null : q.isPending ? (
        <ListSkeleton label="Đang tìm gợi ý liên kết" rows={3} className="h-12" />
      ) : q.isError ? (
        <LoadError message={loadErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />
      ) : q.data.length === 0 ? (
        <p className="text-xs text-stone-600">Chưa tìm thấy cụm chữ nào hợp để gắn liên kết.</p>
      ) : (
        <>
          <p className="text-xs text-stone-600">Tính theo bản đã lưu. Chèn xong nhớ bấm Lưu.</p>
          <ul className="divide-y divide-stone-100">
            {rows.map((s) => {
              const next = insertArticleLink(bodyHtml, s);
              const inserted = next === null && hasArticleLink(bodyHtml, s.href);
              return (
                <li key={s.href} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="break-words text-stone-900">
                      <strong className="font-semibold">{s.anchor}</strong>
                      {' → '}
                      <a href={s.href} target="_blank" rel="noopener" className="text-forest-700 underline">
                        {KIND[s.kind]}: {s.label}
                      </a>
                    </p>
                    <p className="line-clamp-2 break-words text-xs text-stone-600" title={s.context}>
                      “{s.context}”
                    </p>
                    <p className="text-xs text-stone-500">{next === null && !inserted ? 'Câu này đã sửa. Lưu bài để tìm lại.' : s.reason}</p>
                  </div>
                  <button
                    type="button"
                    className={BTN_XS_SECONDARY}
                    disabled={disabled || next === null}
                    aria-label={`${inserted ? 'Đã chèn' : 'Chèn'} liên kết cho "${s.anchor}"`}
                    onClick={() => next !== null && onInsert(next)}
                  >
                    {inserted ? 'Đã chèn' : 'Chèn'}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
