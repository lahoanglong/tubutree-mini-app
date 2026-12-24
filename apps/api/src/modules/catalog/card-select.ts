import type { Prisma } from '@prisma/client';
import { PUBLIC_VARIATION_WHERE } from './price-hygiene';
import { VARIATION_ORDER_BY } from './variation-order';
import { publicProductThumb } from '../../common/public-image';

export const CARD_VARIATION_SELECT = { id: true, sku: true, retailPrice: true, salePrice: true, stock: true } satisfies Prisma.VariationSelect;

/**
 * Cột Product mà thẻ sản phẩm thật sự đọc. Không có `description`/`ingredients` (văn bản dài) và `images` (base64 tới ~1,5 triệu ký tự
 * mỗi ảnh khi chưa cấu hình Cloudinary): ảnh đầu chỉ cần khi thẻ không có `thumbnail`, nạp riêng bằng `withCoverImages`.
 */
export const CARD_SELECT = {
  id: true,
  slug: true,
  brand: true,
  name: true,
  thumbnail: true,
  basePrice: true,
  salePrice: true,
  isFeatured: true,
  ratingAvg: true,
  reviewCount: true,
  soldExternal: true,
  soldApp: true,
  createdAt: true,
  fulfilment: true,
  storefrontId: true,
  /** Một boolean: thẻ ghi "Hình minh hoạ" trên ảnh đầu khi ảnh là ảnh sản phẩm tương đương. */
  imageIllustrative: true,
} satisfies Prisma.ProductSelect;

/** Thẻ kèm phân loại đang bán (không có `dealerPrices` và cột nội bộ) theo thứ tự giá để chọn phân loại đại diện. */
export const CARD_PRODUCT_SELECT = {
  ...CARD_SELECT,
  /** Chỉ để đọc nhóm khu (`zoneGroupOf`); không đưa nguyên cột vào payload thẻ. */
  categoryIds: true,
  variations: { where: PUBLIC_VARIATION_WHERE, orderBy: VARIATION_ORDER_BY, select: CARD_VARIATION_SELECT },
} satisfies Prisma.ProductSelect;

/**
 * Thẻ danh sách chỉ cần biết còn hàng hay không: số tồn (kể cả tồn ảo 99.999.988 của hàng không quản kho) được chọn từ DB để tính cờ này
 * và KHÔNG được đưa vào payload thẻ. Thẻ của danh mục và wishlist gọi hàm này thay vì tự đọc `stock`; spec của file này khoá rằng payload các thẻ đó không có số tồn.
 */
export function cardInStock(variations: readonly { stock: number }[]): boolean {
  return variations.some((v) => v.stock > 0);
}

type RawReader = { $queryRaw: <T>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T> };

/**
 * Bổ sung `images` (chỉ phần tử đầu) cho thẻ không có thumbnail, để `publicProductThumb` dự phòng bằng ảnh đầu. Một câu SQL đọc
 * đúng `images[1]` của các thẻ đó; thẻ đã có thumbnail (hay hàng đã mang sẵn `images`) không tốn truy vấn nào.
 */
export async function withCoverImages<T extends { id: string; thumbnail: string | null; images?: readonly string[] | null }>(
  db: RawReader,
  rows: readonly T[],
): Promise<(T & { images: readonly string[] })[]> {
  const missing = rows.filter((r) => !r.thumbnail && r.images === undefined).map((r) => r.id);
  const cover = new Map<string, string>();
  if (missing.length > 0) {
    const found = await db.$queryRaw<{ id: string; cover: string | null }[]>`
      SELECT "id", "images"[1] AS "cover" FROM "products" WHERE "id" = ANY(${missing}::text[])`;
    for (const f of found) if (f.cover) cover.set(f.id, f.cover);
  }
  return rows.map((r) => ({ ...r, images: r.images ?? (cover.has(r.id) ? [cover.get(r.id)!] : []) }));
}

/**
 * Ảnh thẻ theo id sản phẩm: `thumbnail`, thiếu thì ảnh đầu. Ảnh dự phòng đọc lỗi thì trả ảnh của các sản phẩm còn lại và gọi `onError`:
 * danh sách Giờ vàng và giỏ hàng vẫn phải bán được khi chỉ thiếu ảnh.
 */
export async function productThumbs(
  db: RawReader,
  products: readonly { id: string; thumbnail: string | null }[],
  onError: (err: unknown) => void,
): Promise<Map<string, string | null>> {
  const unique = [...new Map(products.map((p) => [p.id, { id: p.id, thumbnail: p.thumbnail }])).values()];
  let rows: readonly { id: string; thumbnail: string | null; images?: readonly string[] }[] = unique;
  try {
    rows = await withCoverImages(db, unique);
  } catch (err) {
    onError(err);
  }
  return new Map(rows.map((r) => [r.id, publicProductThumb(r)]));
}
