import { youtubeVideoId } from '@tubutree/shared-types';

/**
 * Trường của Product trả cho GET /products/:slug (@Public). Whitelist, không blacklist: cột nội bộ thêm sau này (mã liên kết
 * Pancake, trạng thái duyệt, cờ đồng bộ, số bán tách nguồn...) mặc định không lộ ra ngoài.
 */
const PUBLIC_PRODUCT_DETAIL_KEYS = [
  'id',
  'slug',
  'name',
  'brand',
  'brandSlug',
  'shortDesc',
  'description',
  'images',
  'videos',
  'thumbnail',
  'basePrice',
  'salePrice',
  'certifications',
  'ingredients',
  'storyConfig',
  'ratingAvg',
  'reviewCount',
  'metaTitle',
  'metaDesc',
  'isCombo',
  'tags',
  'fulfilment',
  'fulfiller',
  'partnerOwned',
  'sold',
  'variations',
  'reviews',
  'quantityTiers',
  // Chỉ có khi cờ eco.product_badges_enabled bật; catalog.service đã lọc còn sự thật ĐÃ DUYỆT, bỏ ghi chú nguồn nội bộ.
  'ecoFacts',
] as const;

export function toPublicProductDetail<T extends object>(product: T): Partial<T> & { youtubeVideos?: string[] } {
  const src = product as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of PUBLIC_PRODUCT_DETAIL_KEYS) if (k in src) out[k] = src[k];
  // Link YouTube (admin nhập, tubu-w68-03) đi trường riêng: bản Mini App đã phát hành đưa mọi URL trong `videos` vào thẻ <video>, nên link YouTube nằm
  // trong `videos` thành ô video không phát được. Bản mới (web) ghép lại hai trường; Mini App không nhúng YouTube.
  if (Array.isArray(out.videos)) {
    const all = out.videos as unknown[];
    out.videos = all.filter((v) => typeof v === 'string' && youtubeVideoId(v) === null);
    out.youtubeVideos = all.filter((v): v is string => typeof v === 'string' && youtubeVideoId(v) !== null);
  }
  return out as Partial<T> & { youtubeVideos?: string[] };
}
