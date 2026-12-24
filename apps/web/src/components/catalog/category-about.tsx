import { categoryAboutTitle } from '@tubutree/app-core/commerce/category-intro-copy';
import { RelatedArticles } from '@/components/articles/related-articles';
import { SectionHeader } from '@/components/mini/section-header';
import type { ArticleSummary } from '@/lib/articles';

/**
 * Cuối trang danh mục: một đoạn giới thiệu và tối đa 3 bài Cẩm nang cùng chủ đề. Chỉ hiện từ md như khối liên kết cuối trang sản phẩm: Mini App không
 * có khối này nên web khổ điện thoại giữ đúng giao diện Mini; chữ vẫn nằm trong HTML.
 */
export function CategoryAbout({ name, intro, articles }: { name: string; intro: string; articles?: readonly ArticleSummary[] }) {
  return (
    <div data-testid="category-about" className="hidden pb-6 md:block">
      <section aria-labelledby="category-about-title">
        <SectionHeader id="category-about-title" title={categoryAboutTitle(name)} />
        <p className="m-0 max-w-3xl text-[length:var(--type-body-sm-size)] leading-[var(--type-body-sm-lh)] text-[color:var(--color-text-secondary)]">{intro}</p>
      </section>
      <RelatedArticles items={articles} />
    </div>
  );
}
