import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { safeErrorText } from '../../common/prisma-log-safe';
import { QUEUE_PANCAKE_PUSH } from '../../jobs/queues';
import { SystemConfigService } from '../system-config/system-config.service';
import { enqueuePancakeDelete } from '../integrations/pancake/pancake-queue';
import { isMerchantFulfilledOrder } from '../integrations/pancake/pancake-fulfilment';
import {
  ORDER_DELETE_CHECK_SELECT,
  ORDER_DELETE_FLAG,
  ORDER_DELETE_MAX,
  ORDER_RESTORE_DAYS,
  PANCAKE_DELETE,
  orderDeleteBlock,
  orderDeleteBlocks,
  recentTransferCancels,
} from '../orders/order-delete';

export const ORDER_DELETE_AUDIT_ACTION = 'ORDER_DELETE';
export const ORDER_RESTORE_AUDIT_ACTION = 'ORDER_RESTORE';

const DAY_MS = 86_400_000;
const restoreSince = (now: Date) => new Date(now.getTime() - ORDER_RESTORE_DAYS * DAY_MS);

/**
 * Xoá mềm đơn đã huỷ và xoá đơn đó trên Pancake. Không gửi tin cho khách hay nhóm. Điều kiện kiểm lại ở đây, dưới khoá dòng đơn,
 * không tin nút trên màn.
 */
@Injectable()
export class AdminOrderDeleteService {
  private readonly logger = new Logger(AdminOrderDeleteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() @InjectQueue(QUEUE_PANCAKE_PUSH) private readonly pancakeQueue?: Queue,
  ) {}

  async remove(actorId: string, ids: readonly string[]) {
    if ((await this.config.get<boolean>(ORDER_DELETE_FLAG, false)) !== true) throw new NotFoundException('Chức năng xoá đơn đang tắt.');
    const deleted: { id: string; code: string }[] = [];
    const skipped: { id: string; code: string | null; reason: string }[] = [];
    for (const id of new Set(ids)) {
      try {
        const result = await this.removeOne(actorId, id);
        if (result.reason !== null) {
          skipped.push({ id, code: result.code, reason: result.reason });
          continue;
        }
        deleted.push({ id, code: result.code });
        if (result.pancake) await this.queue(id, result.code);
      } catch (err) {
        this.logger.error(`Xoá đơn ${id} lỗi: ${safeErrorText(err)}`);
        skipped.push({ id, code: null, reason: 'Lỗi máy chủ, thử lại' });
      }
    }
    return { deleted, skipped };
  }

  private removeOne(actorId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${id} FOR UPDATE`;
      const order = await tx.order.findUnique({ where: { id }, select: ORDER_DELETE_CHECK_SELECT });
      if (!order || order.deletedAt) return { code: order?.code ?? null, reason: 'Đơn không còn trong danh sách', pancake: false as const };
      const returns = await tx.returnRequest.count({ where: { orderId: id } });
      const reason = orderDeleteBlock(order, returns);
      if (reason !== null) return { code: order.code, reason, pancake: false as const };
      // Chỉ đơn từng gửi sang Pancake mới có việc bên đó (đơn gian hàng đối tác tự giao không bao giờ lên Pancake).
      const pancake = !isMerchantFulfilledOrder(order) && Boolean(order.pancakeOrderId || order.pancakePushClaimedAt);
      await tx.order.update({
        where: { id },
        data: { deletedAt: new Date(), deletedById: actorId, pancakeDeleteStatus: pancake ? PANCAKE_DELETE.PENDING : null, pancakeDeleteError: null },
      });
      await tx.adminAuditLog.create({
        data: { actorId, action: ORDER_DELETE_AUDIT_ACTION, targetType: 'ORDER', targetIds: [id], payload: { code: order.code } },
      });
      return { code: order.code, reason: null, pancake };
    });
  }

  async restore(actorId: string, id: string) {
    const order = await this.prisma.$transaction(async (tx) => {
      const found = await tx.order.findFirst({
        where: { id, deletedAt: { gte: restoreSince(new Date()) } },
        select: { code: true, pancakeDeleteStatus: true },
      });
      if (!found) throw new NotFoundException('Đơn không còn trong mục Đã xoá.');
      await tx.order.update({ where: { id }, data: { deletedAt: null, deletedById: null, pancakeDeleteError: null } });
      await tx.adminAuditLog.create({
        data: { actorId, action: ORDER_RESTORE_AUDIT_ACTION, targetType: 'ORDER', targetIds: [id], payload: { code: found.code } },
      });
      return found;
    });
    // Job xoá có thể đang gửi dở: chỉ FAILED mới chắc là đơn còn trên Pancake.
    return { code: order.code, pancakeDeleted: order.pancakeDeleteStatus !== null && order.pancakeDeleteStatus !== PANCAKE_DELETE.FAILED };
  }

  async retryPancake(actorId: string, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, deletedAt: { not: null }, pancakeDeleteStatus: { in: [PANCAKE_DELETE.PENDING, PANCAKE_DELETE.FAILED] } },
      select: { code: true },
    });
    if (!order) throw new BadRequestException('Đơn này không còn chờ xoá trên Pancake.');
    await this.prisma.order.update({ where: { id }, data: { pancakeDeleteStatus: PANCAKE_DELETE.PENDING, pancakeDeleteError: null } });
    await this.prisma.adminAuditLog.create({
      data: { actorId, action: 'ORDER_DELETE_PANCAKE_RETRY', targetType: 'ORDER', targetIds: [id], payload: { code: order.code } },
    });
    await this.queue(id, order.code);
    return { code: order.code };
  }

  /** Cho đầu tab Đơn hàng: cờ, đơn xoá được ngay (để xoá hết một lượt, không theo trang) và mục Đã xoá. */
  async overview() {
    const enabled = (await this.config.get<boolean>(ORDER_DELETE_FLAG, false)) === true;
    if (!enabled) return { enabled, deletable: [], deleted: [] };
    const cancelled = await this.prisma.order.findMany({
      where: { status: 'CANCELLED', paymentStatus: 'UNPAID' },
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: { id: true, code: true },
    });
    const ids = cancelled.map((o) => o.id);
    const [blocks, recent] = await Promise.all([orderDeleteBlocks(this.prisma, ids), recentTransferCancels(this.prisma, ids)]);
    const deletable = cancelled.filter((o) => blocks.get(o.id) === null && !recent.has(o.id)).slice(0, ORDER_DELETE_MAX);
    return { enabled, deletable, deleted: await this.listDeleted() };
  }

  private async listDeleted() {
    const rows = await this.prisma.order.findMany({
      where: { deletedAt: { gte: restoreSince(new Date()) } },
      orderBy: { deletedAt: 'desc' },
      take: 200,
      select: { id: true, code: true, total: true, createdAt: true, deletedAt: true, deletedById: true, pancakeDeleteStatus: true, pancakeDeleteError: true },
    });
    const ids = [...new Set(rows.flatMap((r) => (r.deletedById ? [r.deletedById] : [])))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
    const nameOf = new Map(users.map((u) => [u.id, u.fullName]));
    return rows.map(({ deletedById, ...r }) => ({ ...r, deletedByName: deletedById ? (nameOf.get(deletedById) ?? null) : null }));
  }

  /** Sau commit. Lỗi hàng đợi không làm hỏng việc xoá: đơn ghi "Chưa xoá trên Pancake", bấm Thử lại. */
  private async queue(orderId: string, code: string): Promise<void> {
    try {
      if (!this.pancakeQueue) throw new Error('không có hàng đợi');
      await enqueuePancakeDelete(this.pancakeQueue, orderId);
    } catch (err) {
      this.logger.error(`Không xếp được job xoá đơn ${code} trên Pancake: ${safeErrorText(err)}`);
    }
  }
}
