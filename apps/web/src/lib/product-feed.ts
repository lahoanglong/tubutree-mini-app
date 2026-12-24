import { feedPrice, type FeedFlashWindow } from '@tubutree/app-core/commerce/feed-price';
import { withShareVariation } from '@tubutree/app-core/commerce/share-variation';
import type { ProductDetail, VariationDetail } from './api';
import { galleryImages, plainText, trimAtWord } from './product-seo';
import { SITE_URL } from './site';

type FeedVariation = Pick<VariationDetail, 'id' | 'sku' | 'name' | 'retailPrice' | 'salePrice' | 'stock' | 'imageUrl'> & {
  /** Khung Giờ vàng đang chạy và sắp tới. */
  flash?: FeedFlashWindow[];
};

/** Một món của `GET /products/merchant-feed`: cùng tên và giá trị với trang chi tiết. */
export type FeedProduct = Pick<ProductDetail, 'id' | 'slug' | 'name' | 'brand' | 'shortDesc' | 'description' | 'thumbnail' | 'images'> & {
  variations: FeedVariation[];
};

/** Các thẻ `g:` của một món, theo thứ tự ghi ra; thẻ lặp (ảnh phụ) là nhiều dòng cùng tên. */
export type FeedEntry = readonly (readonly [tag: string, value: string])[];

const SHOP_NAME = 'Tubu Tree';
// Trần của Google Merchant.
const ID_MAX = 50;
const TITLE_MAX = 150;
const DESCRIPTION_MAX = 5_000;
const EXTRA_IMAGES_MAX = 10;

const vnd = (n: number): string => `${n} VND`;

const VN_OFFSET_MS = 7 * 3_600_000;
/** Giờ Việt Nam theo khuôn Google Merchant: `2026-12-24T12:00+0700`. */
const vnTime = (iso: string): string => `${new Date(Date.parse(iso) + VN_OFFSET_MS).toISOString().slice(0, 16)}+0700`;

/**
 * Mỗi phân loại một món, giá tính ở mốc `now`. `g:id` là SKU nguyên văn vì đó là `content_ids` Meta Pixel gửi (`metaParams`): lệch một ký tự là quảng cáo động
 * không nối được món khách đã xem. SKU dài quá trần của Google thì bỏ món, không cắt mã. Món thiếu ảnh http(s) hay giá cũng bỏ. Món nhiều phân loại dùng link
 * chia sẻ `?v=` để trang món mở đúng phân loại; canonical của trang vẫn là link trần.
 */
export function feedEntries(products: readonly FeedProduct[], now: number): FeedEntry[] {
  return products.flatMap((p) => p.variations.map((v) => entryOf(p, v, now))).filter((e): e is FeedEntry => e !== null);
}

function entryOf(p: FeedProduct, v: FeedVariation, now: number): FeedEntry | null {
  const [image, ...extraImages] = galleryImages({ thumbnail: v.imageUrl ?? null, images: [p.thumbnail ?? '', ...p.images] });
  if (!v.sku || v.sku.length > ID_MAX || !image || !(v.retailPrice > 0) || !((v.salePrice ?? v.retailPrice) > 0)) return null;
  const several = p.variations.length > 1;
  const variantName = several ? v.name.trim() : '';
  const { price, salePrice, saleWindow } = feedPrice(v, now);
  const entry: [string, string][] = [['id', v.sku]];
  if (several) entry.push(['item_group_id', p.id]);
  entry.push(
    ['title', trimAtWord(variantName ? `${p.name} - ${variantName}` : p.name, TITLE_MAX)],
    ['description', trimAtWord(plainText(p.description) || plainText(p.shortDesc) || p.name, DESCRIPTION_MAX)],
    ['link', withShareVariation(`${SITE_URL}/san-pham/${encodeURIComponent(p.slug)}`, several ? v.id : null)],
    ['image_link', image],
  );
  for (const url of extraImages.slice(0, EXTRA_IMAGES_MAX)) entry.push(['additional_image_link', url]);
  entry.push(['availability', v.stock > 0 ? 'in_stock' : 'out_of_stock'], ['price', vnd(price)]);
  if (salePrice !== null) entry.push(['sale_price', vnd(salePrice)]);
  if (saleWindow) entry.push(['sale_price_effective_date', `${vnTime(saleWindow.startAt)}/${vnTime(saleWindow.endAt)}`]);
  entry.push(['brand', p.brand.trim() || SHOP_NAME], ['condition', 'new']);
  return entry;
}

const XML_ENTITY: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** XML 1.0 cấm ký tự điều khiển và nửa cặp surrogate kể cả khi viết dạng thực thể: một ký tự lọt vào là cả feed hỏng. */
const xmlText = (s: string): string =>
  // eslint-disable-next-line no-control-regex -- chính các ký tự điều khiển này phải bị bỏ
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|\p{Cs}/gu, '').replace(/[&<>"']/g, (c) => XML_ENTITY[c]!);

export function productFeedXml(entries: readonly FeedEntry[]): string {
  const items = entries.map((e) => `<item>\n${e.map(([tag, value]) => `<g:${tag}>${xmlText(value)}</g:${tag}>`).join('\n')}\n</item>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    '<channel>',
    `<title>${SHOP_NAME}</title>`,
    `<link>${xmlText(SITE_URL)}</link>`,
    `<description>${SHOP_NAME}</description>`,
    ...items,
    '</channel>',
    '</rss>',
    '',
  ].join('\n');
}
