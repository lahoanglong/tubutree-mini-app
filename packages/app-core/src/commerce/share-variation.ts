/**
 * Link chia sẻ món mở đúng biến thể (phân loại) người chia sẻ đang xem: `?v=<id biến thể>` (web `/san-pham/:slug?v=`, Mini `/product/:slug?v=`).
 * Chỉ thêm khi món có từ 2 phân loại; người nhận mở link thì trang chọn sẵn phân loại đó NẾU còn tồn tại và còn hàng, ngược lại chọn mặc định như
 * mọi lối vào khác (không hứa phân loại đã hết). Trang không đổi canonical/OG theo tham số này: cùng một sản phẩm, không thành bản trùng.
 */
export const SHARE_VARIATION_PARAM = 'v';

/** Cùng khuôn với mã giới thiệu: id cuid/uuid, không có ký tự lạ nào đi vào URL. */
const VARIATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Gắn `v=` vào đường dẫn (giữ mọi tham số khác và `#`). Id sai khuôn, trống, hay link đã có `v` thì trả nguyên. */
export function withShareVariation(path: string, variationId: string | null | undefined): string {
  if (!variationId || !VARIATION_ID_PATTERN.test(variationId)) return path;
  const hashAt = path.indexOf('#');
  const base = hashAt >= 0 ? path.slice(0, hashAt) : path;
  const hash = hashAt >= 0 ? path.slice(hashAt) : '';
  const queryAt = base.indexOf('?');
  if (queryAt >= 0 && new URLSearchParams(base.slice(queryAt + 1)).has(SHARE_VARIATION_PARAM)) return path;
  return `${base}${queryAt >= 0 ? '&' : '?'}${SHARE_VARIATION_PARAM}=${variationId}${hash}`;
}

/**
 * Biến thể từ link chia sẻ để chọn sẵn: có trong `variations` và còn hàng; không thì null (trang dùng lựa chọn mặc định). `search` là
 * chuỗi query (có hay không có dấu `?`) hoặc URLSearchParams.
 */
export function sharedVariationOf(search: string | URLSearchParams | null | undefined, variations: readonly { id: string; stock: number }[]): string | null {
  if (!search) return null;
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const id = params.get(SHARE_VARIATION_PARAM);
  if (!id || !VARIATION_ID_PATTERN.test(id)) return null;
  return variations.some((v) => v.id === id && v.stock > 0) ? id : null;
}
