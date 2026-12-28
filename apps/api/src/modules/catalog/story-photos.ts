import type { ProductStoryConfig } from '@tubutree/shared-types';
import { publicImage, PUBLIC_IMAGE_PREFIX } from '../../common/public-image';

/**
 * Đóng mã `v` hiện hành vào ảnh của chính món mà câu chuyện dùng (`/public-image/product/<id>/<ô>`). Studio chỉ biết số ô; không có mã đúng thì trang khách
 * không nhận ra ảnh còn trong danh sách ảnh của món và ẩn cả khối. Ô đang giữ link thường thì lưu link đó. Trả null khi ô không còn ảnh phục vụ được.
 */
export function stampStoryPhotos(config: ProductStoryConfig, productId: string, images: readonly string[]): ProductStoryConfig | null {
  const mine = `${PUBLIC_IMAGE_PREFIX}/product/${productId}/`;
  let broken = false;
  const scenes = config.scenes.map((scene) => {
    if (scene.kind !== 'ingredient_assembly') return scene;
    return {
      ...scene,
      steps: scene.steps.map((step) => {
        if (!step.photoUrl?.startsWith(mine)) return step;
        const slot = Number.parseInt(step.photoUrl.slice(mine.length), 10);
        const photoUrl = publicImage('product', productId, slot, images[slot]);
        if (!photoUrl) broken = true;
        return photoUrl ? { ...step, photoUrl } : step;
      }),
    };
  });
  return broken ? null : { ...config, scenes };
}
