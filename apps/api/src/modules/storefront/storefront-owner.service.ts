import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service';
import { MerchantFulfilmentService, type OwnerChangeBlockers } from '../merchant/merchant-fulfilment.service';
import { NotificationsService } from '../notifications/notifications.service';
import { safeErrorText } from '../../common/prisma-log-safe';
import { recordUserAdminEvent } from '../../common/user-admin-events';
import { MERCHANT_PORTAL_ROLES } from '../merchant/merchant-config';
import { lockStoreOwner, losesPartnerStore } from '../merchant/partner-store';

/** Đơn tự giao của gian hàng chưa xong: sau khi đổi chủ, chủ mới xử lý tiếp (đơn gắn với gian hàng, không gắn với người). */
export const OPEN_ORDER_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING'] as const;

export interface OwnerRef {
  id: string;
  fullName: string | null;
  phone: string | null;
  role: string;
}

export type OwnerBlockers = OwnerChangeBlockers;

export interface OwnerImpact {
  storefrontId: string;
  title: string;
  currentOwner: OwnerRef | null;
  blockers: OwnerBlockers;
  /** Lý do không đổi được (null = đổi được). Cùng câu mà máy chủ trả khi bị từ chối. */
  blockedReason: string | null;
  /** Gian hàng khác của người được chọn (nếu có): trống do hệ thống tự tạo thì được gỡ chủ khi giao, còn dữ liệu thì chặn. Chỉ có khi gọi kèm userId. */
  userStore: { title: string; releasable: boolean } | null;
  /** Tài khoản ngân hàng đang gắn với gian hàng (số đã che): các khoản đối soát sau này chuyển vào đây, đổi chủ không đổi tài khoản. */
  bank: { bankName: string | null; accountNoMasked: string | null; accountName: string | null } | null;
}

export interface ChangeOwnerInput {
  userId: string;
  /** Chủ mà admin đang thấy (null = chưa có chủ). Lệch với chủ hiện tại thì từ chối: hai admin không đè nhau. */
  expectedOwnerUserId: string | null;
}

const maskAccount = (no: string | null): string | null => (no && no.length > 4 ? `${'•'.repeat(no.length - 4)}${no.slice(-4)}` : no);

/** Câu nêu các khoản còn vướng; null khi đổi được. Cùng luật cho lần gán đầu và đổi chủ: còn khoản nào cũng không giao được. */
export function ownerBlockedReason(b: OwnerChangeBlockers): string | null {
  const parts = [
    b.openOrders > 0 ? `${b.openOrders} đơn tự giao chưa giao xong (chờ đơn giao xong hoặc huỷ đơn)` : '',
    b.consignmentOrders > 0
      ? `${b.consignmentOrders} đơn có hàng Tubu giao hộ chưa bán xong hoặc chưa thu tiền (chờ đơn giao xong và Tubu thu tiền, hoặc huỷ đơn)`
      : '',
    b.activeLinks > 0
      ? `${b.activeLinks} liên kết hàng Tubu giao hộ còn hiệu lực (gỡ liên kết hàng của gian hàng trước, vì hàng của chủ cũ còn bán thì tiền bán sau sẽ về chủ mới)`
      : '',
    b.pendingReturns > 0 ? `${b.pendingReturns} yêu cầu trả hàng chờ duyệt (duyệt hoặc từ chối yêu cầu)` : '',
    b.unreceivedReturns > 0 ? `${b.unreceivedReturns} yêu cầu trả đã duyệt chưa xác nhận nhận hàng về (xác nhận nhận hàng)` : '',
    b.settlementLines > 0 ? `${b.settlementLines} khoản chờ đối soát chưa lên phiếu (lập phiếu đối soát khi đủ hạn)` : '',
    b.pendingPayouts > 0 ? `${b.pendingPayouts} phiếu đối soát chưa tất toán, kể cả phiếu âm còn nợ Tubu (chuyển tiền rồi đánh dấu đã chuyển, hoặc huỷ phiếu)` : '',
    b.wastePoint ? 'chủ hiện tại đang đứng tên điểm nhận Đổi rác đang hoạt động (tạm dừng điểm hoặc đổi chủ điểm trước)' : '',
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return `Chưa giao được cho người khác: gian hàng còn ${parts.join('; ')}. Xử lý hết các việc trên rồi giao lại, vì tiền của các khoản này sẽ về tài khoản ngân hàng của gian hàng mà người mới sửa được.`;
}

/** Gian hàng TRỐNG do hệ thống tự tạo khi người này mở /merchant (slug = mã giới thiệu của chính họ): không sản phẩm, đơn, phiếu, liên kết, tài khoản ngân hàng, chưa công khai. */
async function isEmptySelfStore(
  tx: Prisma.TransactionClient,
  store: { id: string; slug: string; isPublished: boolean; bankName: string | null; bankAccountNo: string | null; bankAccountName: string | null },
  referralCode: string | null,
): Promise<boolean> {
  if (!referralCode || store.slug !== referralCode.toLowerCase()) return false;
  if (store.isPublished || store.bankName || store.bankAccountNo?.trim() || store.bankAccountName) return false;
  const [products, items, orders, payouts, links] = await Promise.all([
    tx.product.count({ where: { storefrontId: store.id } }),
    tx.storefrontItem.count({ where: { collection: { storefrontId: store.id } } }),
    tx.order.count({ where: { OR: [{ fulfillerStorefrontId: store.id }, { storefrontId: store.id }] } }),
    tx.merchantPayout.count({ where: { storefrontId: store.id } }),
    tx.merchantPancakeLink.count({ where: { storefrontId: store.id } }),
  ]);
  return products + items + orders + payouts + links === 0;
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

  private merchant(): MerchantFulfilmentService {
    const svc = this.moduleRef?.get(MerchantFulfilmentService, { strict: false });
    // Không có dịch vụ đối soát thì không biết còn khoản dở hay không: từ chối thay vì cho đi.
    if (!svc) throw new ServiceUnavailableException('Chưa kiểm được đơn và phiếu đối soát của gian hàng, bạn thử lại sau.');
    return svc;
  }

  async impact(storefrontId: string, userId?: string): Promise<OwnerImpact> {
    const store = await this.prisma.storefront.findUnique({
      where: { id: storefrontId },
      select: {
        id: true, title: true, bankName: true, bankAccountNo: true, bankAccountName: true,
        owner: { select: { id: true, fullName: true, phone: true, role: true } },
      },
    });
    if (!store) throw new NotFoundException('Không tìm thấy gian hàng.');
    const blockers = await this.merchant().ownerChangeBlockers(this.prisma as unknown as Prisma.TransactionClient, storefrontId, store.owner?.id ?? null);
    const hasBank = store.bankName || store.bankAccountNo || store.bankAccountName;
    let userStore: OwnerImpact['userStore'] = null;
    if (userId) {
      const [u, other] = await Promise.all([
        this.prisma.user.findUnique({ where: { id: userId }, select: { referralCode: true } }),
        this.prisma.storefront.findFirst({
          where: { ownerUserId: userId, id: { not: storefrontId } },
          select: { id: true, title: true, slug: true, isPublished: true, bankName: true, bankAccountNo: true, bankAccountName: true },
        }),
      ]);
      if (other) userStore = { title: other.title, releasable: await isEmptySelfStore(this.prisma as unknown as Prisma.TransactionClient, other, u?.referralCode ?? null) };
    }
    return {
      storefrontId: store.id,
      title: store.title,
      currentOwner: store.owner,
      blockers,
      blockedReason: ownerBlockedReason(blockers),
      userStore,
      bank: hasBank ? { bankName: store.bankName, accountNoMasked: maskAccount(store.bankAccountNo), accountName: store.bankAccountName } : null,
    };
  }

  async changeOwner(adminId: string, storefrontId: string, input: ChangeOwnerInput) {
    const peek = await this.prisma.storefront.findUnique({ where: { id: storefrontId }, select: { ownerUserId: true } });
    if (!peek) throw new NotFoundException('Không tìm thấy gian hàng.');
    // Khoá chủ cũ và chủ mới theo id tăng dần (hai lệnh đổi ngược chiều không khoá chéo). Chủ cũ đọc trước khoá chỉ để biết khoá ai; sau khoá đọc lại và so.
    const lockIds = [...new Set([peek.ownerUserId, input.userId].filter((v): v is string => !!v))].sort();
    // Cấu hình đối soát đọc TRƯỚC khi mở transaction (đọc qua pool chung trong lúc giữ kết nối có thể cạn pool).
    const cfg = await this.merchant().settlementConfig();
    let result: { store: { title: string }; previousOwnerId: string | null; newOwner: OwnerRef; releasedStore: { id: string; title: string } | null };
    try {
      result = await this.prisma.$transaction(
        async (tx) => {
          for (const id of lockIds) await lockStoreOwner(tx, id);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`merchant-payout:${storefrontId}`}))`;
          const [store] = await tx.$queryRaw<{ id: string; title: string; slug: string; type: string; isPartner: boolean; ownerUserId: string | null }[]>`
            SELECT "id", "title", "slug", "type"::text AS "type", "isPartner", "ownerUserId" FROM "storefronts" WHERE "id" = ${storefrontId} FOR UPDATE`;
          if (!store) throw new NotFoundException('Không tìm thấy gian hàng.');
          if (store.type !== 'MERCHANT') {
            throw new BadRequestException('Chỉ đổi chủ được gian hàng đối tác (loại MERCHANT). Gian hàng CTV, kể cả CTV đang bật cờ đối tác, và nhãn hàng gắn với người giới thiệu, không đổi chủ ở đây.');
          }
          if (store.ownerUserId !== input.expectedOwnerUserId) {
            throw new ConflictException('Chủ gian hàng vừa được người khác đổi. Tải lại màn hình rồi làm lại.');
          }
          if (store.ownerUserId === input.userId) throw new BadRequestException('Người này đã là chủ gian hàng.');
          // Gian hàng không chủ có slug = mã giới thiệu của một người là gian hàng trống tự tạo ĐÃ GỠ CHỦ, giữ lại cho đúng người đó nhận lại khi mở Cổng người bán:
          // không giao cho ai khác (link /s/<mã> thành của người lạ, người cũ không mở lại được Cổng vì trùng slug).
          if (store.ownerUserId === null) {
            const reservedFor = await tx.user.findFirst({ where: { referralCode: { equals: store.slug, mode: 'insensitive' } }, select: { id: true } });
            if (reservedFor && reservedFor.id !== input.userId) {
              throw new ConflictException('Gian hàng này là gian hàng trống đã được gỡ chủ và đang giữ lại cho chính người tạo ra nó (đường dẫn là mã giới thiệu của họ), không giao cho người khác. Chọn gian hàng khác.');
            }
          }
          // Sau khoá dòng gian hàng: đơn đang đặt đã ghi xong hoặc đang chờ khoá này, nên số đếm là số thật tại lúc đổi.
          const blockedReason = ownerBlockedReason(await this.merchant().ownerChangeBlockers(tx, storefrontId, store.ownerUserId, cfg));
          if (blockedReason) throw new ConflictException(blockedReason);
          const [user] = await tx.$queryRaw<{ id: string; fullName: string | null; phone: string | null; role: string; isBlocked: boolean; referralCode: string | null }[]>`
            SELECT "id", "fullName", "phone", "role"::text AS "role", "isBlocked", "referralCode" FROM "users" WHERE "id" = ${input.userId} FOR NO KEY UPDATE`;
          if (!user) throw new NotFoundException('Không tìm thấy tài khoản được chọn.');
          if (user.isBlocked) throw new BadRequestException('Tài khoản này đang bị khoá, không giao được gian hàng.');
          if (!(MERCHANT_PORTAL_ROLES as readonly string[]).includes(user.role)) {
            throw new BadRequestException('Chỉ giao được cho tài khoản Đại lý hoặc Quản trị: các vai khác không vào được Cổng người bán.');
          }
          // Cộng tác viên vào được Cổng nhưng lần lưu vai trò kế tiếp sẽ chuyển gian hàng đối tác về CTV (clearPartnerOnRoleLoss): không giao cho vai đó.
          if (losesPartnerStore('DEALER', user.role)) {
            throw new BadRequestException('Không giao gian hàng đối tác cho tài khoản Cộng tác viên: gian hàng sẽ mất tư cách đối tác khi vai trò được lưu lại. Dùng tài khoản Đại lý hoặc Quản trị.');
          }
          const other = await tx.storefront.findFirst({
            where: { ownerUserId: user.id, id: { not: storefrontId } },
            select: { id: true, title: true, slug: true, isPublished: true, bankName: true, bankAccountNo: true, bankAccountName: true },
          });
          let releasedStore: { id: string; title: string } | null = null;
          if (other) {
            // Gian hàng TRỐNG tự tạo khi người này mở /merchant không được cản việc nhận gian hàng khác: khoá dòng rồi kiểm lại (thêm sản phẩm/ đơn
            // đang ghi giữ khoá KEY SHARE của khoá ngoại nên đợi nhau), rồi chỉ GỠ CHỦ (ownerUserId = null), KHÔNG xoá gì: dữ liệu và slug còn nguyên,
            // lần mở /merchant sau của họ nhận lại đúng gian hàng này theo slug (MerchantService.getOrCreateStore).
            await tx.$queryRaw`SELECT "id" FROM "storefronts" WHERE "id" = ${other.id} FOR UPDATE`;
            const fresh = await tx.storefront.findUnique({
              where: { id: other.id },
              select: { id: true, slug: true, ownerUserId: true, isPublished: true, bankName: true, bankAccountNo: true, bankAccountName: true },
            });
            const mine = fresh?.ownerUserId === user.id && (await isEmptySelfStore(tx, fresh, user.referralCode));
            if (!mine) throw new ConflictException(`Người này đang là chủ gian hàng "${other.title}" đang có dữ liệu (sản phẩm, đơn, phiếu hoặc tài khoản ngân hàng). Mỗi người chỉ làm chủ một gian hàng: dùng người khác, hoặc xử lý gian hàng đó trước.`);
            await tx.storefront.update({ where: { id: other.id, ownerUserId: user.id }, data: { ownerUserId: null } });
            await recordUserAdminEvent(tx, { userId: user.id, kind: 'STOREFRONT_OWNER', from: user.id, to: null, reason: `${other.id}:EMPTY_RELEASED`, actorId: adminId });
            releasedStore = { id: other.id, title: other.title };
          }
          // ĐỔI chủ (đã tất toán sạch): xoá tài khoản ngân hàng và kho/hotline của chủ cũ (khách của chủ mới không được gọi nhầm số kho cũ) để doanh thu của người mới không chuyển vào tài khoản của người cũ; người mới
          // nhập tài khoản của mình ở Cổng người bán, lập phiếu bị chặn tới lúc đó. Lần GÁN ĐẦU (chưa có chủ) giữ nguyên tài khoản admin đã đặt sẵn.
          const clearBank = store.ownerUserId !== null ? { bankName: null, bankBin: null, bankAccountNo: null, bankAccountName: null, warehouseAddress: null, warehouseCity: null, warehouseDistrict: null, warehouseWard: null, warehousePhone: null } : {};
          await tx.storefront.update({ where: { id: storefrontId }, data: { ownerUserId: user.id, ...clearBank } });
          const reason = storefrontId;
          await recordUserAdminEvent(tx, { userId: user.id, kind: 'STOREFRONT_OWNER', from: store.ownerUserId, to: user.id, reason, actorId: adminId });
          if (store.ownerUserId) {
            await recordUserAdminEvent(tx, { userId: store.ownerUserId, kind: 'STOREFRONT_OWNER', from: store.ownerUserId, to: user.id, reason, actorId: adminId });
          }
          return { store: { title: store.title }, previousOwnerId: store.ownerUserId, releasedStore, newOwner: { id: user.id, fullName: user.fullName, phone: user.phone, role: user.role } };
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
    return { storefrontId, owner: result.newOwner, previousOwnerUserId: result.previousOwnerId, releasedStore: result.releasedStore };
  }
}
