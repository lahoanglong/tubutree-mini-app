import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { safeErrorText } from '../../common/prisma-log-safe';
import { recordUserAdminEvent } from '../../common/user-admin-events';
import { MERCHANT_PORTAL_ROLES } from '../merchant/merchant-config';
import { isPartnerStore, lockStoreOwner } from '../merchant/partner-store';

/** Đơn tự giao của gian hàng chưa xong: sau khi đổi chủ, chủ mới xử lý tiếp (đơn gắn với gian hàng, không gắn với người). */
export const OPEN_ORDER_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING'] as const;

export interface OwnerRef {
  id: string;
  fullName: string | null;
  phone: string | null;
  role: string;
}

export interface OwnerImpact {
  storefrontId: string;
  title: string;
  currentOwner: OwnerRef | null;
  /** Đơn chưa giao xong của gian hàng: chủ mới nhận xử lý tiếp. */
  openOrders: number;
  /** Phiếu đối soát chưa chuyển tiền: tiền vẫn chuyển vào tài khoản đã chụp trên phiếu. */
  pendingPayouts: number;
  /** Tài khoản ngân hàng đang gắn với gian hàng (số đã che): các khoản đối soát sau này chuyển vào đây, đổi chủ không đổi tài khoản. */
  bank: { bankName: string | null; accountNoMasked: string | null; accountName: string | null } | null;
}

export interface ChangeOwnerInput {
  userId: string;
  /** Chủ mà admin đang thấy (null = chưa có chủ). Lệch với chủ hiện tại thì từ chối: hai admin không đè nhau. */
  expectedOwnerUserId: string | null;
  /** Số đơn chưa giao xong mà hộp xác nhận đã nêu. Lệch thì từ chối để admin xem lại. */
  expectedOpenOrders: number;
}

const maskAccount = (no: string | null): string | null => (no && no.length > 4 ? `${'•'.repeat(no.length - 4)}${no.slice(-4)}` : no);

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
  ) {}

  async impact(storefrontId: string): Promise<OwnerImpact> {
    const store = await this.prisma.storefront.findUnique({
      where: { id: storefrontId },
      select: {
        id: true, title: true, bankName: true, bankAccountNo: true, bankAccountName: true,
        owner: { select: { id: true, fullName: true, phone: true, role: true } },
      },
    });
    if (!store) throw new NotFoundException('Không tìm thấy gian hàng.');
    const [openOrders, pendingPayouts] = await Promise.all([
      this.prisma.order.count({ where: { fulfillerStorefrontId: storefrontId, status: { in: [...OPEN_ORDER_STATUSES] } } }),
      this.prisma.merchantPayout.count({ where: { storefrontId, status: 'PENDING' } }),
    ]);
    const hasBank = store.bankName || store.bankAccountNo || store.bankAccountName;
    return {
      storefrontId: store.id,
      title: store.title,
      currentOwner: store.owner,
      openOrders,
      pendingPayouts,
      bank: hasBank ? { bankName: store.bankName, accountNoMasked: maskAccount(store.bankAccountNo), accountName: store.bankAccountName } : null,
    };
  }

  async changeOwner(adminId: string, storefrontId: string, input: ChangeOwnerInput) {
    const peek = await this.prisma.storefront.findUnique({ where: { id: storefrontId }, select: { ownerUserId: true } });
    if (!peek) throw new NotFoundException('Không tìm thấy gian hàng.');
    // Khoá chủ cũ và chủ mới theo id tăng dần (hai lệnh đổi ngược chiều không khoá chéo). Chủ cũ đọc trước khoá chỉ để biết khoá ai; sau khoá đọc lại và so.
    const lockIds = [...new Set([peek.ownerUserId, input.userId].filter((v): v is string => !!v))].sort();
    let result: { store: { title: string }; previousOwnerId: string | null; openOrders: number; newOwner: OwnerRef };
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
          const [user] = await tx.$queryRaw<{ id: string; fullName: string | null; phone: string | null; role: string; isBlocked: boolean }[]>`
            SELECT "id", "fullName", "phone", "role"::text AS "role", "isBlocked" FROM "users" WHERE "id" = ${input.userId} FOR NO KEY UPDATE`;
          if (!user) throw new NotFoundException('Không tìm thấy tài khoản được chọn.');
          if (user.isBlocked) throw new BadRequestException('Tài khoản này đang bị khoá, không giao được gian hàng.');
          if (!(MERCHANT_PORTAL_ROLES as readonly string[]).includes(user.role)) {
            throw new BadRequestException('Chỉ giao được cho tài khoản Đại lý, Cộng tác viên hoặc Quản trị: các vai khác không vào được Cổng người bán.');
          }
          const other = await tx.storefront.findFirst({ where: { ownerUserId: user.id, id: { not: storefrontId } }, select: { title: true } });
          if (other) throw new ConflictException(`Người này đang là chủ gian hàng "${other.title}". Mỗi người chỉ làm chủ một gian hàng.`);
          const openOrders = await tx.order.count({ where: { fulfillerStorefrontId: storefrontId, status: { in: [...OPEN_ORDER_STATUSES] } } });
          if (openOrders !== input.expectedOpenOrders) {
            throw new ConflictException(`Số đơn chưa giao xong vừa thay đổi (${input.expectedOpenOrders} → ${openOrders}). Tải lại màn hình rồi xác nhận lại.`);
          }
          await tx.storefront.update({ where: { id: storefrontId }, data: { ownerUserId: user.id } });
          const reason = storefrontId;
          await recordUserAdminEvent(tx, { userId: user.id, kind: 'STOREFRONT_OWNER', from: store.ownerUserId, to: user.id, reason, actorId: adminId });
          if (store.ownerUserId) {
            await recordUserAdminEvent(tx, { userId: store.ownerUserId, kind: 'STOREFRONT_OWNER', from: store.ownerUserId, to: user.id, reason, actorId: adminId });
          }
          return { store: { title: store.title }, previousOwnerId: store.ownerUserId, openOrders, newOwner: { id: user.id, fullName: user.fullName, phone: user.phone, role: user.role } };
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
    this.logger.warn(`Admin ${adminId} đổi chủ gian hàng ${storefrontId}: ${result.previousOwnerId ?? 'không có'} → ${result.newOwner.id} (${result.openOrders} đơn chưa giao xong theo gian hàng).`);
    const store = result.store.title;
    // Lỗi thông báo không được làm hỏng việc admin đã làm.
    const warn = (e: unknown) => this.logger.warn(`Báo đổi chủ gian hàng lỗi: ${safeErrorText(e)}`);
    await this.notifications?.notify(result.newOwner.id, 'STOREFRONT_OWNER_ASSIGNED', { store }).catch(warn);
    if (result.previousOwnerId) await this.notifications?.notify(result.previousOwnerId, 'STOREFRONT_OWNER_REMOVED', { store }).catch(warn);
    return { storefrontId, owner: result.newOwner, previousOwnerUserId: result.previousOwnerId, openOrders: result.openOrders };
  }
}
