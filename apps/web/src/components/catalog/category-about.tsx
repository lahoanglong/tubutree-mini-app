import { categoryAboutTitle } from '@tubutree/app-core/commerce/category-intro-copy';
import { RelatedArticles } from '@/components/articles/related-articles';
import { SectionHeader } from '@/components/mini/section-header';
import type { ArticleSummary } from '@/lib/articles';

/**
 * Cuối trang danh mục: một đoạn giới thiệu và tối đa 3 bài Cẩm nang cùng chủ đề. Hiện cả ở điện thoại dù Mini App không có khối này: Google đọc bản
 * điện thoại. Tiêu đề được xuống dòng vì tên nhóm dài không vừa một dòng ở 360px. `RelatedArticles` tự có đệm ngang ở điện thoại (trang sản phẩm chạm
 * mép) nên bọc `tubu-bleed` để thẳng lề với đoạn chữ.
 */
export function CategoryAbout({ name, intro, articles }: { name: string; intro: string; articles?: readonly ArticleSummary[] }) {
  return (
    <div data-testid="category-about" className="pb-6">
      <section aria-labelledby="category-about-title" className="[&_h2]:!whitespace-normal">
        <SectionHeader id="category-about-title" title={categoryAboutTitle(name)} />
        <p className="m-0 max-w-3xl text-[length:var(--type-body-sm-size)] leading-[var(--type-body-sm-lh)] text-[color:var(--color-text-secondary)]">{intro}</p>
      </section>
      <div className="tubu-bleed">
        <RelatedArticles items={articles} />
      </div>
    </div>
  );
}
