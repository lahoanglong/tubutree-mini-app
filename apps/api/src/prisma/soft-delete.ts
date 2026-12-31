import type { Prisma } from '@prisma/client';

/**
 * Rải vào `where` của truy vấn đơn PHẢI thấy cả đơn đã xoá (chống trùng, webhook, đối soát, ẩn danh tài khoản):
 * khoá `deletedAt` có mặt thì middleware không thêm lọc.
 */
export const INCLUDE_DELETED = { deletedAt: undefined } as const;

/** `findUnique`/`update` cố ý không lọc: tra theo khoá duy nhất (idempotency, webhook) phải thấy đơn để không tạo lại. */
const HIDDEN_ACTIONS: ReadonlySet<string> = new Set(['findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy']);

export const hideDeletedOrders: Prisma.Middleware = (params, next) => {
  if (params.model !== 'Order' || !HIDDEN_ACTIONS.has(params.action)) return next(params);
  const where = params.args?.where;
  if (where && 'deletedAt' in where) return next(params);
  return next({ ...params, args: { ...params.args, where: { ...where, deletedAt: null } } });
};
