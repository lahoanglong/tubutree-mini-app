import { useState } from 'react';
import { IMAGE_WIDTHS, WIDE_IMAGE_WIDTHS, imageVariants, pickImageWidth, resizedImageUrl, type ImageVariants } from '@tubutree/app-core/image-src';
import { resolveServedMedia } from '@tubutree/app-core/served-media';

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api').replace(/\/+$/, '');

/** Địa chỉ mở được của ảnh do API phục vụ, cho đường dẫn `/public-image/...` viết sẵn trong mã (không qua lớp gọi API nên chưa được ghép gốc). */
export const servedImageUrl = (src: string): string => resolveServedMedia(src, API_BASE);

/** Ảnh dựng cho `<img>`: `srcSet` theo bề rộng (w) cần đi kèm `sizes`, thiếu `sizes` trình duyệt coi ảnh rộng 100vw và tải bản to nhất. */
export interface SizedImage extends ImageVariants {
  sizes?: string;
}

/**
 * Ảnh trên host upload tin cậy (Cloudinary) hoặc ảnh của chính API. Banner chiến dịch và ảnh đại diện/bìa gian hàng chỉ những ảnh này có trong danh sách
 * của /img (CTV dán được mọi host https, nên API không đưa host khác vào danh sách): ảnh khác giữ nguyên URL, không tốn một lượt 404 rồi mới lùi về ảnh gốc.
 */
export function isUploadedImage(src: string): boolean {
  if (src.startsWith('/public-image/')) return true;
  try {
    const url = new URL(src);
    return url.hostname === 'res.cloudinary.com' || url.origin === new URL(API_BASE).origin;
  } catch {
    return false;
  }
}

const SHOPEE_FILE = /^https:\/\/[a-z0-9-]+\.img\.susercontent\.com\/file\/[A-Za-z0-9_-]+$/;

/**
 * Ảnh sản phẩm Shopee (host ngoài, API không đổi cỡ) gốc thường 1024px, hàng trăm KB đến hơn 1 MB cho một ô ~56–165px. Hậu tố `_tn` là bản 320px
 * của chính CDN Shopee, đủ cho ô tới 160px ở màn 2x. Ô lớn hơn giữ ảnh gốc; ảnh `_tn` lỗi thì `useSizedImage` lùi về ảnh gốc.
 */
export function shopeeThumb(src: string, cssWidth: number): string | null {
  return cssWidth <= 160 && SHOPEE_FILE.test(src) && !src.endsWith('_tn') ? `${src}_tn` : null;
}

/**
 * Ô lưới 161–360px (thẻ sản phẩm ~166–170px): srcset cho phép máy chọn bản `_tn` (320px thật) hoặc ảnh gốc ~1024px. Bản `_tn` khai 340w
 * (lệch 6%, mắt không thấy) để ô 170px ở màn 2x vẫn chọn được nó thay vì ảnh ~1 MB. `src` giữ ảnh gốc làm dự phòng cho trình duyệt không hiểu srcset.
 */
const SHOPEE_THUMB_DECLARED_WIDTH = 340;
const SHOPEE_ORIGINAL_DECLARED_WIDTH = 1024;
export function shopeeSrcSet(src: string, cssWidth: number): string | null {
  if (cssWidth <= 160 || cssWidth > 360 || !SHOPEE_FILE.test(src) || src.endsWith('_tn')) return null;
  return `${src}_tn ${SHOPEE_THUMB_DECLARED_WIDTH}w, ${src} ${SHOPEE_ORIGINAL_DECLARED_WIDTH}w`;
}

/**
 * Ảnh gốc làm ảnh dự phòng khi ảnh đổi cỡ không có (host lạ, base64) hoặc chưa tải được.
 * `cssWidth` là bề rộng hiển thị lớn nhất (CSS px); `sizes` là bề rộng thật theo khung nhìn (mặc định đúng `cssWidth`).
 * srcset dùng mô tả w (không dùng 1x/2x): ô lưới ~165px ở máy 2x chỉ cần bản 320 chứ không phải 640.
 */
export function sizedImage(src: string, cssWidth: number, sizes?: string, wide = false, uploadedOnly = false): SizedImage {
  if (uploadedOnly && !isUploadedImage(src)) return { src };
  const one = imageVariants(src, cssWidth, API_BASE);
  if (!one) {
    const thumb = shopeeThumb(src, cssWidth);
    if (thumb) return { src: thumb };
    const set = shopeeSrcSet(src, cssWidth);
    if (set) return { src, srcSet: set, sizes: sizes ?? `${Math.round(cssWidth)}px` };
    return { src };
  }
  // Tới màn 3x thì bản kế tiếp là thừa; bản 960 chỉ dành cho ảnh to (PDP).
  const widths = IMAGE_WIDTHS.filter((w) => w <= pickImageWidth(cssWidth * 3));
  if (widths.length < 2) return { src: one.src };
  const candidates = widths.map((w) => `${imageVariants(src, w, API_BASE)!.src} ${w}w`);
  // Banner/hero tràn khung cần hơn 960 ở màn 2x–3x (điện thoại 390–430px ở 3x cần ~1170–1290): thêm 1280 và 1920 đã đổi cỡ, không dùng ảnh gốc
  // (ảnh gốc hàng trăm KB–MB sẽ thắng ở hầu hết điện thoại).
  if (wide) for (const w of WIDE_IMAGE_WIDTHS) candidates.push(`${resizedImageUrl(src, w, API_BASE)!} ${w}w`);
  const srcSet = candidates.join(', ');
  return { src: one.src, srcSet, sizes: sizes ?? `${Math.round(cssWidth)}px` };
}

/**
 * srcset (mô tả w) chỉ tới bản `maxWidth` cho `<source media>` của ảnh tràn mép ở điện thoại: với `sizes=100vw`, máy 390px ở DPR 2–3 cần 780–1170px
 * nên luôn chọn bản to nhất (960), nặng gấp ~2 bản 640 trên 4G mà mắt không phân biệt được với ảnh sản phẩm nền trơn. Null khi ảnh không đổi cỡ được.
 */
export function cappedSrcSet(src: string, maxWidth: number): string | null {
  const widths = IMAGE_WIDTHS.filter((w) => w <= maxWidth);
  const urls = widths.map((w) => resizedImageUrl(src, w, API_BASE));
  if (widths.length < 2 || urls.some((u) => !u)) return null;
  return urls.map((u, i) => `${u} ${widths[i]}w`).join(', ');
}

/**
 * Đường lùi cho `<img>` đi qua bộ đổi cỡ mà không dùng `useSizedImage`: bản đổi cỡ lỗi (nguồn quá lớn, hết giờ, API tạm hỏng)
 * thì chuyển sang ảnh gốc một lần. Lỗi lần hai (gốc cũng hỏng) để yên, không lặp vô hạn.
 */
export function fallBackToOriginal(original: string) {
  return (e: { currentTarget: HTMLImageElement }) => {
    const el = e.currentTarget;
    if (el.dataset.fellBack || (el.getAttribute('src') === original && !el.hasAttribute('srcset'))) return;
    el.dataset.fellBack = '1';
    el.removeAttribute('srcset');
    el.removeAttribute('sizes');
    el.src = original;
  };
}

/**
 * Ảnh đổi cỡ kèm đường lùi: nếu bản đổi cỡ lỗi (API đổi cỡ tạm hỏng, nguồn không tải được) thì thử ảnh gốc một lần rồi mới báo lỗi
 * để nơi gọi rơi về hình lá. `fallBack()` trả true khi đã chuyển sang ảnh gốc (nơi gọi không báo lỗi lần này).
 */
export function useSizedImage(src: string | null | undefined, cssWidth: number, sizes?: string, wide = false, uploadedOnly = false): { img: SizedImage | null; fallBack: () => boolean } {
  // Cờ gắn với đúng `src` đã lỗi: đổi `src` (dữ liệu hiện hành về) thì không dùng ảnh gốc của `src` mới ở lượt render đầu, trước khi effect kịp xoá cờ.
  const [origFor, setOrigFor] = useState<string | null>(null);
  const original = !!src && origFor === src;
  if (!src) return { img: null, fallBack: () => false };
  const sized = sizedImage(src, cssWidth, sizes, wide, uploadedOnly);
  const resized = sized.src !== src || !!sized.srcSet;
  return {
    img: original ? { src } : sized,
    fallBack: () => {
      if (!resized || original) return false;
      setOrigFor(src);
      return true;
    },
  };
}
