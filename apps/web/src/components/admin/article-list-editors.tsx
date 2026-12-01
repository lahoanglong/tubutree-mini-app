'use client';

import type { ArticleFaqItem, ArticleSourceItem } from './articles-api';
import { BTN_XS_DANGER, BTN_XS_SECONDARY, INPUT_CLASS } from './ui';

/** Các trần dưới đây khớp `dto/article.dto.ts` của API (spec `input-limits.spec.ts` đối chiếu từng ô). */
export const FAQ_MAX = 8;
const FAQ_Q_MAX = 200;
const FAQ_A_MAX = 1000;
export const SOURCES_MAX = 10;
const SOURCE_LABEL_MAX = 120;
const SOURCE_URL_MAX = 2000;

/** Cùng luật với `ArticleSourceDto.url`: chỉ link http(s). */
export const SOURCE_URL_RE = /^https?:\/\/[^\s/\\]\S*$/i;

const blankFaq = (f: ArticleFaqItem) => f.q.trim() === '' && f.a.trim() === '';
const blankSource = (s: ArticleSourceItem) => s.label.trim() === '' && s.url.trim() === '';

/** Bỏ dòng để trống hẳn trước khi lưu (máy chủ không nhận câu hỏi hay nguồn rỗng). */
export const cleanFaq = (items: readonly ArticleFaqItem[]): ArticleFaqItem[] => items.filter((f) => !blankFaq(f)).map((f) => ({ q: f.q.trim(), a: f.a.trim() }));
export const cleanSources = (items: readonly ArticleSourceItem[]): ArticleSourceItem[] =>
  items.filter((s) => !blankSource(s)).map((s) => ({ label: s.label.trim(), url: s.url.trim() }));

/** Dòng còn thiếu một nửa (có câu hỏi mà chưa có trả lời, nguồn chưa có link http(s)...): chưa lưu được. */
export const faqIncomplete = (items: readonly ArticleFaqItem[]): boolean => items.some((f) => !blankFaq(f) && (f.q.trim() === '' || f.a.trim() === ''));
export const sourcesIncomplete = (items: readonly ArticleSourceItem[]): boolean =>
  items.some((s) => !blankSource(s) && (s.label.trim() === '' || !SOURCE_URL_RE.test(s.url.trim())));

export function FaqEditor({ items, onChange, disabled }: { items: ArticleFaqItem[]; onChange: (next: ArticleFaqItem[]) => void; disabled?: boolean }) {
  const patch = (i: number, p: Partial<ArticleFaqItem>) => onChange(items.map((f, j) => (j === i ? { ...f, ...p } : f)));
  return (
    <div>
      <span className="text-xs font-medium text-stone-700">
        Câu hỏi thường gặp ({items.length}/{FAQ_MAX}), hiện cuối bài và lên Google
      </span>
      {items.length > 0 && (
        <ol className="mt-1 flex flex-col gap-2">
          {items.map((f, i) => (
            <li key={i} className="flex flex-col gap-1 rounded-control border border-stone-200 p-2">
              <input
                aria-label={`Câu hỏi ${i + 1}`}
                className={INPUT_CLASS}
                value={f.q}
                maxLength={FAQ_Q_MAX}
                disabled={disabled}
                onChange={(e) => patch(i, { q: e.target.value })}
                placeholder="Câu hỏi"
              />
              <textarea
                aria-label={`Trả lời ${i + 1}`}
                className={INPUT_CLASS}
                rows={3}
                value={f.a}
                maxLength={FAQ_A_MAX}
                disabled={disabled}
                onChange={(e) => patch(i, { a: e.target.value })}
                placeholder="Trả lời ngắn, nói thẳng vào ý"
              />
              <button type="button" className={`${BTN_XS_DANGER} self-end`} disabled={disabled} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                Bỏ câu {i + 1}
              </button>
            </li>
          ))}
        </ol>
      )}
      {items.length < FAQ_MAX && (
        <button type="button" className={`${BTN_XS_SECONDARY} mt-1`} disabled={disabled} onClick={() => onChange([...items, { q: '', a: '' }])}>
          Thêm câu hỏi
        </button>
      )}
    </div>
  );
}

export function SourcesEditor({ items, onChange, disabled }: { items: ArticleSourceItem[]; onChange: (next: ArticleSourceItem[]) => void; disabled?: boolean }) {
  const patch = (i: number, p: Partial<ArticleSourceItem>) => onChange(items.map((s, j) => (j === i ? { ...s, ...p } : s)));
  return (
    <div>
      <span className="text-xs font-medium text-stone-700">
        Nguồn tham khảo ({items.length}/{SOURCES_MAX}), hiện cuối bài kèm link
      </span>
      {items.length > 0 && (
        <ol className="mt-1 flex flex-col gap-2">
          {items.map((s, i) => {
            const badUrl = s.url.trim() !== '' && !SOURCE_URL_RE.test(s.url.trim());
            return (
              <li key={i} className="flex flex-col gap-1 rounded-control border border-stone-200 p-2">
                <input
                  aria-label={`Tên nguồn ${i + 1}`}
                  className={INPUT_CLASS}
                  value={s.label}
                  maxLength={SOURCE_LABEL_MAX}
                  disabled={disabled}
                  onChange={(e) => patch(i, { label: e.target.value })}
                  placeholder="Tên nguồn, vd Bộ Y tế"
                />
                <input
                  aria-label={`Link nguồn ${i + 1}`}
                  className={INPUT_CLASS}
                  type="url"
                  inputMode="url"
                  value={s.url}
                  maxLength={SOURCE_URL_MAX}
                  disabled={disabled}
                  aria-invalid={badUrl}
                  onChange={(e) => patch(i, { url: e.target.value })}
                  placeholder="https://…"
                />
                {badUrl && <span className="text-[11px] text-danger-fg">Link phải bắt đầu bằng http:// hoặc https://</span>}
                <button type="button" className={`${BTN_XS_DANGER} self-end`} disabled={disabled} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                  Bỏ nguồn {i + 1}
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {items.length < SOURCES_MAX && (
        <button type="button" className={`${BTN_XS_SECONDARY} mt-1`} disabled={disabled} onClick={() => onChange([...items, { label: '', url: '' }])}>
          Thêm nguồn
        </button>
      )}
    </div>
  );
}
