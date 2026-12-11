import { createElement, Fragment, type CSSProperties, type ReactNode } from 'react';
import { parseArticleHtml, type ArticleNode, type ArticleTag } from '@tubutree/shared-types';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { splitProductTokens } from '@tubutree/app-core/content/article-product-tokens';
import { headingIndex } from '@/lib/article-reader';
import { ArticleImage } from './article-image';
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

function renderNodes(nodes: readonly ArticleNode[], keyPrefix: string, idOf: ReadonlyMap<ArticleNode, string>): ReactNode[] {
  return nodes.map((n, i) => {
    const key = `${keyPrefix}${i}`;
    if (n.type === 'text') return n.text;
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

/**
 * Thân bài Cẩm nang, vẽ ở máy chủ từ HTML đã lưu. HTML được đọc lại qua `parseArticleHtml` (danh sách thẻ và thuộc tính cho phép) rồi dựng bằng React:
 * chữ và thuộc tính đều được React thoát, không dùng dangerouslySetInnerHTML, nên dù dữ liệu trong DB bị sửa tay cũng không chạy được mã.
 * Đoạn chỉ có `{{product:<slug>}}` thành thẻ sản phẩm lấy từ `products` (theo slug). Slug không có trong `products` (ẩn, ngừng bán, chưa tải được) thì bỏ cả đoạn:
 * không để lại chữ `{{product:…}}` hay chỗ trống.
 */
export function ArticleBody({ html, products }: { html: string; products?: ReadonlyMap<string, ProductCardData> }) {
  let slot = 0;
  const nodes = parseArticleHtml(html);
  const { idOf } = headingIndex(nodes);
  return (
    <div data-testid="article-body">
      {splitProductTokens(nodes).map((block, i) => {
        if (block.kind === 'nodes') return <Fragment key={i}>{renderNodes(block.nodes, `n${i}.`, idOf)}</Fragment>;
        const product = products?.get(block.slug);
        return product ? <ArticleProductSlot key={i} product={product} position={++slot} /> : null;
      })}
    </div>
  );
}
