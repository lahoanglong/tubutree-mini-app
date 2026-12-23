import { sanitizeArticleHtml } from '@tubutree/shared-types';
import { insertArticleLink, type ArticleLinkToInsert } from './article-link-insert';

export const PLAN_MIN_LINKS = 2;
export const PLAN_MAX_LINKS = 4;

/** Bộ làm sạch không bỏ hay đổi gì của `html`, trừ dấu xuống dòng giữa các thẻ (bài lưu từ trước còn giữ chúng). */
const survivesSanitizer = (html: string): boolean => sanitizeArticleHtml(html).replace(/\n/g, '') === html.replace(/\n/g, '');

/**
 * Gắn cả bộ liên kết đã duyệt của một bài. Được đủ thì trả bản mới; sai một chỗ thì trả nguyên thân bài cũ kèm lý do, không bao giờ trả bản gắn dở.
 * Khác biệt duy nhất giữa cũ và mới là các cặp thẻ `a`.
 */
export function applyArticleLinks(slug: string, bodyHtml: string, links: readonly ArticleLinkToInsert[]): { html: string; errors: string[] } {
  const errors: string[] = [];
  if (links.length < PLAN_MIN_LINKS || links.length > PLAN_MAX_LINKS) errors.push(`có ${links.length} liên kết, cần ${PLAN_MIN_LINKS} đến ${PLAN_MAX_LINKS}`);
  if (!survivesSanitizer(bodyHtml)) errors.push('thân bài khác bản đã làm sạch');
  let html = bodyHtml;
  for (const link of links) {
    const self = link.href === `/cam-nang/${slug}`;
    const next = self ? null : insertArticleLink(html, link);
    if (next === null) errors.push(`"${link.anchor}" -> ${link.href}: ${self ? 'dẫn về chính bài này' : 'không gắn được đúng chỗ'}`);
    else html = next;
  }
  if (errors.length === 0 && !survivesSanitizer(html)) errors.push('bộ làm sạch đổi bản đã gắn liên kết');
  return errors.length > 0 ? { html: bodyHtml, errors } : { html, errors };
}
