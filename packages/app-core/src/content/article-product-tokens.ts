import { ARTICLE_PRODUCTS_MAX, ARTICLE_SLUG_RE, type ArticleNode } from '@tubutree/shared-types';

/** Đoạn chỉ chứa `{{product:<slug>}}` là chỗ dựng thẻ sản phẩm giữa bài; chữ nằm lẫn trong câu thì giữ nguyên là chữ. */
const TOKEN = /^\s*\{\{product:([^{}\s]+)\}\}\s*$/;

export type ArticleBlock = { kind: 'nodes'; nodes: ArticleNode[] } | { kind: 'product'; slug: string };

function tokenSlug(node: ArticleNode): string | null {
  if (node.type !== 'el' || node.tag !== 'p' || node.children.length !== 1) return null;
  const only = node.children[0];
  if (!only || only.type !== 'text') return null;
  const slug = TOKEN.exec(only.text)?.[1];
  return slug && ARTICLE_SLUG_RE.test(slug) ? slug : null;
}

/** Chia thân bài thành khúc nút liền nhau và thẻ sản phẩm, giữ thứ tự. Dùng chung web và Mini App. */
export function splitProductTokens(nodes: readonly ArticleNode[]): ArticleBlock[] {
  const out: ArticleBlock[] = [];
  let run: ArticleNode[] = [];
  const flush = () => {
    if (run.length > 0) out.push({ kind: 'nodes', nodes: run });
    run = [];
  };
  for (const n of nodes) {
    const slug = tokenSlug(n);
    if (slug === null) {
      run.push(n);
      continue;
    }
    flush();
    out.push({ kind: 'product', slug });
  }
  flush();
  return out;
}

/** Slug sản phẩm cần tải cho các thẻ giữa bài: không trùng, tối đa `ARTICLE_PRODUCTS_MAX`. */
export function productTokenSlugs(nodes: readonly ArticleNode[]): string[] {
  const slugs: string[] = [];
  for (const b of splitProductTokens(nodes)) if (b.kind === 'product' && !slugs.includes(b.slug)) slugs.push(b.slug);
  return slugs.slice(0, ARTICLE_PRODUCTS_MAX);
}
