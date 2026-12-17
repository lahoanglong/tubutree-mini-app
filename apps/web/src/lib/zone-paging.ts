/** Phân trang `?trang=N` của hai khu Thực phẩm và Hoa. Để ngoài `page.tsx` vì Next chỉ cho trang export `default`, `generateMetadata`, `revalidate`… */
export const FOOD_PAGE_SIZE = 48;
export const FLOWER_PAGE_SIZE = 24;

/** `?trang=` lạ (chữ, âm, 0, mảng) về trang 1; trang vượt số trang có thật được kẹp ở nơi gọi. */
export function parsePage(raw: string | string[] | undefined): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/** API chỉ cho xem tối đa 1000 trang (400 vượt trần): `?trang=` lớn hơn thế được kẹp về trần trước khi gọi, rồi kẹp tiếp theo số trang thật. */
export const API_MAX_PAGE = 1000;
