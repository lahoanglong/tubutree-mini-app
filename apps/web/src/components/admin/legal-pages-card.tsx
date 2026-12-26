'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import type { ConfigRow } from '@/lib/admin-client';
import { LEGAL_PAGES, LEGAL_SLUGS, type LegalSlug } from '@/lib/legal';
import { LegalMarkdown } from '@/components/legal-markdown';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT_CLASS } from './ui';
import { configText, useConfigTextDrafts } from './use-config-text-drafts';

const LEGAL_MAX = 50_000;

/** Tám bài chính sách, mỗi bài một dòng gập; mở ra để soạn, xem trước và lưu. */
export function LegalPagesCard({ rows }: { rows: ConfigRow[] | undefined }) {
  const { valueOf, dirty, setValue, save, msg } = useConfigTextDrafts(rows);
  const [open, setOpen] = useState<Partial<Record<LegalSlug, boolean>>>({});
  const [previewing, setPreviewing] = useState<Partial<Record<LegalSlug, boolean>>>({});
  const baseId = useId();

  return (
    <section aria-labelledby="legal-pages-title" data-legal-pages className="rounded-card border border-stone-200 bg-stone-0 px-4 shadow-card">
      <h2 id="legal-pages-title" className="sr-only">Trang chính sách</h2>
      <div className="divide-y divide-stone-200">
        {LEGAL_SLUGS.map((slug) => {
          const key = `legal.${slug}`;
          const value = valueOf(key);
          const isOpen = open[slug] === true;
          const shown = previewing[slug];
          const bodyId = `${baseId}-${slug}`;
          const state = !rows ? '' : dirty(key) ? 'Chưa lưu' : configText(rows, key).trim() ? 'Đã soạn' : 'Bản nháp';
          return (
            <div key={slug} data-legal={slug}>
              <h3>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={bodyId}
                  onClick={() => setOpen((o) => ({ ...o, [slug]: !isOpen }))}
                  className="flex min-h-[44px] w-full items-center justify-between gap-3 py-2 text-left"
                >
                  <span className="min-w-0 text-sm font-semibold text-stone-900">{LEGAL_PAGES[slug].title}</span>
                  <span className={`flex shrink-0 items-center gap-1.5 text-xs ${state === 'Chưa lưu' ? 'font-medium text-warning-fg' : 'text-stone-600'}`}>
                    {state}
                    <ChevronDown aria-hidden className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </span>
                </button>
              </h3>
              <div id={bodyId} hidden={!isOpen} className="pb-4">
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <p className="text-xs text-stone-600">Viết dạng markdown: # cho tiêu đề, - cho gạch đầu dòng. Để trống thì khách thấy bản nháp có sẵn.</p>
                  <Link href={`/chinh-sach/${slug}`} target="_blank" className="inline-flex min-h-[44px] items-center text-xs font-medium text-forest-700 underline sm:min-h-[36px]">
                    Xem trang khách thấy
                  </Link>
                </div>
                {shown ? (
                  <div data-legal-preview={slug} className="mt-2 max-h-96 overflow-auto rounded-control border border-stone-200 bg-stone-50 p-3">
                    {value.trim() ? <LegalMarkdown source={value} /> : <p className="text-sm text-stone-500">Đang để trống. Khách thấy bản nháp có sẵn.</p>}
                  </div>
                ) : (
                  <textarea
                    aria-label={LEGAL_PAGES[slug].title}
                    rows={12}
                    value={value}
                    onChange={(e) => setValue(key, e.target.value)}
                    className={`${INPUT_CLASS} mt-2 font-mono text-xs`}
                  />
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => setPreviewing((p) => ({ ...p, [slug]: !p[slug] }))} className={BTN_SECONDARY}>
                    {shown ? 'Quay lại soạn' : 'Xem trước'}
                  </button>
                  <button type="button" disabled={!dirty(key) || save.isPending || value.length > LEGAL_MAX} onClick={() => save.mutate([key])} className={BTN_PRIMARY}>
                    Lưu
                  </button>
                  <span className={`text-xs ${value.length > LEGAL_MAX ? 'text-danger-fg' : 'text-stone-500'}`}>{value.length} / 50.000 ký tự</span>
                  {msg && msg.key === key && (
                    <span role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <p className="border-t border-stone-200 py-3 text-xs text-stone-500">Trang khách cập nhật sau tối đa 5 phút.</p>
    </section>
  );
}
