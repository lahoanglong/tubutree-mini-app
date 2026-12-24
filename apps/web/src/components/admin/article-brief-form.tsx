'use client';

import {
  ARTICLE_BRIEF_FACT_MAX,
  ARTICLE_BRIEF_FACTS_MAX,
  ARTICLE_BRIEF_NOTE_MAX,
  ARTICLE_BRIEF_QUESTION_MAX,
  ARTICLE_BRIEF_SOURCES_MAX,
  ARTICLE_BRIEF_SOURCES_MIN,
  ARTICLE_BRIEF_TYPE_INFO,
  ARTICLE_BRIEF_TYPES,
  ARTICLE_OWN_FACT_KINDS,
  ARTICLE_OWN_FACT_LABEL,
  articleBriefProblems,
  type ArticleBrief,
  type ArticleBriefSource,
  type ArticleOwnFact,
  type ArticleOwnFactKind,
} from '@tubutree/shared-types';
import type { ArticleSourceItem } from './articles-api';
import { BTN_PRIMARY, BTN_XS_DANGER, BTN_XS_SECONDARY, chipClass, Field, INPUT_CLASS } from './ui';

const SOURCE_LABEL_MAX = 120;
const LINK_MAX = 2000;

const EMPTY_SOURCE: ArticleBriefSource = { label: '', url: '', note: '' };
const EMPTY_FACT: ArticleOwnFact = { kind: 'STAFF', detail: '', imageUrl: '' };

/** Phiếu mới, điền sẵn nguồn bài đang có và đủ số dòng tối thiểu. */
export function newBrief(sources: readonly ArticleSourceItem[] = []): ArticleBrief {
  const rows: ArticleBriefSource[] = sources.slice(0, ARTICLE_BRIEF_SOURCES_MAX).map((s) => ({ ...s, note: '' }));
  while (rows.length < ARTICLE_BRIEF_SOURCES_MIN) rows.push(EMPTY_SOURCE);
  return { question: '', type: 'GUIDE', sources: rows, ownFacts: [EMPTY_FACT] };
}

/** Bản gửi máy chủ: cắt khoảng trắng, bỏ dòng để trống hẳn; link ảnh chỉ đi kèm dòng ảnh. */
export const cleanBrief = (b: ArticleBrief): ArticleBrief => ({
  question: b.question.trim(),
  type: b.type,
  sources: b.sources.map((s) => ({ label: s.label.trim(), url: s.url.trim(), note: s.note?.trim() || null })).filter((s) => s.label || s.url || s.note),
  ownFacts: b.ownFacts
    .map((f) => ({ kind: f.kind, detail: f.detail.trim(), imageUrl: (f.kind === 'PHOTO' && f.imageUrl?.trim()) || null }))
    .filter((f) => f.detail || f.imageUrl),
});

const replaceAt = <T,>(list: readonly T[], i: number, patch: Partial<T>): T[] => list.map((x, j) => (j === i ? { ...x, ...patch } : x));
const without = <T,>(list: readonly T[], i: number): T[] => list.filter((_, j) => j !== i);

/** Phiếu người biên tập điền trước khi gọi AI, dùng cho cả "AI soạn bài SEO" và "AI soạn nháp". AI chỉ viết từ phiếu này và dữ liệu sản phẩm. */
export function ArticleBriefForm({
  value: b,
  onChange,
  onRun,
  runLabel,
  running,
  blockedBy = null,
}: {
  value: ArticleBrief;
  onChange: (next: ArticleBrief) => void;
  onRun: (brief: ArticleBrief) => void;
  runLabel: string;
  running: boolean;
  /** Điều kiện ngoài phiếu còn thiếu, vd chưa có từ khoá. */
  blockedBy?: string | null;
}) {
  const set = (patch: Partial<ArticleBrief>) => onChange({ ...b, ...patch });
  const ready = cleanBrief(b);
  const problem = articleBriefProblems(ready)[0] ?? blockedBy;

  return (
    <fieldset disabled={running} className="m-0 mt-2 flex min-w-0 flex-col gap-3 rounded-control border border-stone-200 p-3" data-testid="article-brief">
      <legend className="px-1 text-xs font-semibold text-stone-900">Phiếu soạn bài</legend>
      <Field label="Câu hỏi khách hỏi thật">
        <input className={INPUT_CLASS} value={b.question} maxLength={ARTICLE_BRIEF_QUESTION_MAX} onChange={(e) => set({ question: e.target.value })} placeholder="vd: Bình sữa bao lâu nên rửa một lần?" />
      </Field>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Loại bài">
        {ARTICLE_BRIEF_TYPES.map((t) => (
          <button key={t} type="button" aria-pressed={b.type === t} className={chipClass(b.type === t)} onClick={() => set({ type: t })}>
            {ARTICLE_BRIEF_TYPE_INFO[t].label}
          </button>
        ))}
      </div>

      <div>
        <p className="text-xs font-medium text-stone-700">
          Nguồn ({ARTICLE_BRIEF_SOURCES_MIN} đến {ARTICLE_BRIEF_SOURCES_MAX}). AI không mở link: nguồn thiếu ý chính sẽ không được dùng để viết.
        </p>
        <ol className="mt-1 flex flex-col gap-2">
          {b.sources.map((s, i) => (
            <li key={i} className="grid gap-1 border-b border-stone-100 pb-2 md:grid-cols-2">
              <input
                aria-label={`Phiếu: tên nguồn ${i + 1}`}
                className={INPUT_CLASS}
                value={s.label}
                maxLength={SOURCE_LABEL_MAX}
                onChange={(e) => set({ sources: replaceAt(b.sources, i, { label: e.target.value }) })}
                placeholder={`Tên nguồn ${i + 1}`}
              />
              <input
                aria-label={`Phiếu: link nguồn ${i + 1}`}
                className={INPUT_CLASS}
                type="url"
                inputMode="url"
                value={s.url}
                maxLength={LINK_MAX}
                onChange={(e) => set({ sources: replaceAt(b.sources, i, { url: e.target.value }) })}
                placeholder="https://…"
              />
              <textarea
                aria-label={`Phiếu: ý chính nguồn ${i + 1}`}
                className={`${INPUT_CLASS} md:col-span-2`}
                rows={2}
                value={s.note ?? ''}
                maxLength={ARTICLE_BRIEF_NOTE_MAX}
                onChange={(e) => set({ sources: replaceAt(b.sources, i, { note: e.target.value }) })}
                placeholder="Ý chính bạn đọc được ở nguồn này"
              />
              {b.sources.length > ARTICLE_BRIEF_SOURCES_MIN && (
                <button type="button" className={`${BTN_XS_DANGER} justify-self-end md:col-span-2`} aria-label={`Phiếu: bỏ nguồn ${i + 1}`} onClick={() => set({ sources: without(b.sources, i) })}>
                  Bỏ
                </button>
              )}
            </li>
          ))}
        </ol>
        {b.sources.length < ARTICLE_BRIEF_SOURCES_MAX && (
          <button type="button" className={`${BTN_XS_SECONDARY} mt-1`} aria-label="Phiếu: thêm nguồn" onClick={() => set({ sources: [...b.sources, EMPTY_SOURCE] })}>
            + Nguồn
          </button>
        )}
      </div>

      <div>
        <p className="text-xs font-medium text-stone-700">Thông tin riêng của Tubu (ít nhất 1). Không ghi tên, số điện thoại của khách.</p>
        <ol className="mt-1 flex flex-col gap-2">
          {b.ownFacts.map((f, i) => (
            <li key={i} className="grid gap-1 border-b border-stone-100 pb-2 md:grid-cols-[1fr_2fr]">
              <select
                aria-label={`Phiếu: loại thông tin ${i + 1}`}
                className={`${INPUT_CLASS} self-start`}
                value={f.kind}
                onChange={(e) => set({ ownFacts: replaceAt(b.ownFacts, i, { kind: e.target.value as ArticleOwnFactKind }) })}
              >
                {ARTICLE_OWN_FACT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {ARTICLE_OWN_FACT_LABEL[k]}
                  </option>
                ))}
              </select>
              <textarea
                aria-label={`Phiếu: thông tin riêng ${i + 1}`}
                className={INPUT_CLASS}
                rows={2}
                value={f.detail}
                maxLength={ARTICLE_BRIEF_FACT_MAX}
                onChange={(e) => set({ ownFacts: replaceAt(b.ownFacts, i, { detail: e.target.value }) })}
                placeholder={f.kind === 'PHOTO' ? 'Ảnh chụp gì' : 'Nội dung'}
              />
              {f.kind === 'PHOTO' && (
                <input
                  aria-label={`Phiếu: link ảnh ${i + 1}`}
                  className={`${INPUT_CLASS} md:col-span-2`}
                  type="url"
                  inputMode="url"
                  value={f.imageUrl ?? ''}
                  maxLength={LINK_MAX}
                  onChange={(e) => set({ ownFacts: replaceAt(b.ownFacts, i, { imageUrl: e.target.value }) })}
                  placeholder="Link ảnh https://…"
                />
              )}
              {b.ownFacts.length > 1 && (
                <button type="button" className={`${BTN_XS_DANGER} justify-self-end md:col-span-2`} aria-label={`Phiếu: bỏ thông tin ${i + 1}`} onClick={() => set({ ownFacts: without(b.ownFacts, i) })}>
                  Bỏ
                </button>
              )}
            </li>
          ))}
        </ol>
        {b.ownFacts.length < ARTICLE_BRIEF_FACTS_MAX && (
          <button type="button" className={`${BTN_XS_SECONDARY} mt-1`} aria-label="Phiếu: thêm thông tin" onClick={() => set({ ownFacts: [...b.ownFacts, EMPTY_FACT] })}>
            + Thông tin
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN_PRIMARY} disabled={running || problem !== null} onClick={() => onRun(ready)}>
          {running ? 'AI đang soạn… (tới 1 phút)' : runLabel}
        </button>
        {problem && (
          <p className="text-xs text-stone-600" data-testid="brief-problem">
            {problem}.
          </p>
        )}
      </div>
    </fieldset>
  );
}
