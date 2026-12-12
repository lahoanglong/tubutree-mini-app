/** ID Meta Pixel của Tubu Tree (15–16 chữ số). Trống hoặc sai khuôn = pixel tắt; đổi ở tab Cấu hình có hiệu lực ngay, không cần build lại web. */
export const META_PIXEL_ID_KEY = 'storefront.meta_pixel_id';

/** Pixel "Tubu Tree Web" (ID công khai, không phải bí mật). Admin đổi hay xoá trắng ở tab Cấu hình để đổi pixel hoặc tắt hẳn. */
export const META_PIXEL_ID_DEFAULT = '1689967375869335';

export const META_PIXEL_ID_RE = /^\d{15,16}$/;

/** Giá trị công khai: chỉ ID đúng khuôn, mọi giá trị khác (số khác độ dài, chuỗi lạ, có dấu cách) trả chuỗi rỗng để client không nạp pixel. */
export function metaPixelIdOf(raw: unknown): string {
  const v = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
  return META_PIXEL_ID_RE.test(v) ? v : '';
}
