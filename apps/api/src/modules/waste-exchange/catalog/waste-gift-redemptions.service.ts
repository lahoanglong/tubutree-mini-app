import { canHandOverWarehouseGift } from '../core/waste-gift-handover';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma, WasteGiftRedemption } from '@prisma/client';
import type {
  AdminGiftRedemptionRowDTO,
  GiftRedemptionDTO,
  GiftRedemptionsQuery,
  WasteDeskGiftFulfilRequest,
  WasteGiftCancelRequest,
} from '@tubutree/shared-types';
import { startOfVnDay } from '../../../common/vn-time';
import { assertActiveAdmin, assertActiveStaff } from '../../../common/staff-access';
import { PrismaService } from '../../../prisma/prisma.service';
import { toGiftRedemptionDTO } from '../../loyalty/loyalty.service';
import { RewardPointsService } from '../../wallet/reward-points.service';
import { WasteAccessService } from '../core/waste-access.service';
import { WasteConfigService } from '../core/waste-config.service';
import { writeWasteEvent } from '../core/waste-events';
import { WasteNotifierService } from '../core/waste-notifier.service';
import { wasteGiftOverdueWhere } from '../core/waste-queue-filters';
import { customerView } from '../core/waste-mask';
import { canonicalWasteLookup, lookupMissMeta } from '../waste-codes';
import { GIFT_EXPIRED_CANCEL_REASON } from './gift-cancel-text';

const CODE_NOT_FOUND = 'Không tìm thấy mã';
const ALREADY_HANDLED = 'Lượt đổi quà này đã được trao hoặc đã huỷ.';
const CLAIM_OVERDUE = 'Quà đã quá hạn nhận, quầy không trao được nữa. Tubu sẽ xử lý lượt đổi này và báo khách.';
// Quà đang nằm trong một đơn mua chưa chốt: trao ở quầy thì khách nhận hai lần (quầy và trong thùng hàng), nên chặn thay vì tự nhả gắn.
/** Admin huỷ quà đang gửi kèm một đơn: chặn, vì ghi chú quà trên đơn Pancake dựng lúc đẩy đơn không cập nhật khi huỷ (khách vừa nhận quà vừa được hoàn điểm, kho lệch). Chữ cho admin, không gửi khách. */
const CANCEL_ATTACHED_TO_ORDER = 'Quà này đang gửi kèm một đơn hàng của khách nên chưa huỷ được. Chờ đơn giao xong hoặc huỷ đơn trước rồi huỷ quà.';
const ATTACHED_TO_ORDER = 'Quà này đang gửi kèm một đơn hàng của khách nên quầy chưa trao trực tiếp được. Chờ đơn giao xong hoặc huỷ rồi trao tiếp.';
export { GIFT_EXPIRED_CANCEL_REASON };
const EXPIRE_PAGE = 200;

/** Còn trong hạn nhận (hoặc quà không có hạn): điều kiện chung của mọi đường trao quà, đối xứng với wasteGiftOverdueWhere. */
const claimOpenWhere = (now: Date): Prisma.WasteGiftRedemptionWhereInput => ({ OR: [{ claimExpiresAt: null }, { claimExpiresAt: { gte: startOfVnDay(now) } }] });
/** Quà gắn đơn đang đi không bị cron huỷ: khách vẫn sắp nhận nó trong thùng hàng. Nhả gắn (đơn huỷ/trả) thì lại chịu hạn như cũ. */
const expirableWhere = (now: Date): Prisma.WasteGiftRedemptionWhereInput => ({ ...wasteGiftOverdueWhere(now), attachedOrderId: null });
const isOverdue = (row: { status: string; claimExpiresAt: Date | null }, now: Date) => row.status === 'READY' && row.claimExpiresAt !== null && row.claimExpiresAt < startOfVnDay(now);

@Injectable()
export class WasteGiftRedemptionsService {
  private readonly logger = new Logger(WasteGiftRedemptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: WasteAccessService,
    private readonly config: WasteConfigService,
    private readonly rewards: RewardPointsService,
    private readonly notifier: WasteNotifierService,
  ) {}

  async fulfilAtDesk(callerUserId: string, body: WasteDeskGiftFulfilRequest): Promise<GiftRedemptionDTO> {
    const cfg = await this.config.snapshot();
    const access = await this.access.assertPointAccess(callerUserId, body.pointId, { programmeEnabled: cfg.enabled });
    if (access.kind === 'PARTNER' && !access.giftHandoverEnabled) {
      throw new ForbiddenException('Điểm nhận này chưa được bật trao quà; khách nhận quà tại kho Tubu.');
    }
    if (access.kind === 'WAREHOUSE' && access.actorRole !== 'ADMIN') await this.assertWarehouseHandover(callerUserId, 'desk', body.pointId);
    const code = canonicalWasteLookup(body.code);
    const row = await this.prisma.wasteGiftRedemption.findUnique({ where: { code } });
    if (!row) {
      await writeWasteEvent(this.prisma, { kind: 'LOOKUP_MISS', actorUserId: callerUserId, actorRole: access.actorRole, pointId: body.pointId, meta: lookupMissMeta(body.code) });
      throw new NotFoundException(CODE_NOT_FOUND);
    }
    return this.markFulfilled({ code, status: 'READY' }, row, callerUserId, access.actorRole, body.pointId);
  }

  /** Cùng một luật cho quầy kho và hàng chờ admin (`canHandOverWarehouseGift`); đọc lại DB để không tin phiên cũ. */
  private async assertWarehouseHandover(userId: string, via: 'desk' | 'queue', pointId?: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, staffPermissions: true } });
    if (canHandOverWarehouseGift(user)) return;
    // Để lại dấu vết để admin thấy ai đang thử trao quà mà chưa có nhóm Kho (chỉ mã người dùng, vai trò, đường vào, lý do: KHÔNG SĐT, KHÔNG mã quà).
    // Lỗi ghi nhật ký không được che quyết định chặn.
    await writeWasteEvent(this.prisma, { kind: 'GIFT_FULFIL_DENIED', actorUserId: userId, actorRole: 'STAFF', ...(pointId ? { pointId } : {}), meta: { reason: 'NO_WAREHOUSE_GROUP', via } }).catch((err: unknown) => {
      this.logger.warn(`Không ghi được GIFT_FULFIL_DENIED (user=${userId}, via=${via}): ${err instanceof Error ? err.name : 'lỗi'}`);
    });
    throw new ForbiddenException('Tài khoản chưa được gán nhóm Kho. Nhờ quản trị viên gán nhóm Kho rồi thử lại.');
  }

  async fulfilById(callerUserId: string, id: string, body: { code: string }): Promise<GiftRedemptionDTO> {
    const staff = await this.access.assertWarehouseActor(callerUserId);
    if (staff.role !== 'ADMIN') await this.assertWarehouseHandover(callerUserId, 'queue');
    const wh = await this.access.warehousePoint();
    if (!wh) throw new ConflictException('Chưa có kho Tubu đang hoạt động.');
    const row = await this.prisma.wasteGiftRedemption.findUnique({ where: { id } });
    if (!row || row.code !== canonicalWasteLookup(body.code)) {
      await writeWasteEvent(this.prisma, { kind: 'LOOKUP_MISS', actorUserId: callerUserId, actorRole: staff.role, pointId: wh.id, meta: lookupMissMeta(body.code) });
      throw new NotFoundException(CODE_NOT_FOUND);
    }
    return this.markFulfilled({ id, status: 'READY' }, row, callerUserId, staff.role, wh.id);
  }

  async cancel(adminUserId: string, id: string, body: WasteGiftCancelRequest): Promise<GiftRedemptionDTO> {
    const admin = await assertActiveAdmin(this.prisma, adminUserId);
    const row = await this.prisma.wasteGiftRedemption.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy lượt đổi quà.');
    if (row.status !== 'READY') throw new ConflictException('Chỉ huỷ được lượt đổi quà đang chờ nhận.');
    if (row.attachedOrderId) throw new ConflictException(CANCEL_ATTACHED_TO_ORDER);

    if (body.refundPoints === undefined && (await this.refundNeedsAdminChoice(this.prisma, row.userId))) {
      throw new BadRequestException('Khách đang bị khoá hoặc từng bị thu hồi điểm đổi rác: hãy chọn rõ có hoàn điểm hay không.');
    }
    const refund = body.refundPoints ?? true;
    const refundedPoints = refund ? row.pointsCost : 0;
    // grant() inside a transaction needs the expiry read beforehand: reading config under the held row lock would ask the pool for a second connection.
    const expiresAt = await this.rewards.expiresAt();

    const dto = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.wasteGiftRedemption.updateMany({
        where: { id, status: 'READY', attachedOrderId: null },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledByUserId: admin.id, cancelReason: body.reason, refundedPoints },
      });
      if (count !== 1) {
        // Đơn vừa gắn quà giữa lúc đọc và lúc huỷ: nói đúng lý do thay vì "đã trao hoặc đã huỷ".
        const cur = await tx.wasteGiftRedemption.findUnique({ where: { id }, select: { status: true, attachedOrderId: true } });
        if (cur && cur.status === 'READY' && cur.attachedOrderId) throw new ConflictException(CANCEL_ATTACHED_TO_ORDER);
        throw new ConflictException(ALREADY_HANDLED);
      }
      await this.refundAndRestock(tx, row, refund, expiresAt);
      await writeWasteEvent(tx, {
        kind: 'GIFT_CANCELLED',
        actorUserId: admin.id,
        actorRole: 'ADMIN',
        giftRedemptionId: row.id,
        meta: {
          giftId: row.giftId,
          subjectUserId: row.userId,
          reason: body.reason,
          before: { status: 'READY' },
          after: { status: 'CANCELLED', refundedPoints },
        },
      });
      return this.reload(tx, row.id);
    });

    await this.notifier.giftCancelled(row.userId, { id: row.id, giftName: row.giftName }, refundedPoints);
    return dto;
  }

  /**
   * Khách bị khoá (đổi rác hoặc cả tài khoản), tài khoản đã xoá, hoặc từng có yêu cầu bị thu hồi điểm: hoàn điểm hay không là việc admin quyết,
   * không tự động. Dùng chung cho cancel() và cron. Xoá tài khoản cũng đặt isBlocked; kiểm anonymizedAt thêm cho chắc.
   */
  private async refundNeedsAdminChoice(db: Pick<Prisma.TransactionClient, 'wasteUserFlags' | 'wasteRequest' | 'user'>, userId: string): Promise<boolean> {
    const [flags, reversed, owner] = await Promise.all([
      db.wasteUserFlags.findUnique({ where: { userId }, select: { blockedAt: true } }),
      db.wasteRequest.count({ where: { userId, status: 'REVERSED' } }),
      db.user.findUnique({ where: { id: userId }, select: { isBlocked: true, metadata: true } }),
    ]);
    const anonymized = Boolean((owner?.metadata as { anonymizedAt?: unknown } | null)?.anonymizedAt);
    return Boolean(flags?.blockedAt) || reversed > 0 || Boolean(owner?.isBlocked) || anonymized;
  }

  /**
   * Quà hiện vật (có hạn nhận) còn READY mà quá hạn thì huỷ, hoàn đúng pointsCost qua cùng đường hoàn của cancel(), báo khách một tin.
   * Mỗi quà một transaction ngắn; updateMany có guard READY + quá hạn nên quầy trao đúng lúc chỉ một bên thắng. Khách bị khoá, có yêu cầu
   * bị thu hồi hoặc tài khoản đã xoá thì để quà ở READY (hàng Quá hạn nhận) cho admin quyết hoàn hay không.
   */
  async expireOverdue(now: Date = new Date()): Promise<{ expired: number; failed: number; held: number }> {
    const expiresAt = await this.rewards.expiresAt();
    let expired = 0;
    let failed = 0;
    let held = 0;
    let lastId: string | null = null;
    for (;;) {
      const page: { id: string }[] = await this.prisma.wasteGiftRedemption.findMany({
        where: lastId === null ? expirableWhere(now) : { AND: [expirableWhere(now), { id: { gt: lastId } }] },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: EXPIRE_PAGE,
      });
      for (const { id } of page) {
        try {
          const row = await this.expireOne(id, now, expiresAt);
          if (row === 'HELD') { held += 1; continue; }
          if (!row) continue;
          expired += 1;
          await this.notifier.giftExpired(row.userId, { id: row.id, giftName: row.giftName }, row.pointsCost);
        } catch (err) {
          failed += 1;
          this.logger.error(`Huỷ quà quá hạn nhận ${id} lỗi: ${err instanceof Error ? (err.stack ?? err.message) : err}`);
        }
      }
      if (page.length < EXPIRE_PAGE) break;
      lastId = page[page.length - 1]!.id;
    }
    return { expired, failed, held };
  }

  private expireOne(id: string, now: Date, expiresAt: Date): Promise<WasteGiftRedemption | 'HELD' | null> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.wasteGiftRedemption.findUnique({ where: { id } });
      if (!row || row.status !== 'READY' || row.attachedOrderId) return null;
      if (await this.refundNeedsAdminChoice(tx, row.userId)) return 'HELD';
      const { count } = await tx.wasteGiftRedemption.updateMany({
        where: { id, ...expirableWhere(now) },
        data: { status: 'CANCELLED', cancelledAt: now, cancelledByUserId: null, cancelReason: GIFT_EXPIRED_CANCEL_REASON, refundedPoints: row.pointsCost },
      });
      if (count !== 1) return null;
      await this.refundAndRestock(tx, row, true, expiresAt);
      await writeWasteEvent(tx, {
        kind: 'GIFT_EXPIRED',
        actorUserId: null,
        actorRole: 'SYSTEM',
        giftRedemptionId: row.id,
        meta: {
          giftId: row.giftId,
          subjectUserId: row.userId,
          reason: GIFT_EXPIRED_CANCEL_REASON,
          before: { status: 'READY' },
          after: { status: 'CANCELLED', refundedPoints: row.pointsCost },
        },
      });
      return row;
    });
  }

  private async refundAndRestock(tx: Prisma.TransactionClient, row: WasteGiftRedemption, refund: boolean, expiresAt: Date): Promise<void> {
    if (refund) {
      const ok = await this.rewards.grant(row.userId, row.pointsCost, `GIFT_REFUND:${row.code}`, 'GIFT_REFUND', row.id, tx, expiresAt);
      if (!ok) {
        this.logger.error(`Không ghi được điểm hoàn GIFT_REFUND cho lượt đổi quà ${row.id} (user=${row.userId}, điểm=${row.pointsCost}): dòng sổ đã tồn tại.`);
        throw new InternalServerErrorException('Không ghi được điểm hoàn cho lượt đổi quà, thao tác đã huỷ.');
      }
    }
    await tx.$executeRaw`UPDATE "waste_gifts" SET "stock" = "stock" + 1 WHERE "id" = ${row.giftId} AND "stock" IS NOT NULL`;
  }

  async queue(viewerUserId: string, q: GiftRedemptionsQuery): Promise<AdminGiftRedemptionRowDTO[]> {
    const viewer = await assertActiveStaff(this.prisma, viewerUserId);
    const isAdmin = viewer.role === 'ADMIN';
    const now = new Date();
    const where: Prisma.WasteGiftRedemptionWhereInput = q.overdue ? wasteGiftOverdueWhere(now) : { status: q.status ?? 'READY' };
    // Chỉ trả 200 dòng và màn không phân trang: danh sách đã xong phải xếp mới nhất trước, nếu không lượt vừa trao không bao giờ hiện khi đã quá 200 lượt.
    const status = q.overdue ? 'READY' : (q.status ?? 'READY');
    const orderBy: Prisma.WasteGiftRedemptionOrderByWithRelationInput[] =
      status === 'FULFILLED'
        ? [{ fulfilledAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }]
        : status === 'CANCELLED'
          ? [{ cancelledAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }]
          : [{ claimExpiresAt: 'asc' }, { createdAt: 'asc' }];
    const rows = await this.prisma.wasteGiftRedemption.findMany({
      where,
      orderBy,
      take: 200,
      include: { user: { select: { id: true, fullName: true, phone: true } } },
    });
    return rows.map((row) => {
      const view = customerView(row.user, isAdmin, isAdmin);
      return {
        id: row.id,
        giftId: row.giftId,
        giftKind: row.giftKind,
        giftName: row.giftName,
        pointsCost: row.pointsCost,
        status: row.status,
        codeLast2: row.code ? row.code.slice(-2) : null,
        ...(isAdmin ? { code: row.code } : {}),
        customerName: view.name,
        customerPhone: view.phone,
        ...(isAdmin ? { userId: view.userId } : {}),
        claimExpiresAt: row.claimExpiresAt?.toISOString() ?? null,
        cancelReason: row.cancelReason,
        overdue: row.status === 'READY' && row.claimExpiresAt !== null && row.claimExpiresAt < startOfVnDay(now),
        createdAt: row.createdAt.toISOString(),
      };
    });
  }

  private markFulfilled(
    where: Prisma.WasteGiftRedemptionWhereInput,
    row: WasteGiftRedemption,
    callerUserId: string,
    actorRole: 'POINT_STAFF' | 'STAFF' | 'ADMIN',
    pointId: string,
  ): Promise<GiftRedemptionDTO> {
    const now = new Date();
    if (row.status === 'READY' && row.attachedOrderId) throw new ConflictException(ATTACHED_TO_ORDER);
    if (isOverdue(row, now)) throw new ConflictException(CLAIM_OVERDUE);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.wasteGiftRedemption.updateMany({
        where: { ...where, attachedOrderId: null, ...claimOpenWhere(now) },
        data: { status: 'FULFILLED', fulfilledAt: now, fulfilledByUserId: callerUserId, fulfilledPointId: pointId },
      });
      if (count !== 1) {
        const cur = await tx.wasteGiftRedemption.findUnique({ where: { id: row.id }, select: { status: true, claimExpiresAt: true, attachedOrderId: true } });
        if (cur && cur.status === 'READY' && cur.attachedOrderId) throw new ConflictException(ATTACHED_TO_ORDER);
        throw new ConflictException(cur && isOverdue(cur, now) ? CLAIM_OVERDUE : ALREADY_HANDLED);
      }
      await writeWasteEvent(tx, {
        kind: 'GIFT_FULFILLED',
        actorUserId: callerUserId,
        actorRole,
        pointId,
        giftRedemptionId: row.id,
        meta: { giftId: row.giftId, subjectUserId: row.userId, before: { status: 'READY' }, after: { status: 'FULFILLED' } },
      });
      return this.reload(tx, row.id);
    });
  }

  private async reload(tx: Prisma.TransactionClient, id: string): Promise<GiftRedemptionDTO> {
    const r = await tx.wasteGiftRedemption.findUniqueOrThrow({ where: { id } });
    return toGiftRedemptionDTO(r, { claimPoint: null, couponCode: null, staffView: true });
  }
}
