'use client';

import type { MouseEvent } from 'react';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { ArticleShop, ArticleView, articleDateLine } from '@/components/articles/article-view';
import type { ArticleDetail } from '@/lib/articles';
import { ui } from '@/lib/guest-ui';
import { PAGE_NARROW } from '@/lib/page-frame';

/** Link và nút mua trong bản xem thử không được chạy: rời trang là mất chữ chưa lưu, thêm giỏ là đụng giỏ thật của người viết. Nút mở mục lục vẫn dùng được. */
const holdStill = (e: MouseEvent<HTMLElement>) => {
  const hit = (e.target as Element).closest('a, button');
  if (!hit || hit.matches('button[aria-expanded]')) return;
  e.preventDefault();
  e.stopPropagation();
};

/** Bài đang soạn dựng bằng đúng khung của trang khách, từ chữ chưa lưu. Điện thoại: tràn hết bề ngang màn hình như trang thật. */
export function ArticlePreview({ article, slotProducts, productsFailed }: { article: ArticleDetail; slotProducts: ReadonlyMap<string, ProductCard>; productsFailed: boolean }) {
  return (
    <section
      aria-label="Xem trước bài"
      data-testid="article-preview"
      data-inert-links=""
      onClickCapture={holdStill}
      className="mt-1 max-h-[80vh] overflow-y-auto rounded-control border border-stone-200 bg-[var(--color-bg-canvas)] py-4 max-md:mx-[calc(50%-50vw)] max-md:rounded-none max-md:border-x-0"
    >
      <div className={PAGE_NARROW}>
        {productsFailed && (
          <p role="status" className="mb-2 text-xs text-stone-600">
            Chưa tải được thẻ sản phẩm nên bản xem trước đang thiếu thẻ.
          </p>
        )}
        <ArticleView
          article={article}
          slotProducts={slotProducts}
          measured={false}
          header={
            <header>
              <h1 className={`${ui.pageTitle} tubu-ph-dense`}>{article.title}</h1>
              <p className="m-0 text-xs tabular-nums text-stone-600">{articleDateLine(article)}</p>
            </header>
          }
        />
        <ArticleShop article={article} />
      </div>
    </section>
  );
}
