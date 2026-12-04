import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { cleanShopReply, normalizeBulkReplyIds, REVIEW_SHOP_REPLY_BULK_ENABLED_KEY, REVIEW_SHOP_REPLY_ENABLED_KEY, SHOP_REPLY_AUTHOR } from './review-feedback';

export const REVIEW_SHOP_REPLY_TEMPLATE = 'REVIEW_SHOP_REPLY';
export const REVIEW_SHOP_REPLY_AUDIT_ACTION = 'REVIEW_SHOP_REPLY';
/** Khoá khử trùng: khách chỉ nhận MỘT tin cho mỗi đánh giá, sửa/xoá/trả lời lại không báo thêm. */
export const shopReplyDedupeKey = (reviewId: string): string => `review-reply:${reviewId}`;

/** Kết quả một lượt trả lời hàng loạt: mỗi mã đánh giá nằm ở đúng một trong hai danh sách. */
export interface BulkReplyResult {
  replied: string[];
  skipped: { id: string; reason: 'already' | 'unavailable' | 'error' }[];
}

export interface ShopReplyView {
  text: string;
  at: Date;
  author: string;
}

/**
 * Trả lời của shop (cờ `reviews.shop_reply_enabled`, mặc định tắt: ghi trả 404). Bản đầu CHỈ quản trị viên (ADMIN) trả lời, dưới tên "Tubu Tree"; mỗi đánh giá
 * tối đa một câu trả lời (1–1.000 ký tự, không HTML, không đường dẫn), sửa/xoá được. Chỉ đánh giá trong app (`source = APP`) đang hiện. Khách đã viết đánh giá nhận
 * MỘT tin trong app (`inAppOnly`, không ZNS) ở lần trả lời đầu. Mọi lần ghi/xoá có một dòng `admin_audit_logs` cùng giao dịch.
 */
@Injectable()
export class ReviewShopReplyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  private async assertEnabled(): Promise<void> {
    if ((await this.config.get<boolean>(REVIEW_SHOP_REPLY_ENABLED_KEY, false)) !== true) throw new NotFoundException();
  }

  async put(actorId: string, reviewId: string, rawText: unknown): Promise<ShopReplyView> {
    await this.assertEnabled();
    const out = await this.write(actorId, reviewId, cleanShopReply(rawText), false);
    // `skipIfReplied` = false nên không bao giờ rơi vào nhánh "đã có".
    return out as ShopReplyView;
  }

  /**
   * Trả lời MỘT câu cho nhiều đánh giá (cờ `reviews.shop_reply_bulk_enabled` + cờ trả lời, mặc định TẮT: 404). Chỉ điền chỗ còn trống: đánh giá đã có câu trả lời,
   * đã ẩn, của sàn hoặc không còn thì bỏ qua và báo lý do, KHÔNG ghi đè câu đã viết tay. Tuần tự từng dòng (mỗi dòng một giao dịch + một nhật ký quản trị đánh dấu `bulk`,
   * khách có tài khoản nhận MỘT tin trong app như trả lời lẻ); một dòng lỗi lạ không làm hỏng các dòng khác.
   */
  async putBulk(actorId: string, rawIds: unknown, rawText: unknown): Promise<BulkReplyResult> {
    await this.assertEnabled();
    if ((await this.config.get<boolean>(REVIEW_SHOP_REPLY_BULK_ENABLED_KEY, false)) !== true) throw new NotFoundException();
    const text = cleanShopReply(rawText);
    const ids = normalizeBulkReplyIds(rawIds);
    const result: BulkReplyResult = { replied: [], skipped: [] };
    for (const id of ids) {
      try {
        const out = await this.write(actorId, id, text, true);
        if ('skipped' in out) result.skipped.push({ id, reason: out.skipped });
        else result.replied.push(id);
      } catch (err) {
        result.skipped.push({ id, reason: err instanceof NotFoundException ? 'unavailable' : 'error' });
      }
    }
    return result;
  }

  /** Ghi một câu trả lời (giao dịch + nhật ký) rồi báo khách. `skipIfReplied`: gặp dòng đã có câu trả lời thì không ghi, trả `{ skipped: 'already' }`. */
  private async write(actorId: string, reviewId: string, text: string, skipIfReplied: boolean): Promise<ShopReplyView | { skipped: 'already' }> {
    const saved = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; userId: string | null; productId: string; isVisible: boolean; source: string; hadReply: boolean }[]>`
        SELECT id, "userId", "productId", "isVisible", source::text AS source, ("shopReplyText" IS NOT NULL) AS "hadReply" FROM reviews WHERE id = ${reviewId} FOR UPDATE`;
      const review = rows[0];
      if (!review || review.source !== 'APP') throw new NotFoundException('Không tìm thấy đánh giá để trả lời.');
      if (!review.isVisible) throw new NotFoundException('Hiện lại đánh giá trước khi trả lời.');
      if (skipIfReplied && review.hadReply) return null;
      const at = new Date();
      await tx.review.update({ where: { id: reviewId }, data: { shopReplyText: text, shopReplyAt: at, shopReplyById: actorId } });
      await tx.adminAuditLog.create({
        data: {
          actorId,
          action: REVIEW_SHOP_REPLY_AUDIT_ACTION,
          targetType: 'REVIEW',
          targetIds: [reviewId],
          payload: { op: review.hadReply ? 'EDIT' : 'CREATE', length: text.length, ...(skipIfReplied ? { bulk: true } : {}) },
        },
      });
      return { at, userId: review.userId, productId: review.productId };
    });
    if (!saved) return { skipped: 'already' };
    await this.notifyAuthor(reviewId, saved.userId, saved.productId);
    return { text, at: saved.at, author: SHOP_REPLY_AUTHOR };
  }

  async remove(actorId: string, reviewId: string): Promise<{ removed: boolean }> {
    await this.assertEnabled();
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; hadReply: boolean }[]>`SELECT id, ("shopReplyText" IS NOT NULL) AS "hadReply" FROM reviews WHERE id = ${reviewId} FOR UPDATE`;
      const review = rows[0];
      if (!review) throw new NotFoundException('Không tìm thấy đánh giá.');
      if (!review.hadReply) return { removed: false };
      await tx.review.update({ where: { id: reviewId }, data: { shopReplyText: null, shopReplyAt: null, shopReplyById: null } });
      await tx.adminAuditLog.create({ data: { actorId, action: REVIEW_SHOP_REPLY_AUDIT_ACTION, targetType: 'REVIEW', targetIds: [reviewId], payload: { op: 'DELETE' } } });
      return { removed: true };
    });
  }

  /** Một tin trong app, lần đầu cho mỗi đánh giá (dedupeKey). Khách không còn (đánh giá nhập từ sàn đã loại ở `put`) hay lỗi gửi thì bỏ qua: câu trả lời đã lưu. */
  private async notifyAuthor(reviewId: string, userId: string | null, productId: string): Promise<void> {
    if (!userId) return;
    try {
      const product = await this.prisma.product.findUnique({ where: { id: productId }, select: { name: true, slug: true } });
      await this.notifications.notify(
        userId,
        REVIEW_SHOP_REPLY_TEMPLATE,
        { product: product?.name ?? 'sản phẩm', ...(product?.slug ? { product_slug: product.slug } : {}) },
        { dedupeKey: shopReplyDedupeKey(reviewId), inAppOnly: true },
      );
    } catch {
      /* câu trả lời đã lưu; tin chỉ là báo thêm */
    }
  }
}
