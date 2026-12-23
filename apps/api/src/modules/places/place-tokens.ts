import { parseArticleHtml, placeTokenSlug, placeTokenSlugs, serializeArticleHtml, type ArticleNode, type ArticleTag, type PublicPlace } from '@tubutree/shared-types';
import { formatVnDate } from '../../common/vn-time';

/**
 * `cards`: giữ thẻ của địa điểm có thật để web tự vẽ. `text`: thay thẻ bằng chữ biên tập thường, cho màn chưa biết thẻ này (Mini App, web bản cũ).
 */
export type PlaceRenderMode = 'cards' | 'text';

const INLINE_TOKEN = /\{\{place:[^{}]*\}\}/g;

export const hasPlaceToken = (html: string): boolean => html.includes('{{place:');

/** Slug địa điểm trong bài: không trùng, theo thứ tự xuất hiện, bỏ slug sai khuôn. */
export const placeSlugsIn = (html: string): string[] => placeTokenSlugs(parseArticleHtml(html));

const el = (tag: ArticleTag, children: ArticleNode[], attrs: Record<string, string> = {}): ArticleNode => ({ type: 'el', tag, attrs, children });
const p = (text: string): ArticleNode => el('p', [{ type: 'text', text }]);

function placeAsText(place: PublicPlace): ArticleNode[] {
  return [
    el('h3', [{ type: 'text', text: place.name }]),
    p(`${place.kind} · ${place.area}`),
    ...(place.photoUrl ? [el('figure', [el('img', [], { src: place.photoUrl, alt: place.name })])] : []),
    p(place.note),
    ...(place.openingHours ? [p(`Giờ mở cửa: ${place.openingHours}`)] : []),
    ...(place.stale ? [p(`Kiểm gần nhất ${formatVnDate(new Date(place.checkedAt))}`)] : []),
  ];
}

/** Thẻ gõ lẫn trong câu không phải chỗ đặt địa điểm: bỏ để khách không thấy ngoặc nhọn. */
const stripInline = (n: ArticleNode): ArticleNode =>
  n.type === 'text' ? { ...n, text: n.text.replace(INLINE_TOKEN, '') } : { ...n, children: n.children.map(stripInline) };

/** Thẻ không khớp địa điểm nào (gõ sai, đã xoá, chưa kiểm) thì bỏ cả đoạn, không để lại chỗ trống. */
export function renderPlaceTokens(html: string, places: ReadonlyMap<string, PublicPlace>, mode: PlaceRenderMode): string {
  const nodes = parseArticleHtml(html).flatMap((n): ArticleNode[] => {
    const slug = placeTokenSlug(n);
    if (slug === null) return [stripInline(n)];
    const place = places.get(slug);
    if (!place) return [];
    return mode === 'cards' ? [p(`{{place:${slug}}}`)] : placeAsText(place);
  });
  return serializeArticleHtml(nodes).trim();
}
