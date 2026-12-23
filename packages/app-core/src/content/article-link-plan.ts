import { sanitizeArticleHtml } from '@tubutree/shared-types';
import { articleLinkPaths, hasArticleLink, insertArticleLink, type ArticleLinkToInsert } from './article-link-insert';

export const PLAN_MIN_LINKS = 2;
export const PLAN_MAX_LINKS = 4;

/** Bộ làm sạch không bỏ hay đổi gì của `html`, trừ dấu xuống dòng giữa các thẻ (bài lưu từ trước còn giữ chúng). */
const survivesSanitizer = (html: string): boolean => sanitizeArticleHtml(html).replace(/\n/g, '') === html.replace(/\n/g, '');

/**
 * Gắn cả bộ liên kết đã duyệt của một bài. Được đủ thì trả bản mới; sai một chỗ thì trả nguyên thân bài cũ kèm lý do, không bao giờ trả bản gắn dở.
 * Khác biệt duy nhất giữa cũ và mới là các cặp thẻ `a`. `already` là các đích bài đã có liên kết từ trước (nhân viên chèn trong màn soạn), được bỏ qua.
 */
export function applyArticleLinks(slug: string, bodyHtml: string, links: readonly ArticleLinkToInsert[]): { html: string; errors: string[]; already: string[] } {
  const errors: string[] = [];
  const already = links.filter((l) => hasArticleLink(bodyHtml, l.href)).map((l) => l.href);
  if (links.length < PLAN_MIN_LINKS || links.length > PLAN_MAX_LINKS) errors.push(`có ${links.length} liên kết, cần ${PLAN_MIN_LINKS} đến ${PLAN_MAX_LINKS}`);
  if (!survivesSanitizer(bodyHtml)) errors.push('thân bài khác bản đã làm sạch');
  let html = bodyHtml;
  for (const link of links) {
    if (already.includes(link.href)) continue;
    const self = link.href === `/cam-nang/${slug}`;
    const next = self ? null : insertArticleLink(html, link);
    if (next === null) errors.push(`"${link.anchor}" -> ${link.href}: ${self ? 'dẫn về chính bài này' : 'không gắn được đúng chỗ'}`);
    else html = next;
  }
  if (errors.length === 0 && !survivesSanitizer(html)) errors.push('bộ làm sạch đổi bản đã gắn liên kết');
  const total = articleLinkPaths(html).size;
  if (total > PLAN_MAX_LINKS) errors.push(`cả bài thành ${total} liên kết nội bộ, tối đa ${PLAN_MAX_LINKS}`);
  return { html: errors.length > 0 ? bodyHtml : html, errors, already };
}
