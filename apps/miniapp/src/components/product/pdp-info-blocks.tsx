import { Fragment, useId, useMemo, useState, type CSSProperties } from 'react';
import { ChevronDown } from 'lucide-react';
import { DESCRIPTION_SECTION_KEYS, DESCRIPTION_SECTION_TITLES, parseDescriptionSections } from '@tubutree/shared-types';
import { pdpDescriptionFolds, pdpSpecsCopy } from '@tubutree/app-core/commerce/pdp-quick-specs';
import { parseRichText, type RichBlock, type RichInline } from '@tubutree/app-core/rich-text';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { haptic } from '../../utils/haptic';
import { Badge } from '../ui/badge';
import { Text } from '../ui/text';
import { PdpDetailRow } from './pdp-detail-row';

export interface PdpIngredient {
  name: string;
  percentage?: string | null;
  benefit?: string | null;
}

// Chấm thẳng giữa dòng đầu của tên thành phần (body-sm), không phụ thuộc cỡ chữ máy.
const DOT: CSSProperties = {
  flex: '0 0 auto',
  width: 'var(--space-inline-sm)',
  height: 'var(--space-inline-sm)',
  marginTop: 'calc((var(--type-body-sm-size) * var(--type-body-sm-lh) - var(--space-inline-sm)) / 2)',
  borderRadius: 'var(--radius-pill)',
  background: 'var(--color-text-brand)',
};

/** Dòng "Thành phần" của dải Chi tiết sản phẩm: gập sẵn, chữ phụ là số thành phần; mở ra là đủ danh sách. */
export function PdpIngredients({ items }: { items: readonly PdpIngredient[] }) {
  if (items.length === 0) return null;
  return (
    <PdpDetailRow block="ingredients" title={fillCopy('pdp.ingredients')} hint={fillCopy('pdp.ingredientsCount', { n: items.length })}>
      <ul role="list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-sm)' }}>
        {items.map((ing, i) => (
          <li key={i} style={{ display: 'flex', gap: 'var(--space-inline-sm)' }}>
            <span aria-hidden="true" style={DOT} />
            <div style={{ flex: '1 1 auto', minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-inline-xs) var(--space-inline-sm)' }}>
                <Text variant="body-sm" style={{ fontWeight: 600 }}>
                  {ing.name}
                </Text>
                {ing.percentage && (
                  <Badge tone="brand" size="sm">
                    {ing.percentage}
                  </Badge>
                )}
              </div>
              {ing.benefit && (
                <Text variant="caption" tone="secondary" as="p">
                  {ing.benefit}
                </Text>
              )}
            </div>
          </li>
        ))}
      </ul>
    </PdpDetailRow>
  );
}

function Inlines({ items }: { items: readonly RichInline[] }) {
  return (
    <>
      {items.map((it, i) => {
        const text = it.italic ? <em>{it.text}</em> : it.text;
        return <Fragment key={i}>{it.bold ? <strong style={{ fontWeight: 600 }}>{text}</strong> : text}</Fragment>;
      })}
    </>
  );
}

/** Vẽ các khối của `parseRichText` bằng phần tử React (đoạn, tiêu đề, danh sách, đậm/nghiêng): không có đường nào đưa chuỗi HTML vào DOM. */
function RichTextView({ blocks }: { blocks: readonly RichBlock[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        const margin = i === 0 ? 0 : 'var(--space-stack-sm) 0 0';
        if ('items' in b) {
          const List = b.kind;
          return (
            <List key={i} style={{ margin, paddingLeft: 'var(--space-inset-page)', listStyle: b.kind === 'ol' ? 'decimal' : 'disc' }}>
              {b.items.map((it, j) => (
                <li key={j}>
                  <Inlines items={it} />
                </li>
              ))}
            </List>
          );
        }
        if (b.kind === 'h') {
          return (
            <h3 key={i} style={{ margin, font: 'inherit', fontWeight: 600, color: 'var(--color-text-primary)' }}>
              <Inlines items={b.inlines} />
            </h3>
          );
        }
        return (
          <p key={i} style={{ margin }}>
            <Inlines items={b.inlines} />
          </p>
        );
      })}
    </>
  );
}

/**
 * "Mô tả chi tiết" của khối Chi tiết sản phẩm, MỞ SẴN: chuỗi từ Pancake/WordPress có thể là HTML; đọc qua `parseRichText` rồi vẽ như chữ nên không bao giờ hiện
 * thẻ dạng chữ. Mô tả chuẩn 5 mục (`parseDescriptionSections`) vẽ thành 5 tiểu mục có tiêu đề. Mô tả dài (`pdpDescriptionFolds`) gập bớt ở chừng 6–7 dòng kèm nút
 * Xem thêm/Thu gọn; chữ đang gập vẫn ở trong cây. Cùng số đo với bản web (`pdp-sections.tsx`).
 */
export function PdpDescription({ text, lead }: { text: string | null | undefined; lead?: string | null }) {
  const titleId = useId();
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const sections = useMemo(() => parseDescriptionSections(text), [text]);
  // `lead`: mô tả ngắn nhiều ý (`pdpDescriptionLead`), đoạn đầu để phần Điểm nổi bật cắt bớt vẫn đọc được đủ. Mô tả 5 mục đã có Điểm nổi bật riêng.
  const blocks = useMemo<RichBlock[]>(() => [...(lead ? [{ kind: 'p' as const, inlines: [{ text: lead }] }] : []), ...parseRichText(text)], [lead, text]);
  const items = sections ? DESCRIPTION_SECTION_KEYS.filter((k) => (k === 'faq' ? sections.faq.length > 0 : sections[k].length > 0)) : [];
  if (sections ? items.length === 0 : blocks.length === 0) return null;
  const folds = pdpDescriptionFolds(sections ? [text ?? ''] : [lead ?? '', text ?? '']);
  return (
    <section data-pdp-block="description" data-testid="pdp-description" aria-labelledby={titleId} className="tubu-pdp-desc">
      <h3 id={titleId} className="tubu-pdp-subtitle">
        {fillCopy('pdp.descriptionRow')}
      </h3>
      <div id={bodyId} data-testid="pdp-description-body" className="tubu-pdp-desc-fold" data-folded={folds && !open ? '' : undefined}>
        {sections ? (
          items.map((k) => (
            <div key={k} data-testid={`pdp-desc-${k}`} className="tubu-pdp-desc-sec">
              <h4 className="tubu-pdp-desc-sec-title">{DESCRIPTION_SECTION_TITLES[k]}</h4>
              {k === 'faq' ? (
                <dl className="tubu-pdp-faq">
                  {sections.faq.map((f, i) => (
                    <div key={i}>
                      <dt>{f.q}</dt>
                      <dd>{f.a}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div style={{ whiteSpace: 'pre-line' }}>
                  <RichTextView blocks={parseRichText(sections[k])} />
                </div>
              )}
            </div>
          ))
        ) : (
          <div style={{ whiteSpace: 'pre-line' }}>
            <RichTextView blocks={blocks} />
          </div>
        )}
      </div>
      {folds && (
        <button
          type="button"
          data-testid="pdp-description-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          className="tubu-pdp-more tubu-press"
          onClick={() => {
            haptic('light');
            setOpen((o) => !o);
          }}
        >
          {pdpSpecsCopy(open ? 'less' : 'more')}
          <ChevronDown size={16} aria-hidden="true" className="tubu-pdp-more-chevron" />
        </button>
      )}
    </section>
  );
}
