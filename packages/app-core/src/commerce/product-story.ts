import { parseStoryConfig, type ProductStoryConfig } from '@tubutree/shared-types';
import { SERVED_MEDIA_PREFIX, servedMediaPath } from '../served-media';
import { storyParts } from './story-parts';
import { findStoryPreset } from './story-presets-launch';

/** Phần của sản phẩm mà câu chuyện đọc. `storyConfig` là cột Json nên nhận `unknown` (dòng cũ có thể là thứ lạ). */
export interface StoryProductInput {
  id?: string;
  slug: string;
  images?: readonly string[];
  storyConfig?: unknown;
}

/**
 * Ảnh của chính món (`/public-image/product/<id>/<ô>?v=<băm>`) phải còn đúng trong danh sách ảnh đang có: catalog gỡ hay thay ảnh thì ô đó thành ảnh khác
 * (hoặc 404) mà đường dẫn vẫn mở được. Ảnh của món khác không kiểm được ở đây, xem `scripts/audit/story-images.mjs`.
 */
function ownPhotosStillThere(config: ProductStoryConfig, p: StoryProductInput): boolean {
  if (!p.id || !p.images) return true;
  const mine = `${SERVED_MEDIA_PREFIX}product/${p.id}/`;
  const listed = new Set(p.images.map(servedMediaPath));
  return (storyParts(config) ?? []).map((x) => servedMediaPath(x.photoUrl)).every((src) => !src.startsWith(mine) || listed.has(src));
}

/**
 * Câu chuyện khách thấy: cấu hình đã lưu (hợp lệ) nếu có, không thì bản viết sẵn theo slug. Admin tắt (`enabled: false`), thiếu bất kỳ phần nào trong 5 phần,
 * hoặc ảnh của món không còn thì trả null và trang không vẽ khối nào.
 */
export function resolveStoryConfig(p: StoryProductInput): ProductStoryConfig | null {
  const parsed = p.storyConfig === null || p.storyConfig === undefined ? null : parseStoryConfig(p.storyConfig);
  const config = parsed?.ok ? parsed.value : findStoryPreset(p.slug);
  return config?.enabled && storyParts(config) && ownPhotosStillThere(config, p) ? config : null;
}
