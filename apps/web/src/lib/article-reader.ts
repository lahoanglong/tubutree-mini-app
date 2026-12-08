import { articlePlainText, articleSlugFromTitle, parseArticleHtml, type ArticleNode } from '@tubutree/shared-types';

/**
 * Tiện ích đọc bài Cẩm nang ở web: thời gian đọc ước tính, mục lục. Chỉ là ước tính thô để khách biết bài dài ngắn, không phải số đo.
 */

/** Tốc độ đọc giả định cho tiếng Việt; chỉ để ước tính "N phút đọc". Đếm theo âm tiết (tách bằng khoảng trắng; mỗi tiếng tiếng Việt là một âm tiết) nên lấy 250 âm tiết mỗi phút, không phải 200 từ. */
export const READING_WORDS_PER_MINUTE = 250;

/** Số phút đọc ước tính của thân bài HTML (đếm từ trong chữ khách thấy, làm tròn lên, tối thiểu 1). */
export function articleReadingMinutes(bodyHtml: string): number {
  return Math.max(1, Math.ceil(articleWordCount(bodyHtml) / READING_WORDS_PER_MINUTE));
}

/** Số từ (âm tiết) trong chữ khách thấy của thân bài; cùng cách đếm với số phút đọc. */
export function articleWordCount(bodyHtml: string): number {
  return articlePlainText(parseArticleHtml(bodyHtml)).split(/\s+/).filter(Boolean).length;
}

export interface ArticleHeading {
  id: string;
  text: string;
}

/**
 * Đề mục h2 của bài theo thứ tự trong thân bài, kèm id để mục lục nhảy tới. Id là chữ không dấu nối bằng "-" (trùng thì thêm -2, -3; toàn ký hiệu thì "muc-<số thứ tự>").
 * `idOf` trả id theo CHÍNH nút h2 để thân bài (ArticleBody) và mục lục dùng chung một nguồn id.
 */
export function headingIndex(nodes: readonly ArticleNode[]): { list: ArticleHeading[]; idOf: Map<ArticleNode, string> } {
  const list: ArticleHeading[] = [];
  const idOf = new Map<ArticleNode, string>();
  const used = new Map<string, number>();
  const walk = (ns: readonly ArticleNode[]) => {
    for (const n of ns) {
      if (n.type !== 'el') continue;
      if (n.tag === 'h2') {
        const text = articlePlainText(n.children).replace(/\s+/g, ' ').trim();
        if (text) {
          const base = articleSlugFromTitle(text) || `muc-${list.length + 1}`;
          const seen = (used.get(base) ?? 0) + 1;
          used.set(base, seen);
          const id = seen === 1 ? base : `${base}-${seen}`;
          list.push({ id, text });
          idOf.set(n, id);
        }
      }
      walk(n.children);
    }
  };
  walk(nodes);
  return { list, idOf };
}

export const articleHeadings = (bodyHtml: string): ArticleHeading[] => headingIndex(parseArticleHtml(bodyHtml)).list;
