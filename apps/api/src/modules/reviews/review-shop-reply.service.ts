import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { cleanShopReply, REVIEW_SHOP_REPLY_ENABLED_KEY, SHOP_REPLY_AUTHOR } from './review-feedback';

export const REVIEW_SHOP_REPLY_TEMPLATE = 'REVIEW_SHOP_REPLY';
export const REVIEW_SHOP_REPLY_AUDIT_ACTION = 'REVIEW_SHOP_REPLY';
/** Khoá khử trùng: khách chỉ nhận MỘT tin cho mỗi đánh giá, sửa/xoá/trả lời lại không báo thêm. */
export const shopReplyDedupeKey = (reviewId: string): string => `review-reply:${reviewId}`;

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
    const text = cleanShopReply(rawText);
    const saved = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; userId: string | null; productId: string; isVisible: boolean; source: string; hadReply: boolean }[]>`
        SELECT id, "userId", "productId", "isVisible", source::text AS source, ("shopReplyText" IS NOT NULL) AS "hadReply" FROM reviews WHERE id = ${reviewId} FOR UPDATE`;
      const review = rows[0];
      if (!review || review.source !== 'APP') throw new NotFoundException('Không tìm thấy đánh giá để trả lời.');
      if (!review.isVisible) throw new NotFoundException('Hiện lại đánh giá trước khi trả lời.');
      const at = new Date();
      await tx.review.update({ where: { id: reviewId }, data: { shopReplyText: text, shopReplyAt: at, shopReplyById: actorId } });
      await tx.adminAuditLog.create({
        data: { actorId, action: REVIEW_SHOP_REPLY_AUDIT_ACTION, targetType: 'REVIEW', targetIds: [reviewId], payload: { op: review.hadReply ? 'EDIT' : 'CREATE', length: text.length } },
      });
      return { at, userId: review.userId, productId: review.productId };
    });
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
