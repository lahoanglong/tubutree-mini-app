import { createElement, Fragment, useState, type ReactNode } from 'react';
import type { ArticleNode } from '@tubutree/shared-types';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { miniPathForWebHref } from '@tubutree/app-core/content/article-link';
import { ARTICLE_TOC_CLOSE, ARTICLE_TOC_OPEN, ARTICLE_TOC_TITLE, shouldShowToc, withHeadingIds, type TocItem } from '@tubutree/app-core/content/article-toc';
import { splitProductTokens } from '@tubutree/app-core/content/article-product-tokens';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { isHiddenSubscriptionPath } from '../../utils/subscription-links';
import { ProductCard } from '../ui/product-card';
import '../../css/guides.css';

function renderNodes(nodes: readonly ArticleNode[], keyPrefix: string, onOpenPath: (miniPath: string) => void): ReactNode[] {
  return nodes.map((n, i) => {
    if (n.type === 'text') return n.text;
    const key = `${keyPrefix}${i}`;
    if (n.tag === 'br' || n.tag === 'hr') return createElement(n.tag, { key });
    if (n.tag === 'img') {
      return (
        <img
          key={key}
          src={n.attrs.src}
          alt={n.attrs.alt ?? ''}
          {...(n.attrs.width ? { width: n.attrs.width } : {})}
          {...(n.attrs.height ? { height: n.attrs.height } : {})}
          loading="lazy"
          decoding="async"
          onError={hideBrokenImage}
        />
      );
    }
    const children = renderNodes(n.children, `${key}.`, onOpenPath);
    if (n.tag === 'a') {
      // Mini không mở link ra ngoài và không có WebView: chỉ link nội bộ có route Mini tương ứng thành nút, còn lại là chữ thường.
      const mini = miniPathForWebHref(n.attrs.href ?? '');
      if (mini === null || isHiddenSubscriptionPath(mini)) return <span key={key}>{children}</span>;
      return (
        <button key={key} type="button" className="tubu-guide-link" onClick={() => onOpenPath(mini)}>
          {children}
        </button>
      );
    }
    if (n.tag === 'table') {
      return (
        <div key={key} className="tubu-guide-table">
          {createElement('table', null, ...children)}
        </div>
      );
    }
    const props: Record<string, unknown> = { key };
    if (n.tag === 'h2' && n.attrs.id) props.id = n.attrs.id;
    if (n.tag === 'th' || n.tag === 'td') {
      if (n.attrs.colspan) props.colSpan = Number(n.attrs.colspan);
      if (n.attrs.rowspan) props.rowSpan = Number(n.attrs.rowspan);
    }
    return createElement(n.tag, props, ...children);
  });
}

/** Mục lục thu gọn mặc định (như web ở điện thoại): chạm tiêu đề để mở, chọn một mục thì cuộn tới đề mục và gập lại. */
function ArticleToc({ items }: { items: readonly TocItem[] }) {
  const [open, setOpen] = useState(false);
  const go = (id: string) => {
    setOpen(false);
    document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  return (
    <nav aria-label={ARTICLE_TOC_TITLE} className="tubu-guide-toc">
      <button type="button" className="tubu-guide-toc-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? ARTICLE_TOC_CLOSE : ARTICLE_TOC_OPEN}
      </button>
      {open && (
        <ol>
          {items.map((it, i) => (
            <li key={it.id}>
              <button type="button" onClick={() => go(it.id)}>
                {`${i + 1}. ${it.text}`}
              </button>
            </li>
          ))}
        </ol>
      )}
    </nav>
  );
}

/**
 * Thân bài Cẩm nang trên Mini App, dựng bằng React từ cây `ArticleNode` (không dangerouslySetInnerHTML), cùng khuôn với `ArticleBody` của web.
 * Đoạn `{{product:<slug>}}` thành thẻ sản phẩm; slug không có trong `products` (ẩn, ngừng bán) thì bỏ đoạn đó, không để lại chỗ trống.
 */
export function MiniArticleBody({
  nodes,
  products,
  onOpenPath,
  onOpenProduct,
}: {
  nodes: readonly ArticleNode[];
  products: ReadonlyMap<string, ProductCardData>;
  onOpenPath: (miniPath: string) => void;
  onOpenProduct?: (product: ProductCardData) => void;
}) {
  const { nodes: withIds, toc } = withHeadingIds(nodes);
  return (
    <div className="tubu-guide-body" data-testid="guide-body">
      {shouldShowToc(toc) && <ArticleToc items={toc} />}
      {splitProductTokens(withIds).map((block, i) => {
        if (block.kind === 'nodes') return <Fragment key={i}>{renderNodes(block.nodes, `n${i}.`, onOpenPath)}</Fragment>;
        const product = products.get(block.slug);
        if (!product) return null;
        return (
          <div key={i} className="tubu-guide-product">
            <ProductCard product={product} variant="line" showWishlist={false} listSource="guide_article" onOpen={() => onOpenProduct?.(product)} />
          </div>
        );
      })}
    </div>
  );
}
