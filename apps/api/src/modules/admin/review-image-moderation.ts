import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { assessReviewProductMatch, type ReviewMatchResult } from '../reviews/review-product-match';

/** Sổ `AdminAuditLog`: mỗi lần gỡ một ảnh là một dòng REMOVE giữ nguyên ảnh để hoàn tác; mỗi lần khôi phục là một dòng RESTORE trỏ về dòng REMOVE. */
export const REVIEW_IMAGE_REMOVE_ACTION = 'REVIEW_IMAGE_REMOVE';
export const REVIEW_IMAGE_RESTORE_ACTION = 'REVIEW_IMAGE_RESTORE';
export const REVIEW_IMAGE_REASON_MAX = 200;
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

const restoredAuditId = (p: Prisma.JsonValue): string | null => {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const v = (p as Record<string, unknown>).restoresAuditId;
  return typeof v === 'string' ? v : null;
};

const httpsPreview = (image: string): string | null => {
  if (!image.startsWith('https://') || image.length > 2000) return null;
  try {
    return new URL(image).protocol === 'https:' ? image : null;
  } catch {
    return null;
  }
};

type Reader = Pick<PrismaService, 'adminAuditLog'>;

/** Ảnh đã gỡ mà CHƯA khôi phục, theo id đánh giá. Đọc sổ một lần cho cả trang. */
export async function activeRemovals(db: Reader, reviewIds?: readonly string[]): Promise<Map<string, RemovedReviewImage[]>> {
  const where: Prisma.AdminAuditLogWhereInput = {
    action: { in: [REVIEW_IMAGE_REMOVE_ACTION, REVIEW_IMAGE_RESTORE_ACTION] },
    ...(reviewIds ? { targetIds: { hasSome: [...reviewIds] } } : {}),
  };
  const rows = await db.adminAuditLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: AUDIT_READ_CAP, select: { id: true, action: true, targetIds: true, payload: true, createdAt: true } });
  const restored = new Set(rows.filter((r) => r.action === REVIEW_IMAGE_RESTORE_ACTION).map((r) => restoredAuditId(r.payload)).filter((x): x is string => x !== null));
  const out = new Map<string, RemovedReviewImage[]>();
  for (const r of rows) {
    if (r.action !== REVIEW_IMAGE_REMOVE_ACTION || restored.has(r.id)) continue;
    const p = asRemovePayload(r.payload);
    if (!p) continue;
    const list = out.get(p.reviewId) ?? [];
    list.push({ auditId: r.id, at: r.createdAt.toISOString(), reason: p.reason ?? null, preview: httpsPreview(p.image) });
    out.set(p.reviewId, list);
  }
  return out;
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
    orderBy: { id: 'asc' },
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
      const [row] = await tx.$queryRaw<{ images: string[] }[]>`SELECT "images" FROM "reviews" WHERE "id" = ${reviewId} FOR UPDATE`;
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
      const next = [...row.images];
      next.splice(Math.min(Math.max(0, p.index), next.length), 0, p.image);
      await tx.review.update({ where: { id: reviewId }, data: { images: next } });
      await tx.adminAuditLog.create({ data: { actorId, action: REVIEW_IMAGE_RESTORE_ACTION, targetType: 'REVIEW', targetIds: [reviewId], payload: { reviewId, restoresAuditId: auditId } } });
      return { ok: true as const, images: next.length };
    });
  }
}
