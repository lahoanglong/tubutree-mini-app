import type { PrismaService } from '../../prisma/prisma.service';

/** Sổ `AdminAuditLog`: mỗi lần gỡ một ảnh là một dòng REMOVE giữ nguyên ảnh để hoàn tác; mỗi lần khôi phục là một dòng RESTORE trỏ về dòng REMOVE. */
export const REVIEW_IMAGE_REMOVE_ACTION = 'REVIEW_IMAGE_REMOVE';
export const REVIEW_IMAGE_RESTORE_ACTION = 'REVIEW_IMAGE_RESTORE';

type Db = Pick<PrismaService, '$queryRaw'>;

/**
 * Link https của ảnh đã gỡ mà CHƯA khôi phục, theo id đánh giá. Nhập lại đánh giá từ sàn dùng danh sách này để không đưa ảnh đã gỡ quay lại.
 * Chỉ đọc link https từ sổ (ảnh tải lên dạng base64 không cần: nhập từ sàn không bao giờ mang base64).
 */
export async function removedImageUrls(db: Db, reviewIds: readonly string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (reviewIds.length === 0) return out;
  const ids = [...reviewIds];
  const rows = await db.$queryRaw<{ reviewId: string; image: string }[]>`
    SELECT a."payload"->>'reviewId' AS "reviewId", a."payload"->>'image' AS "image"
      FROM "admin_audit_logs" a
     WHERE a."action" = ${REVIEW_IMAGE_REMOVE_ACTION}
       AND a."targetIds" && ${ids}::text[]
       AND a."payload"->>'image' LIKE 'http%'
       AND NOT EXISTS (
         SELECT 1 FROM "admin_audit_logs" r
          WHERE r."action" = ${REVIEW_IMAGE_RESTORE_ACTION}
            AND r."targetIds" && ${ids}::text[]
            AND r."payload"->>'restoresAuditId' = a."id")`;
  for (const r of rows) {
    const set = out.get(r.reviewId) ?? new Set<string>();
    set.add(r.image);
    out.set(r.reviewId, set);
  }
  return out;
}

