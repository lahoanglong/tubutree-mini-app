import { toPublicQuickSpecs, youtubeVideoId } from '@tubutree/shared-types';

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
  // Đọc lại bằng `toPublicQuickSpecs` ở dưới: chỉ khuôn sạch ra khách, bỏ dấu vết nhập liệu (`source`).
  'quickSpecs',
  'imageIllustrative',
  // Chỉ có khi cờ eco.product_badges_enabled bật; catalog.service đã lọc còn sự thật ĐÃ DUYỆT, bỏ ghi chú nguồn nội bộ.
  'ecoFacts',
  // Thẻ "Đổi xanh" tính sẵn từ chính các sự thật trên (catalog.service, chỉ khi cờ catalog.pdp_eco_swap_enabled bật).
  'ecoSwap',
  // Vệt nhóm hàng đã tính sẵn (id, slug, tên). `categoryIds` thô vẫn không ra ngoài: có cả id đã xoá và nhóm chưa xét luật của bộ lọc.
  'categoryTrail',
] as const;

/**
 * `storyConfig` version 2 mang ghi chú quyền dùng (`rightsNote`) của từng bước: nội bộ, không ra khách. Bỏ ở đây, một chỗ duy nhất, kể cả
 * khi cờ tắt. Version 1 và mọi giá trị khác đi qua nguyên vẹn (cùng tham chiếu).
 */
export function withoutStoryRightsNotes(story: unknown): unknown {
  if (typeof story !== 'object' || story === null || Array.isArray(story)) return story;
  const cfg = story as { version?: unknown; scenes?: unknown };
  if (cfg.version !== 2 || !Array.isArray(cfg.scenes)) return story;
  const scenes = cfg.scenes.map((sc) => {
    if (typeof sc !== 'object' || sc === null || !Array.isArray((sc as { steps?: unknown }).steps)) return sc;
    const steps = (sc as { steps: unknown[] }).steps.map((st) => {
      if (typeof st !== 'object' || st === null) return st;
      const { source, ...rest } = st as { source?: unknown };
      if (typeof source !== 'object' || source === null) return rest;
      const { rightsNote: _internal, ...publicSource } = source as { rightsNote?: unknown };
      return { ...rest, source: publicSource };
    });
    return { ...(sc as object), steps };
  });
  return { ...(story as object), scenes };
}

export function toPublicProductDetail<T extends object>(product: T): Partial<T> & { youtubeVideos?: string[] } {
  const src = product as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of PUBLIC_PRODUCT_DETAIL_KEYS) if (k in src) out[k] = src[k];
  if ('storyConfig' in out) out.storyConfig = withoutStoryRightsNotes(out.storyConfig);
  if ('quickSpecs' in out) out.quickSpecs = toPublicQuickSpecs(out.quickSpecs);
  // Link YouTube (admin nhập, tubu-w68-03) đi trường riêng: bản Mini App đã phát hành đưa mọi URL trong `videos` vào thẻ <video>, nên link YouTube nằm
  // trong `videos` thành ô video không phát được. Bản mới (web) ghép lại hai trường; Mini App không nhúng YouTube.
  if (Array.isArray(out.videos)) {
    const all = out.videos as unknown[];
    out.videos = all.filter((v) => typeof v === 'string' && youtubeVideoId(v) === null);
    out.youtubeVideos = all.filter((v): v is string => typeof v === 'string' && youtubeVideoId(v) !== null);
  }
  return out as Partial<T> & { youtubeVideos?: string[] };
}
