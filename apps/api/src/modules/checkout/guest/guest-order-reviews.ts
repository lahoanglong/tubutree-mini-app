import type { Order } from '@prisma/client';
import type { GuestOrderReviewItemDTO } from '@tubutree/shared-types';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { orderLineReviews, REVIEWABLE_ORDER } from '../../reviews/review-eligibility';
import { isLiveGuestOwner } from './guest-track-link';

/** Khách không đăng nhập đánh giá món của đơn đã giao ở trang theo dõi `/don/<mã>`. Mặc định TẮT. */
export const GUEST_ORDER_REVIEWS_ENABLED_KEY = 'reviews.guest_order_enabled';

export const guestOrderReviewsEnabled = async (config: SystemConfigService): Promise<boolean> =>
  (await config.get<boolean>(GUEST_ORDER_REVIEWS_ENABLED_KEY, false)) === true;

type ReviewedOrder = Pick<Order, 'id' | 'userId' | 'status' | 'type' | 'placedForCustomer'>;

/**
 * Món đánh giá được của đơn khách vãng lai, mỗi sản phẩm một dòng (hai phân loại cùng sản phẩm chung một đánh giá), cùng luật từng dòng với chi
 * tiết đơn của khách đăng nhập (`orderLineReviews`). `undefined` khi trang không được mời: cờ tắt, đơn chưa giao hay đã trả, đơn đã về tài khoản,
 * dòng khách bị khoá. Đơn chưa giao không tốn truy vấn nào.
 */
export async function guestOrderReviews(
  prisma: PrismaService,
  config: SystemConfigService,
  order: ReviewedOrder,
): Promise<GuestOrderReviewItemDTO[] | undefined> {
  if (order.status !== REVIEWABLE_ORDER.status || order.type !== REVIEWABLE_ORDER.type || order.placedForCustomer) return undefined;
  if (!(await guestOrderReviewsEnabled(config))) return undefined;
  const [owner, items] = await Promise.all([
    prisma.user.findUnique({ where: { id: order.userId }, select: { phone: true, zaloId: true, mergedIntoId: true, isBlocked: true } }),
    prisma.orderItem.findMany({
      where: { orderId: order.id, isGift: false },
      orderBy: { id: 'asc' },
      select: { id: true, variationId: true, productName: true },
    }),
  ]);
  if (!isLiveGuestOwner(owner) || owner?.isBlocked) return undefined;

  const [reviewOf, variations, awaiting] = await Promise.all([
    orderLineReviews(prisma, { ...order, items }),
    prisma.variation.findMany({
      where: { id: { in: [...new Set(items.map((it) => it.variationId))] } },
      select: { id: true, product: { select: { slug: true, isActive: true, approvalStatus: true } } },
    }),
    prisma.review.findMany({ where: { orderId: order.id, userId: order.userId, awaitingApproval: true }, select: { id: true } }),
  ]);
  const productOf = new Map(variations.map((v) => [v.id, v.product]));
  const pending = new Set(awaiting.map((r) => r.id));
  const out = new Map<string, GuestOrderReviewItemDTO>();
  for (const it of items) {
    const product = productOf.get(it.variationId);
    if (!product || out.has(product.slug)) continue;
    const { reviewId, reviewable } = reviewOf(it.id);
    if (reviewId) out.set(product.slug, { slug: product.slug, productName: it.productName, state: pending.has(reviewId) ? 'PENDING' : 'DONE' });
    else if (reviewable && product.isActive && product.approvalStatus === 'APPROVED') {
      out.set(product.slug, { slug: product.slug, productName: it.productName, state: 'OPEN' });
    }
  }
  return [...out.values()];
}
