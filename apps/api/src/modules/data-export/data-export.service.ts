import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { recordUserAdminEvent } from '../../common/user-admin-events';
import { DATA_EXPORT_ENABLED_KEY } from './data-export-config';
import { publicPointsReason, publicPointsRefId } from '../loyalty/points-reason-public';

export { DATA_EXPORT_ENABLED_KEY };

/** Mỗi khách một lần trong khoảng này. Mốc lưu ở user_admin_events (kind DATA_EXPORT) nên còn nguyên sau khi deploy, không nằm trong RAM. */
export const DATA_EXPORT_WINDOW_MS = 24 * 3_600_000;
/** Trần số dòng mỗi danh sách; vượt thì `truncated[tên]` = true và chỉ trả phần mới nhất. */
export const DATA_EXPORT_LIST_CAP = { orders: 500, reviews: 500, pointsTransactions: 2000, walletTransactions: 2000, articleComments: 500 } as const;

export type DataExportList = keyof typeof DATA_EXPORT_LIST_CAP;

const lockKey = (userId: string) => `data-export:${userId}`;

function tooSoon(last: Date, now: Date): HttpException {
  const retryAfterSec = Math.max(1, Math.ceil((last.getTime() + DATA_EXPORT_WINDOW_MS - now.getTime()) / 1000));
  return new HttpException(
    { statusCode: 429, message: 'Bạn đã xuất dữ liệu trong 24 giờ qua. Thử lại sau nhé.', retryAfterSec },
    HttpStatus.TOO_MANY_REQUESTS,
    { cause: { retryAfterSec } },
  );
}

/**
 * Dữ liệu cá nhân của CHÍNH khách đang đăng nhập (`userId` lấy từ token, không nhận tham số nào để hỏi người khác).
 * Mọi truy vấn lọc theo `userId`; mỗi bảng chọn tường minh từng cột, nên mã băm khách/phiên, token Zalo và dữ liệu nội bộ của admin không bao giờ đi theo.
 * Ảnh đánh giá không đưa vào (có thể là base64 nặng). Kiểm hạn mức và ghi mốc nằm cùng một giao dịch, sau khoá advisory theo khách, để hai lời gọi song
 * song không cùng qua; dựng dữ liệu lỗi thì giao dịch lùi và mốc không được ghi (khách không mất lượt trong ngày).
 */
@Injectable()
export class DataExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async export(userId: string, now: Date = new Date()) {
    if ((await this.config.get<boolean>(DATA_EXPORT_ENABLED_KEY, false)) !== true) throw new NotFoundException();
    // Cheap refusal before a transaction opens, so a double tap or a burst does not hold pooled connections behind the advisory lock.
    // Not authoritative: the check under the lock below is what stops two requests that both passed this one.
    const recent = await this.prisma.userAdminEvent.findFirst({
      where: { userId, kind: 'DATA_EXPORT', createdAt: { gte: new Date(now.getTime() - DATA_EXPORT_WINDOW_MS) } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (recent) throw tooSoon(recent.createdAt, now);
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey(userId)}))`;
        const since = new Date(now.getTime() - DATA_EXPORT_WINDOW_MS);
        const last = await tx.userAdminEvent.findFirst({
          where: { userId, kind: 'DATA_EXPORT', createdAt: { gte: since } },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        });
        if (last) throw tooSoon(last.createdAt, now);

        const cap = DATA_EXPORT_LIST_CAP;
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: {
            id: true, fullName: true, phone: true, email: true, dob: true, avatarUrl: true, role: true, referralCode: true, createdAt: true,
            pointsBalance: true, pointsConvertedBalance: true, pointsMarketplaceBalance: true, walletBalance: true, coinsBalance: true,
            notifyPromo: true, notifyGarden: true, notifySocial: true, notifyOrderZalo: true,
          },
        });
        if (!user) throw new NotFoundException();
        const addresses = await tx.address.findMany({
          where: { userId },
          select: { id: true, recipient: true, phone: true, province: true, district: true, ward: true, street: true, isDefault: true },
        });
        const orders = await tx.order.findMany({
          where: { userId, ...INCLUDE_DELETED },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: cap.orders + 1,
          select: {
            code: true, status: true, type: true, subtotal: true, discount: true, couponDiscount: true, shippingFee: true, total: true,
            paymentMethod: true, paymentStatus: true, shippingAddress: true, note: true, createdAt: true,
            items: { select: { productName: true, variationName: true, unitPrice: true, quantity: true, total: true } },
          },
        });
        const reviews = await tx.review.findMany({
          where: { userId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: cap.reviews + 1,
          select: { id: true, productId: true, orderId: true, rating: true, comment: true, isVisible: true, createdAt: true },
        });
        const pointsTransactions = await tx.pointsTransaction.findMany({
          // Cùng bộ lọc với lịch sử điểm trong app (loyalty.service getPointsTransactions): ORDER_REVERSED delta 0 chỉ là dấu "đã xử lý", không phải biến động
          // điểm, và không được ăn vào trần số dòng.
          where: { userId, NOT: { delta: 0, reason: { startsWith: 'ORDER_REVERSED:' } } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: cap.pointsTransactions + 1,
          select: { delta: true, reason: true, refType: true, refId: true, lot: true, expiresAt: true, createdAt: true },
        });
        const walletTransactions = await tx.walletTransaction.findMany({
          where: { userId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: cap.walletTransactions + 1,
          select: { delta: true, balanceAfter: true, type: true, reason: true, createdAt: true },
        });
        // Bình luận bài Cẩm nang của chính khách (kể cả đang chờ duyệt/ẩn: là dữ liệu của họ). Không kèm lý do giữ, số người báo, người duyệt: nội bộ.
        const articleComments = await tx.articleComment.findMany({
          where: { userId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: cap.articleComments + 1,
          select: { id: true, parentId: true, body: true, status: true, likeCount: true, createdAt: true, article: { select: { slug: true, title: true } } },
        });

        await recordUserAdminEvent(tx, { userId, kind: 'DATA_EXPORT', reason: 'Khách tự xuất dữ liệu cá nhân' });

        const cut = <T>(rows: T[], name: DataExportList) => ({ rows: rows.slice(0, cap[name]), truncated: rows.length > cap[name] });
        const o = cut(orders, 'orders');
        const r = cut(reviews, 'reviews');
        const p = cut(
          pointsTransactions.map((t) => ({ ...t, reason: publicPointsReason(t.reason), refId: publicPointsRefId(t.refType, t.refId) })),
          'pointsTransactions',
        );
        const w = cut(walletTransactions, 'walletTransactions');
        const ac = cut(articleComments, 'articleComments');
        return {
          generatedAt: now.toISOString(),
          user,
          addresses,
          orders: o.rows,
          reviews: r.rows,
          pointsTransactions: p.rows,
          walletTransactions: w.rows,
          articleComments: ac.rows,
          truncated: { orders: o.truncated, reviews: r.truncated, pointsTransactions: p.truncated, walletTransactions: w.truncated, articleComments: ac.truncated },
        };
      },
      { timeout: 30_000, maxWait: 5_000 },
    );
  }
}
