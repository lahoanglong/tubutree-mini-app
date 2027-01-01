import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { decodeKeysetCursor, encodeKeysetCursor, KEYSET_ORDER, keysetAfter } from '../../common/keyset-cursor';

/**
 * Thứ tự danh sách đánh giá ở trang sản phẩm (`GET /products/:slug/reviews?sort=`). `newest` là mặc định và là thứ tự cũ (mới nhất trước, con trỏ keyset
 * `createdAt,id` như trước, không đổi một byte); hai thứ tự theo sao vẫn phá hoà bằng `createdAt desc, id desc` nên phân trang không lặp, không sót dòng.
 * Chỉ đổi thứ tự dòng trong danh sách: số liệu tổng (`average`, `count`, `distribution`, JSON-LD AggregateRating) tính trên mọi đánh giá đang hiện, không theo `sort`.
 */
export const REVIEW_SORTS = ['newest', 'rating_desc', 'rating_asc', 'helpful'] as const;
export type ReviewSort = (typeof REVIEW_SORTS)[number];

const BAD_CURSOR = 'Con trỏ trang không hợp lệ. Bạn tải lại danh sách nhé.';

export function reviewOrderBy(sort: ReviewSort | undefined): Prisma.ReviewOrderByWithRelationInput[] {
  if (sort === 'helpful') return [{ helpfulCount: 'desc' }, ...KEYSET_ORDER];
  if (sort === 'rating_desc') return [{ rating: 'desc' }, ...KEYSET_ORDER];
  if (sort === 'rating_asc') return [{ rating: 'asc' }, ...KEYSET_ORDER];
  return KEYSET_ORDER;
}

/** Con trỏ của dòng cuối trang. Thứ tự mặc định giữ con trỏ cũ; thứ tự theo sao thêm `rating` và tên thứ tự để con trỏ của thứ tự khác bị từ chối. */
export function reviewCursorFor(sort: ReviewSort | undefined, row: { rating: number; helpfulCount?: number; createdAt: Date; id: string }): string {
  if (!sort || sort === 'newest') return encodeKeysetCursor(row);
  // `helpful` ghi số lượt Hữu ích ở chỗ của `rating`: cùng khuôn con trỏ, khác tên thứ tự nên con trỏ của thứ tự khác vẫn bị từ chối.
  const key = sort === 'helpful' ? (row.helpfulCount ?? 0) : row.rating;
  return Buffer.from(`s:${sort}|${key}|${row.createdAt.getTime()}|${row.id}`, 'utf8').toString('base64url');
}

/**
 * `top`: đánh giá có ảnh trước, trong mỗi nhóm nhiều lượt Hữu ích rồi mới nhất. Prisma không sắp được theo "mảng ảnh có rỗng không" nên đọc hai
 * nhóm bằng hai truy vấn; con trỏ ghi nhóm của dòng cuối.
 */
export async function findTopReviews<T extends { id: string; createdAt: Date; helpfulCount: number }>(
  find: (where: Prisma.ReviewWhereInput, orderBy: Prisma.ReviewOrderByWithRelationInput[], take: number) => Promise<T[]>,
  where: Prisma.ReviewWhereInput,
  hasPhoto: Prisma.ReviewWhereInput,
  noPhoto: Prisma.ReviewWhereInput,
  cursor: string | undefined,
  take: number,
): Promise<{ rows: T[]; cursorOf: (row: T) => string }> {
  const after = cursor ? decodeTopCursor(cursor) : null;
  const orderBy: Prisma.ReviewOrderByWithRelationInput[] = [{ helpfulCount: 'desc' }, ...KEYSET_ORDER];
  const below = after
    ? [{ OR: [{ helpfulCount: { lt: after.helpful } }, { helpfulCount: after.helpful, ...keysetAfter(after) }] }]
    : [];
  const withPhoto = !after || after.photo ? await find({ AND: [where, hasPhoto, ...below] }, orderBy, take) : [];
  // Con trỏ đã sang nhóm không ảnh thì điều kiện "sau con trỏ" áp cho nhóm đó; còn ở nhóm có ảnh thì nhóm không ảnh đọc từ đầu.
  const rest =
    withPhoto.length < take
      ? await find({ AND: [where, noPhoto, ...(after && !after.photo ? below : [])] }, orderBy, take - withPhoto.length)
      : [];
  const photoIds = new Set(withPhoto.map((r) => r.id));
  return {
    rows: [...withPhoto, ...rest],
    cursorOf: (r) => Buffer.from(`s:top|${photoIds.has(r.id) ? 1 : 0}.${r.helpfulCount}|${r.createdAt.getTime()}|${r.id}`, 'utf8').toString('base64url'),
  };
}

function decodeTopCursor(raw: string): { photo: boolean; helpful: number; createdAt: Date; id: string } {
  const parts = Buffer.from(raw, 'base64url').toString('utf8').split('|');
  const [tag, keyText, msText, id] = parts;
  const key = /^([01])\.(\d{1,9})$/.exec(keyText ?? '');
  const createdAt = new Date(Number(msText));
  if (parts.length !== 4 || tag !== 's:top' || !key || !/^\d{1,15}$/.test(msText ?? '') || Number.isNaN(createdAt.getTime()) || !id || id.length > 64) {
    throw new BadRequestException(BAD_CURSOR);
  }
  return { photo: key[1] === '1', helpful: Number(key[2]), createdAt, id };
}

/**
 * `top`: đánh giá có ảnh trước, trong mỗi nhóm nhiều lượt Hữu ích rồi mới nhất. Prisma không sắp được theo "mảng ảnh có rỗng không" nên đọc hai
 * nhóm bằng hai truy vấn; con trỏ ghi nhóm của dòng cuối.
 */
export async function findTopReviews<T extends { id: string; createdAt: Date; helpfulCount: number }>(
  find: (where: Prisma.ReviewWhereInput, orderBy: Prisma.ReviewOrderByWithRelationInput[], take: number) => Promise<T[]>,
  where: Prisma.ReviewWhereInput,
  hasPhoto: Prisma.ReviewWhereInput,
  noPhoto: Prisma.ReviewWhereInput,
  cursor: string | undefined,
  take: number,
): Promise<{ rows: T[]; cursorOf: (row: T) => string }> {
  const after = cursor ? decodeTopCursor(cursor) : null;
  const orderBy: Prisma.ReviewOrderByWithRelationInput[] = [{ helpfulCount: 'desc' }, ...KEYSET_ORDER];
  const below = after ? [{ OR: [{ helpfulCount: { lt: after.helpful } }, { helpfulCount: after.helpful, ...keysetAfter(after) }] }] : [];
  const withPhoto = !after || after.photo ? await find({ AND: [where, hasPhoto, ...below] }, orderBy, take) : [];
  // Con trỏ đã sang nhóm không ảnh thì "sau con trỏ" áp cho nhóm đó; con trỏ còn ở nhóm có ảnh thì nhóm không ảnh đọc từ đầu.
  const rest = withPhoto.length < take ? await find({ AND: [where, noPhoto, ...(after && !after.photo ? below : [])] }, orderBy, take - withPhoto.length) : [];
  const photoIds = new Set(withPhoto.map((r) => r.id));
  return {
    rows: [...withPhoto, ...rest],
    cursorOf: (r) => Buffer.from(`s:top|${photoIds.has(r.id) ? 1 : 0}.${r.helpfulCount}|${r.createdAt.getTime()}|${r.id}`, 'utf8').toString('base64url'),
  };
}

function decodeTopCursor(raw: string): { photo: boolean; helpful: number; createdAt: Date; id: string } {
  const parts = Buffer.from(raw, 'base64url').toString('utf8').split('|');
  const [tag, keyText, msText, id] = parts;
  const key = /^([01])\.(\d{1,9})$/.exec(keyText ?? '');
  const createdAt = new Date(Number(msText));
  if (parts.length !== 4 || tag !== 's:top' || !key || !/^\d{1,15}$/.test(msText ?? '') || Number.isNaN(createdAt.getTime()) || !id || id.length > 64) {
    throw new BadRequestException(BAD_CURSOR);
  }
  return { photo: key[1] === '1', helpful: Number(key[2]), createdAt, id };
}

/** Điều kiện lấy các dòng đứng SAU con trỏ theo đúng thứ tự `sort`. Con trỏ của thứ tự khác (hay sai khuôn) thì 400. */
export function reviewAfter(sort: ReviewSort | undefined, raw: string): Prisma.ReviewWhereInput {
  if (!sort || sort === 'newest') return keysetAfter(decodeKeysetCursor(raw));
  const text = Buffer.from(raw, 'base64url').toString('utf8');
  const parts = text.split('|');
  const [tag, ratingText, msText, id] = parts;
  const rating = Number(ratingText);
  const ms = Number(msText);
  const keyRe = sort === 'helpful' ? /^\d{1,9}$/ : /^[1-5]$/;
  if (parts.length !== 4 || tag !== `s:${sort}` || !keyRe.test(ratingText ?? '') || !/^\d{1,15}$/.test(msText ?? '') || !Number.isFinite(ms) || !id || id.length > 64) {
    throw new BadRequestException(BAD_CURSOR);
  }
  const createdAt = new Date(ms);
  if (Number.isNaN(createdAt.getTime())) throw new BadRequestException(BAD_CURSOR);
  if (sort === 'helpful') return { OR: [{ helpfulCount: { lt: rating } }, { helpfulCount: rating, ...keysetAfter({ createdAt, id }) }] };
  const sameRating = { rating, ...keysetAfter({ createdAt, id }) };
  return { OR: [{ rating: sort === 'rating_desc' ? { lt: rating } : { gt: rating } }, sameRating] };
}
