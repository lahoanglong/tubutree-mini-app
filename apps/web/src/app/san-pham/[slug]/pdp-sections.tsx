'use client';

import { Fragment, useId, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronDown, Star } from 'lucide-react';
import { DESCRIPTION_SECTION_KEYS, DESCRIPTION_SECTION_TITLES, parseDescriptionSections } from '@tubutree/shared-types';
import { pdpDescriptionFolds, pdpSpecsCopy } from '@tubutree/app-core/commerce/pdp-quick-specs';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { formatRating } from '@tubutree/app-core/commerce/card-meta';
import { LEGAL_PAGES } from '@tubutree/app-core/legal';
import { parseRichText, type RichBlock, type RichInline } from '@tubutree/app-core/rich-text';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { withoutShownUsage } from '@tubutree/app-core/commerce/pdp-origin';
import { ProductTrustStrip } from '@/components/mini/product-trust-strip';
import { RefillLandingLink, type RefillEntryLink } from '@/components/refill/refill-landing-link';
import type { ProductDetail } from '@/lib/api';
import { ui } from '@/lib/guest-ui';
import { phoneBrandText } from '@/lib/phone-ui';
import { PdpDetailRow } from '@/components/mini/pdp-detail-row';
import { SHIPPING_POLICY_PATH, useTrustView } from './pdp-extras';
import { pdpBand, pdpSectionTitle } from './pdp-ui';

export { pdpBand, pdpSectionTitle };

/**
 * Ngay dưới dải chọn cách mua của chai đã ghép gói Refill: lối sang trang mọi gói Refill (link nội bộ cho SEO). Chỉ hiện từ md (xem `RefillLandingLink`):
 * thẻ Refill ở điện thoại giữ đúng một khối như Mini App.
 */
export function PdpRefillLandingLink({ entry }: { entry: RefillEntryLink }) {
  return <RefillLandingLink entry={entry} testId="pdp-refill-landing" className="mt-1" />;
}

/** Sao và điểm trung bình ở đầu trang, chỉ khi đã có đánh giá. */
export function PdpRating({ average, count }: { average: number | undefined; count: number | undefined }) {
  if (!count || count <= 0 || average == null) return null;
  return (
    <p data-testid="pdp-rating" className="flex items-center gap-1.5 text-sm text-[color:var(--color-text-secondary)]">
      <span role="img" aria-label={`${formatRating(average)} trên 5 sao`} className="flex">
        {[1, 2, 3, 4, 5].map((n) => (
          <Star key={n} aria-hidden="true" className={`h-3.5 w-3.5 ${n <= Math.round(average) ? 'fill-promo-solid text-promo-solid' : 'text-[color:var(--color-border-strong)]'}`} />
        ))}
      </span>
      <span>
        {formatRating(average)} · {count} đánh giá
      </span>
    </p>
  );
}

/**
 * Dòng "Thành phần" của dải Chi tiết sản phẩm (w47-01): gập sẵn, chữ phụ là số thành phần; mở ra là đủ danh sách. Dòng đang gập vẫn nằm trong HTML
 * (thuộc tính `hidden` của `PdpDetailRow`) để công cụ tìm kiếm đọc đủ thành phần. Không có thì không dựng mục.
 */
export function PdpIngredients({ ingredients }: { ingredients: ProductDetail['ingredients'] }) {
  if (!ingredients || ingredients.length === 0) return null;
  return (
    <PdpDetailRow block="ingredients" title={fillCopy('pdp.ingredients')} hint={fillCopy('pdp.ingredientsCount', { n: ingredients.length })}>
      <ul className="flex flex-col gap-2.5">
        {ingredients.map((ing, i) => (
          <li key={i} data-testid="pdp-ingredient" className="flex gap-2.5">
            <span aria-hidden="true" className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[var(--color-text-brand)]" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold text-[var(--color-text-primary)]">{ing.name}</span>
                {ing.percentage && <span className="rounded-full bg-[var(--color-bg-subtle)] px-1.5 py-px text-xs text-[var(--color-text-brand)]">{ing.percentage}</span>}
              </div>
              {ing.benefit && !ing.fromFallback && <p className="text-sm text-[var(--color-text-secondary)]">{ing.benefit}</p>}
            </div>
          </li>
        ))}
      </ul>
    </PdpDetailRow>
  );
}

/**
 * Khối cam kết cuối trang: dải ba trụ cột (`ProductTrustStrip`, hàng gian hàng tự giao không có), `children` là nút chat ngay trong dải trắng; `rows`
 * (Mở nhóm mua chung, Nội dung bán hàng) là các dải bấm riêng ngay bên dưới. Hàng Tubu đã có lối tới chính sách vận chuyển ở dòng "Vận chuyển ›" và dải
 * ba trụ cột nên khối không thêm link; khi không có dải (hàng gian hàng, không giao được) link là lối duy nhất tới chính sách.
 */
export function PdpPromises({
  fulfillerKind,
  initialConfig,
  children,
  rows,
}: {
  fulfillerKind: string | undefined;
  initialConfig?: PublicConfig;
  children?: ReactNode;
  rows?: ReactNode;
}) {
  const trust = useTrustView(fulfillerKind, initialConfig);
  return (
    <div data-pdp-block="promises">
      <div data-section="pdp-promises" className={pdpBand}>
        <ProductTrustStrip view={trust} />
        {!trust && (
          // Hàng riêng, cách nút chat: hai lối nằm cùng hàng thì vùng chạm 44px chồng nhau.
          <div className="mt-2">
            <Link href={SHIPPING_POLICY_PATH} data-testid="pdp-shipping-policy" className={`${ui.btnText} ${phoneBrandText}`}>
              {LEGAL_PAGES['van-chuyen'].title}
            </Link>
          </div>
        )}
        {children}
      </div>
      {rows}
    </div>
  );
}

function Inlines({ inlines }: { inlines: readonly RichInline[] }) {
  return (
    <>
      {inlines.map((it, i) => {
        let node: ReactNode = it.text;
        if (it.italic) node = <em>{node}</em>;
        if (it.bold) node = <strong className="font-semibold">{node}</strong>;
        return <Fragment key={i}>{node}</Fragment>;
      })}
    </>
  );
}

function RichBlockView({ block }: { block: RichBlock }) {
  if (block.kind === 'h') {
    return (
      <h3 className="font-semibold text-[var(--color-text-primary)]">
        <Inlines inlines={block.inlines} />
      </h3>
    );
  }
  if (block.kind === 'p') {
    return (
      <p>
        <Inlines inlines={block.inlines} />
      </p>
    );
  }
  const List = block.kind;
  return (
    <List className={`flex flex-col gap-1 pl-5 ${block.kind === 'ul' ? 'list-disc' : 'list-decimal'}`}>
      {block.items.map((item, i) => (
        <li key={i}>
          <Inlines inlines={item} />
        </li>
      ))}
    </List>
  );
}

/**
 * "Mô tả chi tiết" của khối Chi tiết sản phẩm, MỞ SẴN, cùng số đo với `PdpDescription` của Mini App: chuỗi của Pancake/WordPress có thể là HTML;
 * `parseRichText` (app-core) đọc theo danh sách thẻ cho phép và trang vẽ như chữ (không `innerHTML`), nên thẻ không bao giờ hiện thành chữ. Mô tả chuẩn
 * 5 mục (`parseDescriptionSections`) vẽ thành 5 tiểu mục có tiêu đề. Mô tả dài (`pdpDescriptionFolds`) gập bớt ở chừng 6–7 dòng kèm nút Xem thêm/Thu gọn;
 * toàn bộ chữ vẫn nằm trong HTML để công cụ tìm kiếm đọc được.
 */
export function PdpDescription({ source, lead, shownUsage }: { source: string | null | undefined; lead?: string | null; shownUsage?: readonly string[] | null }) {
  const titleId = useId();
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const sections = useMemo(() => parseDescriptionSections(source), [source]);
  // `lead`: mô tả ngắn nhiều ý (`pdpDescriptionLead`), đoạn đầu để phần Điểm nổi bật cắt bớt vẫn đọc được đủ. Mô tả 5 mục đã có Điểm nổi bật riêng.
  const blocks = useMemo<RichBlock[]>(() => [...(lead ? [{ kind: 'p' as const, inlines: [{ text: lead }] }] : []), ...withoutShownUsage(parseRichText(source), shownUsage)], [lead, source, shownUsage]);
  // Mục "Hướng dẫn sử dụng" của mô tả 5 mục đã hiện trọn ở đầu khối Chi tiết thì không vẽ lại.
  const usageShown = !!sections && withoutShownUsage([{ kind: 'h', inlines: [{ text: DESCRIPTION_SECTION_TITLES.usage }] }, ...parseRichText(sections.usage)], shownUsage).length === 0;
  const items = sections ? DESCRIPTION_SECTION_KEYS.filter((k) => (k === 'faq' ? sections.faq.length > 0 : sections[k].length > 0 && !(k === 'usage' && usageShown))) : [];
  if (sections ? items.length === 0 : blocks.length === 0) return null;
  const folds = pdpDescriptionFolds(
    sections ? [usageShown ? (source ?? '').replace(sections.usage, '') : (source ?? '')] : blocks.map((b) => ('items' in b ? b.items.flat() : b.inlines).map((x) => x.text).join('')),
  );
  return (
    <section data-pdp-block="description" data-testid="pdp-description" aria-labelledby={titleId} className="tubu-pdp-desc">
      <h3 id={titleId} className="tubu-pdp-subtitle">
        {fillCopy('pdp.descriptionRow')}
      </h3>
      <div id={bodyId} data-testid="pdp-description-body" className="tubu-pdp-desc-fold" data-folded={folds && !open ? '' : undefined}>
        {sections ? (
          items.map((k) => (
            <div key={k} data-testid={`pdp-desc-${k}`}>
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
                <div className="flex flex-col gap-2 whitespace-pre-line break-words">
                  {parseRichText(sections[k]).map((b, i) => (
                    <RichBlockView key={i} block={b} />
                  ))}
                </div>
              )}
            </div>
          ))
        ) : (
          <div className="flex flex-col gap-2 whitespace-pre-line break-words">
            {blocks.map((b, i) => (
              <RichBlockView key={i} block={b} />
            ))}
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
          onClick={() => setOpen((o) => !o)}
        >
          {pdpSpecsCopy(open ? 'less' : 'more')}
          <ChevronDown size={16} aria-hidden="true" className="tubu-pdp-more-chevron" />
        </button>
      )}
    </section>
  );
}
