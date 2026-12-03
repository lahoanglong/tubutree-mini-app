import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { assessReviewProductMatch, type ReviewMatchResult } from '../reviews/review-product-match';
import { REVIEW_IMAGE_REMOVE_ACTION, REVIEW_IMAGE_RESTORE_ACTION } from '../reviews/review-removed-images';

export { REVIEW_IMAGE_REMOVE_ACTION, REVIEW_IMAGE_RESTORE_ACTION };

export const REVIEW_IMAGE_REASON_MAX = 200;
/** Trần ảnh của đánh giá khách viết trong app (cùng `@ArrayMaxSize` của CreateReviewDto): khôi phục không được vượt. */
const APP_REVIEW_MAX_IMAGES = 5;
/** Trần số dòng sổ đọc một lần khi dựng danh sách ảnh đã gỡ: dữ liệu dọn tay của chủ chỉ tới vài trăm dòng. */
const AUDIT_READ_CAP = 5000;
/** Trần số đánh giá sàn có ảnh được phân loại một lần khi lọc theo mức nghi ngờ. */
const MATCH_SCAN_CAP = 3000;

export type ReviewMatchFilter = 'suspect' | 'multi' | 'sibling';

export interface RemovedReviewImage {
  auditId: string;
  at: string;
  reason: string | null;
  /** Chỉ có với ảnh là link https (hiện được thumbnail); ảnh tải lên (base64) thì null để khỏi trả hàng trăm KB. */
  preview: string | null;
}

interface RemovePayload {
  reviewId: string;
  image: string;
  index: number;
  reason?: string | null;
}

const asRemovePayload = (p: Prisma.JsonValue): RemovePayload | null => {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const o = p as Record<string, unknown>;
  if (typeof o.reviewId !== 'string' || typeof o.image !== 'string' || typeof o.index !== 'number') return null;
  return { reviewId: o.reviewId, image: o.image, index: o.index, reason: typeof o.reason === 'string' ? o.reason : null };
};

const httpsPreview = (image: string): string | null => {
  if (!image.startsWith('https://') || image.length > 2000) return null;
  try {
    return new URL(image).protocol === 'https:' ? image : null;
  } catch {
    return null;
  }
};

type Reader = Pick<PrismaService, '$queryRaw'>;

/** Điều kiện "dòng REMOVE chưa có dòng RESTORE trỏ về" (đọc bằng SQL để không kéo cả chuỗi ảnh base64 trong payload về Node). */
const notRestored = Prisma.sql`NOT EXISTS (
  SELECT 1 FROM "admin_audit_logs" r
   WHERE r."action" = ${REVIEW_IMAGE_RESTORE_ACTION} AND r."targetIds" && a."targetIds" AND r."payload"->>'restoresAuditId' = a."id")`;

/** Ảnh đã gỡ mà CHƯA khôi phục, theo id đánh giá, cho đúng các đánh giá của một trang. Chỉ đọc id, lý do và (với link https) chính link làm thumbnail. */
export async function activeRemovals(db: Reader, reviewIds: readonly string[]): Promise<Map<string, RemovedReviewImage[]>> {
  const out = new Map<string, RemovedReviewImage[]>();
  if (reviewIds.length === 0) return out;
  const ids = [...reviewIds];
  const rows = await db.$queryRaw<{ id: string; at: Date; reviewId: string; reason: string | null; preview: string | null }[]>`
    SELECT a."id", a."createdAt" AS "at", a."payload"->>'reviewId' AS "reviewId", a."payload"->>'reason' AS "reason",
           CASE WHEN a."payload"->>'image' LIKE 'https://%' AND length(a."payload"->>'image') <= 2000 THEN a."payload"->>'image' END AS "preview"
      FROM "admin_audit_logs" a
     WHERE a."action" = ${REVIEW_IMAGE_REMOVE_ACTION}
       AND a."targetIds" && ${ids}::text[]
       AND a."payload"->>'reviewId' IS NOT NULL AND a."payload"->>'image' IS NOT NULL
       AND ${notRestored}
     ORDER BY a."createdAt" DESC, a."id" DESC
     LIMIT ${AUDIT_READ_CAP}`;
  for (const r of rows) {
    const list = out.get(r.reviewId) ?? [];
    list.push({ auditId: r.id, at: r.at.toISOString(), reason: r.reason, preview: r.preview ? httpsPreview(r.preview) : null });
    out.set(r.reviewId, list);
  }
  return out;
}

/** id đánh giá còn ít nhất một ảnh đã gỡ chưa khôi phục (cho bộ lọc "Có ảnh đã gỡ"). */
export async function reviewIdsWithRemovals(db: Reader): Promise<string[]> {
  const rows = await db.$queryRaw<{ reviewId: string }[]>`
    SELECT DISTINCT a."payload"->>'reviewId' AS "reviewId"
      FROM "admin_audit_logs" a
     WHERE a."action" = ${REVIEW_IMAGE_REMOVE_ACTION}
       AND a."payload"->>'reviewId' IS NOT NULL AND a."payload"->>'image' IS NOT NULL
       AND ${notRestored}
     LIMIT ${AUDIT_READ_CAP}`;
  return rows.map((r) => r.reviewId);
}

export function matchOf(r: { source: string; variantLabel: string | null; product: { name: string; variations: { name: string }[] } }): ReviewMatchResult {
  if (r.source === 'APP') return { level: 'ok', foreignOptions: [] };
  return assessReviewProductMatch({ productName: r.product.name, variationNames: r.product.variations.map((v) => v.name), variantLabel: r.variantLabel });
}

const matchesFilter = (level: ReviewMatchResult['level'], f: ReviewMatchFilter) => (f === 'suspect' ? level !== 'ok' : level === f);

/** id đánh giá sàn CÓ ẢNH có mức nghi ngờ khớp bộ lọc (phân loại bằng chữ, không nhìn ảnh). */
export async function suspectReviewIds(db: Pick<PrismaService, 'review'>, f: ReviewMatchFilter): Promise<string[]> {
  const rows = await db.review.findMany({
    where: { source: { not: 'APP' }, variantLabel: { not: null }, NOT: { images: { isEmpty: true } } },
    // Mới nhất trước: quá trần thì đợt nhập cũ nhất rơi ra ngoài chứ không phải đợt đang cần dọn.
    orderBy: { id: 'desc' },
    take: MATCH_SCAN_CAP,
    select: { id: true, source: true, variantLabel: true, product: { select: { name: true, variations: { select: { name: true } } } } },
  });
  return rows.filter((r) => matchesFilter(matchOf(r).level, f)).map((r) => r.id);
}

@Injectable()
export class ReviewImageModerationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Gỡ MỘT ảnh khỏi đánh giá (giữ chữ, sao, các ảnh khác). `key` là phần tử `imageVersions` của ảnh admin đang xem: khách hay một admin khác vừa
   * đổi ảnh thì không khớp và trả 409, nên không gỡ nhầm ảnh khác. Ảnh được giữ nguyên trong sổ để khôi phục.
   */
  async remove(actorId: string, reviewId: string, index: number, key: string, reason?: string | null) {
    // Độ dài đã được DTO chặn ở REVIEW_IMAGE_REASON_MAX; ở đây chỉ cắt khoảng trắng.
    const cleanReason = reason?.trim() ? reason.trim() : null;
    return this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ images: string[]; imageVersions: string[]; productId: string }[]>`
        SELECT "images", "imageVersions", "productId" FROM "reviews" WHERE "id" = ${reviewId} FOR UPDATE`;
      if (!row) throw new NotFoundException('Không tìm thấy đánh giá.');
      if (!Number.isInteger(index) || index < 0 || index >= row.images.length || row.imageVersions[index] !== key) {
        throw new ConflictException('Ảnh vừa được đổi. Hãy tải lại danh sách rồi thử lại.');
      }
      const image = row.images[index]!;
      const next = row.images.filter((_, i) => i !== index);
      await tx.review.update({ where: { id: reviewId }, data: { images: next } });
      const audit = await tx.adminAuditLog.create({
        data: { actorId, action: REVIEW_IMAGE_REMOVE_ACTION, targetType: 'REVIEW', targetIds: [reviewId], payload: { reviewId, productId: row.productId, index, key, image, reason: cleanReason } },
        select: { id: true },
      });
      return { ok: true as const, auditId: audit.id, remaining: next.length };
    });
  }

  /** Khôi phục ảnh đã gỡ (theo dòng REMOVE trong sổ), về đúng vị trí cũ nếu còn chỗ. Mỗi lần gỡ chỉ khôi phục được một lần. */
  async restore(actorId: string, reviewId: string, auditId: string) {
    return this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ images: string[]; source: string }[]>`SELECT "images", "source"::text AS "source" FROM "reviews" WHERE "id" = ${reviewId} FOR UPDATE`;
      if (!row) throw new NotFoundException('Không tìm thấy đánh giá.');
      const audit = await tx.adminAuditLog.findUnique({ where: { id: auditId }, select: { action: true, targetIds: true, payload: true } });
      const p = audit && audit.action === REVIEW_IMAGE_REMOVE_ACTION && audit.targetIds.includes(reviewId) ? asRemovePayload(audit.payload) : null;
      if (!p || p.reviewId !== reviewId) throw new NotFoundException('Không tìm thấy lần gỡ ảnh này.');
      const done = await tx.adminAuditLog.findFirst({
        where: { action: REVIEW_IMAGE_RESTORE_ACTION, targetIds: { has: reviewId }, payload: { path: ['restoresAuditId'], equals: auditId } },
        select: { id: true },
      });
      if (done) throw new ConflictException('Ảnh này đã được khôi phục.');
      if (row.images.includes(p.image)) throw new ConflictException('Đánh giá đang có ảnh này rồi.');
      if (row.source === 'APP' && row.images.length >= APP_REVIEW_MAX_IMAGES) throw new ConflictException(`Đánh giá của khách đã đủ ${APP_REVIEW_MAX_IMAGES} ảnh (khách có thể đã sửa ảnh), không khôi phục thêm được.`);
      const next = [...row.images];
      next.splice(Math.min(Math.max(0, p.index), next.length), 0, p.image);
      await tx.review.update({ where: { id: reviewId }, data: { images: next } });
      await tx.adminAuditLog.create({ data: { actorId, action: REVIEW_IMAGE_RESTORE_ACTION, targetType: 'REVIEW', targetIds: [reviewId], payload: { reviewId, restoresAuditId: auditId } } });
      return { ok: true as const, images: next.length };
    });
  }
}
