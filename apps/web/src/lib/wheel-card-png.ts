import {
  WHEEL_CARD_H,
  WHEEL_CARD_W,
  drawWheelCard,
  type WheelCardContent,
  type WheelCardCtx,
} from '@tubutree/app-core/commerce/wheel-card';
import { sizedImage } from '@/lib/image-src';

export interface RenderedWheelCard {
  png: string;
  file: File;
  fileName: string;
}

const PHOTO_TIMEOUT_MS = 4000;

/** Ảnh sản phẩm qua bộ đổi cỡ `/img` của API (có CORS) để canvas không bị khoá khi xuất PNG; tải lỗi hay quá 4 giây thì bỏ ảnh. */
function loadPhoto(url: string | null | undefined): Promise<WheelCardContent['photo']> {
  if (!url || !/^https?:\/\//.test(url)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), PHOTO_TIMEOUT_MS);
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      clearTimeout(timer);
      resolve(img.naturalWidth > 0 ? { img, w: img.naturalWidth, h: img.naturalHeight } : null);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = sizedImage(url, 640).src;
  });
}

/** data URL base64 → tệp PNG, không gọi `fetch(data:)` (CSP connect-src không cho data:). */
function pngFile(dataUrl: string, name: string): File {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type: 'image/png' });
}

/**
 * Vẽ ảnh thẻ trúng thưởng (`commerce/wheel-card.ts`) tại máy, nạp lười khi hộp trúng có nút Chia sẻ mở ra. Canvas bị khoá vì ảnh khác gốc (máy chủ ảnh không
 * trả CORS) thì vẽ lại không ảnh sản phẩm. Trình duyệt không có canvas 2D thì trả null (chỉ còn Sao chép link).
 */
export async function renderWheelCard(
  c: Omit<WheelCardContent, 'photo'> & { imageUrl?: string | null },
): Promise<RenderedWheelCard | null> {
  const fonts = document.fonts;
  await Promise.all(
    ['500 30px Inter', '600 36px Inter', '700 56px Inter'].map((f) =>
      fonts?.load(f).catch(() => undefined),
    ),
  );
  const photo = await loadPhoto(c.imageUrl);
  // Canvas đã khoá thì khoá luôn: vẽ lại không ảnh phải trên canvas mới.
  const png = draw(c, photo) ?? (photo ? draw(c, null) : null);
  if (!png?.startsWith('data:image/png')) return null;
  const fileName = 'tubu-tree-trung-thuong.png';
  return { png, file: pngFile(png, fileName), fileName };
}

function draw(c: Omit<WheelCardContent, 'photo'>, photo: WheelCardContent['photo']): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = WHEEL_CARD_W;
  canvas.height = WHEEL_CARD_H;
  const ctx = canvas.getContext('2d') as unknown as WheelCardCtx | null;
  if (!ctx) return null;
  drawWheelCard(ctx, { ...c, photo });
  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
