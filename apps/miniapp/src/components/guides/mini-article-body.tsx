import { createElement, Fragment, type ReactNode } from 'react';
import type { ArticleNode } from '@tubutree/shared-types';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { miniPathForWebHref } from '@tubutree/app-core/content/article-link';
import { splitProductTokens } from '@tubutree/app-core/content/article-product-tokens';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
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
      if (mini === null) return <span key={key}>{children}</span>;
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
    if (n.tag === 'th' || n.tag === 'td') {
      if (n.attrs.colspan) props.colSpan = Number(n.attrs.colspan);
      if (n.attrs.rowspan) props.rowSpan = Number(n.attrs.rowspan);
    }
    return createElement(n.tag, props, ...children);
  });
}

/**
 * Thân bài Cẩm nang trên Mini App, dựng bằng React từ cây `ArticleNode` (không dangerouslySetInnerHTML), cùng khuôn với `ArticleBody` của web.
 * Đoạn `{{product:<slug>}}` thành thẻ sản phẩm; slug không có trong `products` (ẩn, ngừng bán) thì bỏ đoạn đó, không để lại chỗ trống.
 */
export function MiniArticleBody({
  nodes,
  products,
  onOpenPath,
}: {
  nodes: readonly ArticleNode[];
  products: ReadonlyMap<string, ProductCardData>;
  onOpenPath: (miniPath: string) => void;
}) {
  return (
    <div className="tubu-guide-body" data-testid="guide-body">
      {splitProductTokens(nodes).map((block, i) => {
        if (block.kind === 'nodes') return <Fragment key={i}>{renderNodes(block.nodes, `n${i}.`, onOpenPath)}</Fragment>;
        const product = products.get(block.slug);
        if (!product) return null;
        return (
          <div key={i} className="tubu-guide-product">
            <ProductCard product={product} variant="line" showWishlist={false} listSource="guide_article" />
          </div>
        );
      })}
    </div>
  );
}
