import type { Prisma } from '@prisma/client';

/**
 * Diễn giải phần Prisma where mà các tập người dùng dùng (OR/AND/NOT, bằng, `not`, null, startsWith) theo ngữ nghĩa NULL của SQL: so cột NULL ra
 * null, không ra false. Chỉ cho spec. Điều kiện chưa hỗ trợ thì ném lỗi để spec không xanh giả.
 */
export function evalUserWhere(w: Prisma.UserWhereInput, row: Record<string, unknown>): boolean | null {
  const parts: (boolean | null)[] = [];
  for (const [key, cond] of Object.entries(w)) {
    if (key === 'OR') {
      const r = (cond as Prisma.UserWhereInput[]).map((c) => evalUserWhere(c, row));
      parts.push(r.includes(true) ? true : r.includes(null) ? null : false);
    } else if (key === 'AND') {
      const r = (cond as Prisma.UserWhereInput[]).map((c) => evalUserWhere(c, row));
      parts.push(r.includes(false) ? false : r.includes(null) ? null : true);
    } else if (key === 'NOT') {
      const r = evalUserWhere(cond as Prisma.UserWhereInput, row);
      parts.push(r === null ? null : !r);
    } else {
      const v = row[key];
      if (cond === null) parts.push(v == null);
      else if (typeof cond === 'string') parts.push(v == null ? null : v === cond);
      else if (typeof cond === 'object' && 'not' in cond && (cond as { not: unknown }).not === null) parts.push(v != null);
      else if (typeof cond === 'object' && 'not' in cond && typeof (cond as { not: unknown }).not === 'string') parts.push(v == null ? null : v !== (cond as { not: string }).not);
      else if (typeof cond === 'object' && 'startsWith' in cond) parts.push(v == null ? null : String(v).startsWith((cond as { startsWith: string }).startsWith));
      else throw new Error(`evalUserWhere: điều kiện chưa hỗ trợ ở ${key}`);
    }
  }
  return parts.includes(false) ? false : parts.includes(null) ? null : true;
}
