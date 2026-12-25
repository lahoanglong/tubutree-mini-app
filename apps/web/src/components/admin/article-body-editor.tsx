'use client';

import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ARTICLE_BODY_MAX, ARTICLE_PRODUCTS_MAX, parseArticleHtml } from '@tubutree/shared-types';
import { productTokenSlugs } from '@tubutree/app-core/content/article-product-tokens';
import type { AdminProductHit } from '@/lib/admin-client';
import { ProductPicker } from '@/components/admin/product-picker';
import { BTN_XS_SECONDARY, INPUT_CLASS } from '@/components/admin/ui';
import { insertBlock, insertProduct, type InsertKind, type TextEdit } from './article-insert';

const BLOCKS: readonly { kind: InsertKind; label: string }[] = [
  { kind: 'h2', label: 'Tiêu đề mục' },
  { kind: 'h3', label: 'Tiêu đề nhỏ' },
  { kind: 'p', label: 'Đoạn văn' },
  { kind: 'ul', label: 'Gạch đầu dòng' },
  { kind: 'ol', label: 'Đánh số' },
];

export interface AttachedProduct {
  id: string;
  label: string;
  slug: string | null;
  onSale: boolean;
}

/** Ô HTML của thân bài kèm nút chèn. Người viết vẫn gõ HTML như cũ; nút chỉ đỡ phần gõ thẻ. */
export function ArticleBodyEditor({
  value,
  onChange,
  attached,
  onAttach,
}: {
  value: string;
  onChange: (html: string) => void;
  attached: readonly AttachedProduct[];
  /** Món tìm thêm ở nút "Sản phẩm": nơi dùng gắn luôn vào bài nếu còn chỗ. */
  onAttach: (hit: AdminProductHit) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Chưa chạm ô chữ thì vị trí con trỏ của trình duyệt không nói lên ý người viết: chèn cuối bài.
  const touched = useRef(false);
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const selection = (): [number, number] => {
    const el = ref.current;
    return el && touched.current ? [el.selectionStart, el.selectionEnd] : [value.length, value.length];
  };

  const write = (edit: TextEdit): boolean => {
    const el = ref.current;
    if (!el) return false;
    if (value.length - (edit.to - edit.from) + edit.text.length > ARTICLE_BODY_MAX) {
      setNote('Bài đã dài tới mức tối đa, không chèn thêm được.');
      return false;
    }
    setNote(null);
    el.focus();
    el.setSelectionRange(edit.from, edit.to);
    // `insertText` giữ được Ctrl+Z của trình duyệt; gán thẳng giá trị thì mất lịch sử hoàn tác.
    const native = typeof document.execCommand === 'function' && document.execCommand('insertText', false, edit.text);
    if (!native) flushSync(() => onChange(value.slice(0, edit.from) + edit.text + value.slice(edit.to)));
    el.setSelectionRange(edit.selStart, edit.selEnd);
    touched.current = true;
    return true;
  };

  const addProduct = (slug: string): boolean => {
    const used = productTokenSlugs(parseArticleHtml(value));
    if (used.includes(slug)) {
      setNote('Món này đã có thẻ trong bài.');
      return false;
    }
    if (used.length >= ARTICLE_PRODUCTS_MAX) {
      setNote(`Mỗi bài hiện tối đa ${ARTICLE_PRODUCTS_MAX} thẻ sản phẩm. Xoá bớt một thẻ rồi chèn lại.`);
      return false;
    }
    const done = write(insertProduct(value, selection()[1], slug));
    if (done) setPicking(false);
    return done;
  };

  const onPickHit = (hit: AdminProductHit | null) => {
    if (!hit) return;
    if (!hit.isActive) {
      setNote('Món này đang ẩn nên khách không thấy thẻ. Chọn món đang bán.');
      return;
    }
    if (addProduct(hit.slug)) onAttach(hit);
  };

  return (
    <div className="mt-1 flex flex-col gap-2">
      <div role="group" aria-label="Chèn vào nội dung" className="flex flex-wrap gap-2">
        {BLOCKS.map(({ kind, label }) => (
          <button key={kind} type="button" className={BTN_XS_SECONDARY} onClick={() => write(insertBlock(value, ...selection(), kind))}>
            {label}
          </button>
        ))}
        <button type="button" className={BTN_XS_SECONDARY} aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
          Sản phẩm
        </button>
      </div>
      {picking && (
        <div className="flex flex-col gap-2 rounded-control border border-stone-200 bg-stone-50 p-3">
          {attached.map(
            (p) =>
              p.slug && (
                <button key={p.id} type="button" aria-label={`Chèn thẻ ${p.label}`} className={`${BTN_XS_SECONDARY} max-w-full self-start text-left`} disabled={!p.onSale} onClick={() => addProduct(p.slug!)}>
                  <span className="min-w-0 break-words">
                    {p.label}
                    {!p.onSale && ' (đang ẩn)'}
                  </span>
                </button>
              ),
          )}
          <ProductPicker mode="product" label="Tìm sản phẩm để chèn" value={null} onChange={() => undefined} onPickHit={onPickHit} />
        </div>
      )}
      {note && (
        <p role="alert" className="text-xs text-danger-fg">
          {note}
        </p>
      )}
      <textarea
        ref={ref}
        aria-label="Nội dung (HTML)"
        className={`${INPUT_CLASS} font-mono`}
        rows={18}
        value={value}
        maxLength={ARTICLE_BODY_MAX}
        onFocus={() => {
          touched.current = true;
        }}
        onChange={(e) => onChange(e.target.value)}
        placeholder={'<p>Đoạn mở đầu…</p>\n<h2>Mục 1</h2>\n<p>…</p>'}
      />
    </div>
  );
}
