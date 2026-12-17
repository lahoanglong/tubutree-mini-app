import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service';
import { MerchantFulfilmentService } from '../merchant/merchant-fulfilment.service';
import { NotificationsService } from '../notifications/notifications.service';
import { safeErrorText } from '../../common/prisma-log-safe';
import { recordUserAdminEvent } from '../../common/user-admin-events';
import { MERCHANT_PORTAL_ROLES } from '../merchant/merchant-config';
import { isPartnerStore, lockStoreOwner, losesPartnerStore } from '../merchant/partner-store';

/** Đơn tự giao của gian hàng chưa xong: sau khi đổi chủ, chủ mới xử lý tiếp (đơn gắn với gian hàng, không gắn với người). */
export const OPEN_ORDER_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING'] as const;

export interface OwnerRef {
  id: string;
  fullName: string | null;
  phone: string | null;
  role: string;
}

/** Mọi khoản còn dính tiền hoặc đơn của một gian hàng đối tác: còn BẤT KỲ khoản nào thì không đổi chủ được. */
export interface OwnerBlockers {
  /** Đơn chưa giao xong (kể cả đang giao dở: tiền của nó lên phiếu SAU khi đổi chủ nên sẽ về tài khoản của người mới). */
  openOrders: number;
  /** Đơn có yêu cầu đổi trả đang chờ duyệt. */
  returning: number;
  /** Đơn đã giao chưa lên phiếu nào (kể cả đang trong thời gian chờ đối soát). */
  unsettledSales: number;
  /** Khoản đảo tiền (đơn bị trả hoặc hoàn, lần trả một phần đã duyệt) chưa lên phiếu. */
  unsettledReversals: number;
  /** Hàng "Tubu giao hộ" chưa đối soát xong (nằm trên đơn kho Tubu nên không đếm theo đơn của gian hàng): 0 hoặc 1. */
  consignmentPending: number;
  /** Phiếu đối soát chưa chuyển tiền (kể cả phiếu âm gian hàng còn nợ Tubu). */
  pendingPayouts: number;
  /** Đơn không huỷ của gian hàng: chủ chưa có thì chỉ gán thẳng được khi bằng 0. */
  liveOrders: number;
  /** Số phiếu đối soát đã từng lập (mọi trạng thái). */
  payouts: number;
}

export interface OwnerImpact {
  storefrontId: string;
  title: string;
  currentOwner: OwnerRef | null;
  blockers: OwnerBlockers;
  /** Lý do không đổi được (null = đổi được). Cùng câu mà máy chủ trả khi bị từ chối. */
  blockedReason: string | null;
  /** Tài khoản ngân hàng đang gắn với gian hàng (số đã che): các khoản đối soát sau này chuyển vào đây, đổi chủ không đổi tài khoản. */
  bank: { bankName: string | null; accountNoMasked: string | null; accountName: string | null } | null;
}

export interface ChangeOwnerInput {
  userId: string;
  /** Chủ mà admin đang thấy (null = chưa có chủ). Lệch với chủ hiện tại thì từ chối: hai admin không đè nhau. */
  expectedOwnerUserId: string | null;
}

const maskAccount = (no: string | null): string | null => (no && no.length > 4 ? `${'•'.repeat(no.length - 4)}${no.slice(-4)}` : no);

type Count = bigint | number;
const num = (v: Count | null | undefined) => Number(v ?? 0);

/**
 * Đếm mọi khoản còn dính tiền/đơn của gian hàng. Gọi TRONG transaction sau khi khoá dòng gian hàng: đơn đang đặt giữ khoá KEY SHARE
 * trên dòng này (assertPartnerStoresInTx) nên lệnh đổi chủ chờ đơn đó ghi xong rồi mới đếm, không bỏ sót đơn mới.
 */
export async function countOwnerBlockers(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  storefrontId: string,
  /** Đếm hàng giao hộ (MerchantFulfilmentService.hasConsignmentPending); thiếu thì không đếm phần này. */
  consignment?: (storefrontId: string) => Promise<boolean>,
): Promise<OwnerBlockers> {
  const [o] = await db.$queryRaw<Record<string, Count>[]>`
    SELECT
      count(*) FILTER (WHERE o."status"::text IN ('PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING')) AS "openOrders",
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "return_requests" r WHERE r."orderId" = o."id" AND r."status"::text = 'REQUESTED')) AS "returning",
      count(*) FILTER (WHERE o."status"::text = 'DELIVERED'
        AND (o."paymentStatus"::text = 'PAID' OR o."paymentMethod"::text = 'COD')
        AND NOT EXISTS (SELECT 1 FROM "merchant_payout_lines" l WHERE l."orderId" = o."id" AND l."kind"::text = 'SALE' AND l."orderItemId" IS NULL)) AS "unsettledSales",
      count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "merchant_payout_lines" l WHERE l."orderId" = o."id" AND l."kind"::text = 'REVERSAL' AND l."refKey" = '')
        AND o."status"::text = 'RETURNED'
        AND (EXISTS (SELECT 1 FROM "merchant_payout_lines" l WHERE l."orderId" = o."id" AND l."kind"::text = 'SALE' AND l."orderItemId" IS NULL)
          OR (o."paymentMethod"::text = 'COD' AND o."paymentStatus"::text = 'REFUNDED' AND o."total" > 0))) AS "wholeReversals",
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "return_requests" r WHERE r."orderId" = o."id" AND r."status"::text = 'APPROVED' AND r."fullReturn" = false
          AND NOT (r."shippingRefund" <= 0 AND COALESCE((SELECT SUM(oi."total") FROM "return_request_items" ri JOIN "order_items" oi ON oi."id" = ri."orderItemId" WHERE ri."returnRequestId" = r."id"), 0) = 0)
          AND EXISTS (SELECT 1 FROM "merchant_payout_lines" l WHERE l."orderId" = o."id" AND l."kind"::text = 'SALE' AND l."orderItemId" IS NULL)
          AND NOT EXISTS (SELECT 1 FROM "merchant_payout_lines" l WHERE l."orderId" = o."id" AND l."kind"::text = 'REVERSAL' AND l."refKey" LIKE 'RETURN:' || r."id" || '%'))) AS "partialReversals",
      count(*) FILTER (WHERE o."status"::text <> 'CANCELLED') AS "liveOrders"
    FROM "orders" o WHERE o."fulfillerStorefrontId" = ${storefrontId}`;
  const [p] = await db.$queryRaw<Record<string, Count>[]>`
    SELECT count(*) FILTER (WHERE "status"::text = 'PENDING') AS "pending", count(*) AS "all" FROM "merchant_payouts" WHERE "storefrontId" = ${storefrontId}`;
  return {
    openOrders: num(o?.openOrders),
    returning: num(o?.returning),
    unsettledSales: num(o?.unsettledSales),
    unsettledReversals: num(o?.wholeReversals) + num(o?.partialReversals),
    consignmentPending: consignment && (await consignment(storefrontId)) ? 1 : 0,
    pendingPayouts: num(p?.pending),
    liveOrders: num(o?.liveOrders),
    payouts: num(p?.all),
  };
}

/** Câu nêu các khoản còn vướng; null khi đổi được. Gian hàng chưa có chủ cũng phải sạch cùng các khoản đó (đơn, khoản chưa lên phiếu, phiếu) mới gán được. */
export function ownerBlockedReason(b: OwnerBlockers, _hasOwner = true): string | null {
  const parts = [
    b.openOrders > 0 ? `${b.openOrders} đơn chưa giao xong` : '',
    b.returning > 0 ? `${b.returning} đơn đang chờ duyệt trả hàng` : '',
    b.unsettledSales > 0 ? `${b.unsettledSales} đơn đã giao chưa lên phiếu đối soát` : '',
    b.unsettledReversals > 0 ? `${b.unsettledReversals} khoản trả/hoàn chưa trừ vào phiếu` : '',
    b.consignmentPending > 0 ? 'hàng Tubu giao hộ chưa đối soát xong' : '',
    b.pendingPayouts > 0 ? `${b.pendingPayouts} phiếu đối soát chưa tất toán (kể cả phiếu âm còn nợ Tubu)` : '',
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return `Chưa giao được cho người khác: gian hàng còn ${parts.join('; ')}. Giao hết đơn, lập phiếu và chuyển tiền cho xong rồi giao lại, vì tiền của các khoản này sẽ về tài khoản ngân hàng của gian hàng mà người mới sửa được.`;
}

/**
 * Admin đổi chủ gian hàng đối tác. Đối soát gắn với GIAN HÀNG chứ không với người: phiếu lập sau đó vẫn dùng tài khoản ngân hàng của gian hàng,
 * phiếu đã lập giữ ảnh chụp tài khoản của nó; đổi chủ không đụng tới cột ngân hàng, phiếu hay dòng đối soát nào. Chủ mới thấy các đơn và khoản đang mở.
 * Thứ tự khoá như các đường ghi gian hàng khác: khoá chủ (theo id tăng dần) → khoá phiếu của gian hàng → dòng gian hàng → dòng users.
 */
@Injectable()
export class StorefrontOwnerService {
  private readonly logger = new Logger(StorefrontOwnerService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(NotificationsService) private readonly notifications?: NotificationsService,
    // Lấy lười qua ModuleRef (strict:false): StorefrontModule không import MerchantModule để tránh vòng module.
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private consignmentCounter(db: Prisma.TransactionClient | PrismaService): ((storefrontId: string) => Promise<boolean>) | undefined {
    const svc = this.moduleRef?.get(MerchantFulfilmentService, { strict: false });
    return svc ? (id) => svc.hasConsignmentPending(db as Prisma.TransactionClient, id) : undefined;
  }

  async impact(storefrontId: string): Promise<OwnerImpact> {
    const store = await this.prisma.storefront.findUnique({
      where: { id: storefrontId },
      select: {
        id: true, title: true, bankName: true, bankAccountNo: true, bankAccountName: true,
        owner: { select: { id: true, fullName: true, phone: true, role: true } },
      },
    });
    if (!store) throw new NotFoundException('Không tìm thấy gian hàng.');
    const blockers = await countOwnerBlockers(this.prisma, storefrontId, this.consignmentCounter(this.prisma));
    const hasBank = store.bankName || store.bankAccountNo || store.bankAccountName;
    return {
      storefrontId: store.id,
      title: store.title,
      currentOwner: store.owner,
      blockers,
      blockedReason: ownerBlockedReason(blockers, store.owner !== null),
      bank: hasBank ? { bankName: store.bankName, accountNoMasked: maskAccount(store.bankAccountNo), accountName: store.bankAccountName } : null,
    };
  }

  async changeOwner(adminId: string, storefrontId: string, input: ChangeOwnerInput) {
    const peek = await this.prisma.storefront.findUnique({ where: { id: storefrontId }, select: { ownerUserId: true } });
    if (!peek) throw new NotFoundException('Không tìm thấy gian hàng.');
    // Khoá chủ cũ và chủ mới theo id tăng dần (hai lệnh đổi ngược chiều không khoá chéo). Chủ cũ đọc trước khoá chỉ để biết khoá ai; sau khoá đọc lại và so.
    const lockIds = [...new Set([peek.ownerUserId, input.userId].filter((v): v is string => !!v))].sort();
    let result: { store: { title: string }; previousOwnerId: string | null; newOwner: OwnerRef };
    try {
      result = await this.prisma.$transaction(
        async (tx) => {
          for (const id of lockIds) await lockStoreOwner(tx, id);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`merchant-payout:${storefrontId}`}))`;
          const [store] = await tx.$queryRaw<{ id: string; title: string; type: string; isPartner: boolean; ownerUserId: string | null }[]>`
            SELECT "id", "title", "type"::text AS "type", "isPartner", "ownerUserId" FROM "storefronts" WHERE "id" = ${storefrontId} FOR UPDATE`;
          if (!store) throw new NotFoundException('Không tìm thấy gian hàng.');
          if (!isPartnerStore(store)) {
            throw new BadRequestException('Chỉ đổi chủ được gian hàng đối tác. Gian hàng CTV và nhãn hàng gắn với người giới thiệu, không đổi chủ ở đây.');
          }
          if (store.ownerUserId !== input.expectedOwnerUserId) {
            throw new ConflictException('Chủ gian hàng vừa được người khác đổi. Tải lại màn hình rồi làm lại.');
          }
          if (store.ownerUserId === input.userId) throw new BadRequestException('Người này đã là chủ gian hàng.');
          // Sau khoá dòng gian hàng: đơn đang đặt đã ghi xong hoặc đang chờ khoá này, nên số đếm là số thật tại lúc đổi.
          const blockedReason = ownerBlockedReason(await countOwnerBlockers(tx, storefrontId, this.consignmentCounter(tx)));
          if (blockedReason) throw new ConflictException(blockedReason);
          const [user] = await tx.$queryRaw<{ id: string; fullName: string | null; phone: string | null; role: string; isBlocked: boolean }[]>`
            SELECT "id", "fullName", "phone", "role"::text AS "role", "isBlocked" FROM "users" WHERE "id" = ${input.userId} FOR NO KEY UPDATE`;
          if (!user) throw new NotFoundException('Không tìm thấy tài khoản được chọn.');
          if (user.isBlocked) throw new BadRequestException('Tài khoản này đang bị khoá, không giao được gian hàng.');
          if (!(MERCHANT_PORTAL_ROLES as readonly string[]).includes(user.role)) {
            throw new BadRequestException('Chỉ giao được cho tài khoản Đại lý hoặc Quản trị: các vai khác không vào được Cổng người bán.');
          }
          // Cộng tác viên vào được Cổng nhưng lần lưu vai trò kế tiếp sẽ chuyển gian hàng đối tác về CTV (clearPartnerOnRoleLoss): không giao cho vai đó.
          if (losesPartnerStore('DEALER', user.role)) {
            throw new BadRequestException('Không giao gian hàng đối tác cho tài khoản Cộng tác viên: gian hàng sẽ mất tư cách đối tác khi vai trò được lưu lại. Dùng tài khoản Đại lý hoặc Quản trị.');
          }
          const other = await tx.storefront.findFirst({ where: { ownerUserId: user.id, id: { not: storefrontId } }, select: { title: true } });
          if (other) throw new ConflictException(`Người này đang là chủ gian hàng "${other.title}". Mỗi người chỉ làm chủ một gian hàng.`);
          // ĐỔI chủ (đã tất toán sạch): xoá tài khoản ngân hàng của gian hàng để doanh thu của người mới không chuyển vào tài khoản của người cũ; người mới
          // nhập tài khoản của mình ở Cổng người bán, lập phiếu bị chặn tới lúc đó. Lần GÁN ĐẦU (chưa có chủ) giữ nguyên tài khoản admin đã đặt sẵn.
          const clearBank = store.ownerUserId !== null ? { bankName: null, bankBin: null, bankAccountNo: null, bankAccountName: null } : {};
          await tx.storefront.update({ where: { id: storefrontId }, data: { ownerUserId: user.id, ...clearBank } });
          const reason = storefrontId;
          await recordUserAdminEvent(tx, { userId: user.id, kind: 'STOREFRONT_OWNER', from: store.ownerUserId, to: user.id, reason, actorId: adminId });
          if (store.ownerUserId) {
            await recordUserAdminEvent(tx, { userId: store.ownerUserId, kind: 'STOREFRONT_OWNER', from: store.ownerUserId, to: user.id, reason, actorId: adminId });
          }
          return { store: { title: store.title }, previousOwnerId: store.ownerUserId, newOwner: { id: user.id, fullName: user.fullName, phone: user.phone, role: user.role } };
        },
        { maxWait: 15_000, timeout: 30_000 },
      );
    } catch (e) {
      // Khoá duy nhất ownerUserId là chốt cuối nếu hai lệnh vẫn lọt qua kiểm trên.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Người này vừa được giao một gian hàng khác. Mỗi người chỉ làm chủ một gian hàng.');
      }
      throw e;
    }
    this.logger.warn(`Admin ${adminId} đổi chủ gian hàng ${storefrontId}: ${result.previousOwnerId ?? 'không có'} → ${result.newOwner.id} (đã kiểm không còn đơn/phiếu dở).`);
    const store = result.store.title;
    // Lỗi thông báo không được làm hỏng việc admin đã làm.
    const warn = (e: unknown) => this.logger.warn(`Báo đổi chủ gian hàng lỗi: ${safeErrorText(e)}`);
    await this.notifications?.notify(result.newOwner.id, 'STOREFRONT_OWNER_ASSIGNED', { store }).catch(warn);
    if (result.previousOwnerId) await this.notifications?.notify(result.previousOwnerId, 'STOREFRONT_OWNER_REMOVED', { store }).catch(warn);
    return { storefrontId, owner: result.newOwner, previousOwnerUserId: result.previousOwnerId };
  }
}
