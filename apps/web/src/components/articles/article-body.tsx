import { createElement, Fragment, type CSSProperties, type ReactNode } from 'react';
import { parseArticleHtml, placeTokenSlug, type ArticleNode, type ArticleTag, type PublicPlace } from '@tubutree/shared-types';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { splitProductTokens } from '@tubutree/app-core/content/article-product-tokens';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { headingIndex } from '@/lib/article-reader';
import { ArticleImage } from './article-image';
import { ArticlePlaceCard } from './article-place-card';
import { ArticleProductSlot } from './article-product-slot';

const type = (v: string, weight?: number): CSSProperties => ({
  fontSize: `var(--type-${v}-size)`,
  lineHeight: `var(--type-${v}-lh)`,
  fontWeight: weight ?? (`var(--type-${v}-weight)` as unknown as number),
});

// Giãn dòng 1,7 cho chữ dài khách đọc từng đoạn (token body-lg là 1,5, hợp ô ngắn hơn là bài đọc).
const READING_LH = 1.7;
const BODY: CSSProperties = { ...type('body-lg'), lineHeight: READING_LH, color: 'var(--color-text-primary)', margin: 'var(--space-stack-md) 0 0' };
const HEADING = (v: string): CSSProperties => ({ ...type(v, 700), fontFamily: 'var(--font-ui)', color: 'var(--color-text-primary)', letterSpacing: '-0.01em', margin: 'var(--space-section) 0 0' });

/** Kiểu từng thẻ của thân bài: chỉ token (chữ, khoảng, bo góc), không số viết tay. */
const STYLE: Partial<Record<ArticleTag, CSSProperties>> = {
  p: BODY,
  h2: HEADING('title-md'),
  h3: HEADING('title-sm'),
  h4: { ...HEADING('body-lg'), margin: 'var(--space-stack-lg) 0 0' },
  ul: { ...BODY, paddingInlineStart: 'var(--space-inline-lg)', listStyle: 'disc' },
  ol: { ...BODY, paddingInlineStart: 'var(--space-inline-lg)', listStyle: 'decimal' },
  li: { margin: 'var(--space-stack-xs) 0 0' },
  a: { color: 'var(--color-text-link)', textDecoration: 'underline', textUnderlineOffset: '0.15em' },
  img: { display: 'block', width: '100%', height: 'auto', borderRadius: 'var(--radius-media)', background: 'var(--color-bg-media)' },
  figure: { margin: 'var(--space-stack-lg) 0 0' },
  figcaption: { ...type('caption'), color: 'var(--color-text-secondary)', margin: 'var(--space-stack-xs) 0 0', textAlign: 'center' },
  blockquote: { ...BODY, borderInlineStart: '0.2em solid var(--color-border-strong)', paddingInlineStart: 'var(--space-inline-md)', color: 'var(--color-text-secondary)' },
  hr: { border: 0, borderTop: '1px solid var(--color-border-subtle)', margin: 'var(--space-section) 0 0' },
  table: { ...type('body-md'), width: '100%', borderCollapse: 'collapse', margin: 'var(--space-stack-md) 0 0' },
  th: { textAlign: 'left', borderBottom: '1px solid var(--color-border-default)', padding: 'var(--space-inline-xs) var(--space-inline-sm)', fontWeight: 700 },
  td: { borderBottom: '1px solid var(--color-border-subtle)', padding: 'var(--space-inline-xs) var(--space-inline-sm)', verticalAlign: 'top' },
};

/** Link ra ngoài tubutree.com mở tab mới; link trong site (đường dẫn gốc, #) giữ tab để giỏ và phiên khách không đứt. */
const isExternal = (href: string): boolean => /^https?:\/\//i.test(href);

/** `places` chỉ truyền ở cấp cao nhất: thẻ địa điểm là một đoạn riêng, không nằm trong danh sách hay trích dẫn. */
function renderNodes(nodes: readonly ArticleNode[], keyPrefix: string, idOf: ReadonlyMap<ArticleNode, string>, places?: ReadonlyMap<string, PublicPlace>): ReactNode[] {
  return nodes.map((n, i) => {
    const key = `${keyPrefix}${i}`;
    if (n.type === 'text') return n.text;
    const placeSlug = places ? placeTokenSlug(n) : null;
    if (placeSlug !== null) {
      const place = places?.get(placeSlug);
      return place ? <ArticlePlaceCard key={key} place={place} /> : null;
    }
    const props: Record<string, unknown> = { key, style: STYLE[n.tag] };
    const headingId = idOf.get(n);
    if (headingId) {
      props.id = headingId;
      props.style = { ...STYLE[n.tag], scrollMarginTop: '5rem' };
    }
    if (n.tag === 'a') {
      if (n.attrs.href) props.href = n.attrs.href;
      if (n.attrs.href && isExternal(n.attrs.href)) {
        props.target = '_blank';
        props.rel = 'noopener noreferrer';
      }
    } else if (n.tag === 'img') {
      props.src = n.attrs.src;
      props.alt = n.attrs.alt ?? '';
      if (n.attrs.width) props.width = n.attrs.width;
      if (n.attrs.height) props.height = n.attrs.height;
      props.loading = 'lazy';
      props.decoding = 'async';
    } else if (n.tag === 'th' || n.tag === 'td') {
      if (n.attrs.colspan) props.colSpan = Number(n.attrs.colspan);
      if (n.attrs.rowspan) props.rowSpan = Number(n.attrs.rowspan);
    }
    if (n.tag === 'img') return createElement(ArticleImage, props);
    if (n.tag === 'br' || n.tag === 'hr') return createElement(n.tag, props);
    const children = renderNodes(n.children, `${key}.`, idOf);
    // Bảng rộng cuộn ngang trong khung riêng, không đẩy cả trang ngang ở 375px.
    if (n.tag === 'table') {
      return (
        <div key={key} style={{ overflowX: 'auto', maxWidth: '100%', overscrollBehaviorX: 'contain', WebkitOverflowScrolling: 'touch' }}>
          {createElement('table', { ...props, key: undefined }, children)}
        </div>
      );
    }
    return createElement(n.tag, props, ...children);
  });
}

/** Bài dài (từ 3 tiêu đề mục) mà biên tập chưa chèn thẻ nào: đặt tối đa 2 sản phẩm gắn kèm bài trước tiêu đề mục thứ 3 và thứ 5, kèm chữ "Gợi ý hữu ích". Bài ngắn thì không chèn (thẻ sẽ đè lên phần kết). */
const AUTO_SLOT_BEFORE_H2 = [3, 5] as const;

type AutoPart = { nodes: readonly ArticleNode[] } | { product: ProductCardData };

function autoSlots(nodes: readonly ArticleNode[], suggested: readonly ProductCardData[]): AutoPart[] | null {
  const h2 = nodes.filter((n) => n.type === 'el' && n.tag === 'h2').length;
  if (h2 < AUTO_SLOT_BEFORE_H2[0]) return null;
  const parts: AutoPart[] = [];
  let chunk: ArticleNode[] = [];
  let seen = 0;
  let used = 0;
  for (const n of nodes) {
    if (n.type === 'el' && n.tag === 'h2') {
      seen += 1;
      const product = (AUTO_SLOT_BEFORE_H2 as readonly number[]).includes(seen) ? suggested[used] : undefined;
      if (product) {
        used += 1;
        if (chunk.length) parts.push({ nodes: chunk });
        chunk = [];
        parts.push({ product });
      }
    }
    chunk.push(n);
  }
  if (chunk.length) parts.push({ nodes: chunk });
  return used > 0 ? parts : null;
}

/** Slug các món `ArticleBody` sẽ tự chèn giữa bài (cùng luật với phần vẽ), để khối "Mua chính hãng" cuối bài không lặp lại chúng. */
export function autoInsertedSlugs(html: string, suggested: readonly ProductCardData[] | undefined): string[] {
  if (!suggested || suggested.length === 0) return [];
  const blocks = splitProductTokens(parseArticleHtml(html));
  if (!blocks.every((b) => b.kind === 'nodes')) return [];
  const parts = autoSlots(blocks.flatMap((b) => (b.kind === 'nodes' ? b.nodes : [])), suggested);
  return (parts ?? []).flatMap((p) => ('product' in p ? [p.product.slug] : []));
}

/**
 * Thân bài Cẩm nang, vẽ ở máy chủ từ HTML đã lưu. HTML được đọc lại qua `parseArticleHtml` (danh sách thẻ và thuộc tính cho phép) rồi dựng bằng React:
 * chữ và thuộc tính đều được React thoát, không dùng dangerouslySetInnerHTML, nên dù dữ liệu trong DB bị sửa tay cũng không chạy được mã.
 * Đoạn chỉ có `{{product:<slug>}}` thành thẻ sản phẩm lấy từ `products` (theo slug). Slug không có trong `products` (ẩn, ngừng bán, chưa tải được) thì bỏ cả đoạn:
 * không để lại chữ `{{product:…}}` hay chỗ trống. Đoạn `{{place:<slug>}}` thành thẻ địa điểm lấy từ `places`, cùng luật bỏ đoạn khi không có.
 * `articleSlug` để đo lượt bấm sản phẩm của bài; xem trước ở admin không truyền nên không đo.
 */
export function ArticleBody({
  html,
  products,
  suggested,
  places,
  articleSlug,
}: {
  html: string;
  products?: ReadonlyMap<string, ProductCardData>;
  suggested?: readonly ProductCardData[];
  places?: readonly PublicPlace[];
  articleSlug?: string;
}) {
  let slot = 0;
  const placeOf = new Map((places ?? []).map((p) => [p.slug, p]));
  const nodes = parseArticleHtml(html);
  const { idOf } = headingIndex(nodes);
  const blocks = splitProductTokens(nodes);
  const auto = blocks.every((b) => b.kind === 'nodes') && suggested && suggested.length > 0 ? autoSlots(blocks.flatMap((b) => (b.kind === 'nodes' ? b.nodes : [])), suggested) : null;
  if (auto) {
    return (
      <div data-testid="article-body">
        {auto.map((part, i) =>
          'nodes' in part ? <Fragment key={i}>{renderNodes(part.nodes, `n${i}.`, idOf, placeOf)}</Fragment> : <ArticleProductSlot key={i} product={part.product} position={++slot} hint={fillWebCopy('guide.slotHint')} articleSlug={articleSlug} />,
        )}
      </div>
    );
  }
  return (
    <div data-testid="article-body">
      {blocks.map((block, i) => {
        if (block.kind === 'nodes') return <Fragment key={i}>{renderNodes(block.nodes, `n${i}.`, idOf, placeOf)}</Fragment>;
        const product = products?.get(block.slug);
        return product ? <ArticleProductSlot key={i} product={product} position={++slot} articleSlug={articleSlug} /> : null;
      })}
    </div>
  );
}
