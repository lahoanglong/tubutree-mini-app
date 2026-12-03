import { Injectable } from '@nestjs/common';
import {
  REVIEW_REMINDER_AFTER_DAYS,
  REVIEW_REMINDER_ENABLED_KEY,
  REVIEW_REMINDER_MAX_AGE_DAYS,
  REVIEW_REMINDER_MAX_ITEMS,
  type ReviewReminderCard,
  type ReviewReminderItem,
  type ReviewReminderResponse,
} from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { isPublicProduct } from '../catalog/public-product';
import { orderLineReviews, REVIEWABLE_ORDER } from './review-eligibility';

const DAY_MS = 864e5;
/** Đơn xét mỗi lần mở hộp thông báo: đủ để tìm đơn mới nhất còn món chưa đánh giá, không quét cả lịch sử. */
const ORDER_SCAN = 10;

/**
 * Thẻ nhắc đánh giá trong app (không gửi tin ra ngoài, không ghi gì). Cờ tắt → `card: null`. Chọn đơn giao gần nhất trong cửa sổ
 * [giao đủ 3 ngày, không quá 14 ngày] còn ít nhất một món viết được đánh giá: cùng luật `orderLineReviews` với chi tiết đơn (món đã đánh giá,
 * đã trả, quà tặng, đơn CTV/đại lý đều không tính) và chỉ món còn bán công khai có trang để mở form.
 */
@Injectable()
export class ReviewReminderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async forUser(userId: string, now: Date = new Date()): Promise<ReviewReminderResponse> {
    if ((await this.config.get<boolean>(REVIEW_REMINDER_ENABLED_KEY, false)) !== true) return { card: null };
    const due = new Date(now.getTime() - REVIEW_REMINDER_AFTER_DAYS * DAY_MS);
    const oldest = new Date(now.getTime() - REVIEW_REMINDER_MAX_AGE_DAYS * DAY_MS);
    const window = { gte: oldest, lte: due };
    const orders = await this.prisma.order.findMany({
      where: { userId, ...REVIEWABLE_ORDER, OR: [{ deliveredAt: window }, { deliveredAt: null, updatedAt: window }] },
      orderBy: [{ deliveredAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
      take: ORDER_SCAN,
      select: {
        id: true,
        code: true,
        userId: true,
        status: true,
        type: true,
        placedForCustomer: true,
        deliveredAt: true,
        updatedAt: true,
        items: { select: { id: true, variationId: true, productName: true, productSlug: true, variationName: true, isGift: true } },
      },
    });
    if (orders.length === 0) return { card: null };

    const variations = await this.prisma.variation.findMany({
      where: { id: { in: [...new Set(orders.flatMap((o) => o.items.map((it) => it.variationId)))] } },
      select: { id: true, product: { select: { id: true, slug: true, thumbnail: true, isActive: true, approvalStatus: true } } },
    });
    const productOf = new Map(variations.map((v) => [v.id, v.product]));

    for (const o of orders) {
      const lineReview = await orderLineReviews(this.prisma, o);
      const seen = new Set<string>();
      const items: ReviewReminderItem[] = [];
      for (const it of o.items) {
        const product = productOf.get(it.variationId);
        if (it.isGift || !product || !isPublicProduct(product) || !lineReview(it.id).reviewable) continue;
        if (seen.has(product.id)) continue;
        seen.add(product.id);
        items.push({ productId: product.id, slug: product.slug, name: it.productName, variationName: it.variationName, thumbnail: product.thumbnail ?? null });
      }
      if (items.length === 0) continue;
      const card: ReviewReminderCard = {
        orderId: o.id,
        orderCode: o.code,
        deliveredAt: (o.deliveredAt ?? o.updatedAt).toISOString(),
        items: items.slice(0, REVIEW_REMINDER_MAX_ITEMS),
        more: Math.max(0, items.length - REVIEW_REMINDER_MAX_ITEMS),
      };
      return { card };
    }
    return { card: null };
  }
}
