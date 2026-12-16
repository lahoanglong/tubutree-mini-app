import { articleSlugFromTitle, type ArticleNode } from '@tubutree/shared-types';

/** Mục lục tự sinh từ tiêu đề H2 của bài Cẩm nang cho Mini App; web có bản riêng cùng luật (chỉ H2, từ 3 mục, thu gọn ở điện thoại). */
export const ARTICLE_TOC_TITLE = 'Mục lục';
export const ARTICLE_TOC_OPEN = 'Xem mục lục';
export const ARTICLE_TOC_CLOSE = 'Thu gọn mục lục';
/** Bài có ít hơn số mục này thì không cần mục lục. */
export const ARTICLE_TOC_MIN_HEADINGS = 3;
const ID_PREFIX = 'muc-';
const ID_MAX = 60;

export interface TocItem {
  text: string;
  id: string;
}

const plainText = (nodes: readonly ArticleNode[]): string =>
  nodes.map((n) => (n.type === 'text' ? n.text : plainText(n.children))).join('');

/**
 * Gắn `id` cho các H2 ở GỐC thân bài (tiêu đề nằm trong khối khác như trích dẫn không có đích nhảy ổn định, bỏ qua) và trả danh sách mục lục theo thứ tự.
 * Id = "muc-" + chữ không dấu nối gạch, trùng thì thêm -2, -3. Tiêu đề rỗng hay toàn dấu câu không có chữ để đặt id: không vào mục lục. Không sửa cây gốc.
 */
export function withHeadingIds(nodes: readonly ArticleNode[]): { nodes: ArticleNode[]; toc: TocItem[] } {
  const used = new Set<string>();
  const toc: TocItem[] = [];
  const out = nodes.map((n): ArticleNode => {
    if (n.type !== 'el' || n.tag !== 'h2') return n;
    const text = plainText(n.children).replace(/\s+/g, ' ').trim();
    const slug = articleSlugFromTitle(text).slice(0, ID_MAX).replace(/-+$/, '');
    if (slug === '') return n;
    let id = `${ID_PREFIX}${slug}`;
    for (let k = 2; used.has(id); k++) id = `${ID_PREFIX}${slug}-${k}`;
    used.add(id);
    toc.push({ text, id });
    return { ...n, attrs: { ...n.attrs, id } };
  });
  return { nodes: out, toc };
}

export const shouldShowToc = (toc: readonly TocItem[]): boolean => toc.length >= ARTICLE_TOC_MIN_HEADINGS;
