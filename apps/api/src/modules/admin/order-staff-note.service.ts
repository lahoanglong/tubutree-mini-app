import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import type { OrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { QUEUE_PANCAKE_PUSH } from '../../jobs/queues';
import { SystemConfigService } from '../system-config/system-config.service';
import { enqueuePancakeStaffNote } from '../integrations/pancake/pancake-queue';
import { pancakeStaffNoteEnabled } from '../integrations/pancake/pancake-staff-note';

/** Độ dài tối đa của ghi chú nội bộ (DTO kiểm cùng số; ô nhập web dùng chung số này qua input-limits.table). */
export const ORDER_STAFF_NOTE_MAX = 500;
export const ORDER_STAFF_NOTE_AUDIT_ACTION = 'ORDER_STAFF_NOTE';

/** Đơn còn mở (kho còn soạn, còn giao). Đơn đã giao, đã huỷ hay đã trả thì không ai ở kho đọc ghi chú này nữa. */
export const STAFF_NOTE_OPEN_STATUSES: readonly OrderStatus[] = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING'];

export interface OrderStaffNoteView {
  note: string;
  updatedAt: string;
  updatedById: string;
  updatedByName: string | null;
}

type NoteRow = { note: string; updatedAt: Date; updatedById: string };

/** Gắn tên người lưu gần nhất cho các ghi chú (một truy vấn users cho cả trang). */
export async function staffNoteViews(
  db: Pick<PrismaService, 'user'> | Prisma.TransactionClient,
  rows: ReadonlyMap<string, NoteRow>,
): Promise<Map<string, OrderStaffNoteView>> {
  const ids = [...new Set([...rows.values()].map((r) => r.updatedById))];
  const names = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
  const nameOf = new Map(names.map((u) => [u.id, u.fullName]));
  const out = new Map<string, OrderStaffNoteView>();
  for (const [orderId, r] of rows) {
    out.set(orderId, { note: r.note, updatedAt: r.updatedAt.toISOString(), updatedById: r.updatedById, updatedByName: nameOf.get(r.updatedById) ?? null });
  }
  return out;
}

const STATUS_CLOSED_TEXT: Partial<Record<OrderStatus, string>> = {
  DELIVERED: 'đã giao',
  CANCELLED: 'đã huỷ',
  RETURNED: 'đã trả hàng',
};

/**
 * Ghi chú nội bộ CSKH/Admin gửi kho trên đơn còn mở. Không đụng `orders.note` (lời khách gõ lúc đặt, in lên phiếu và gửi Pancake),
 * không báo khách. Mỗi lần đổi chữ ghi một dòng admin_audit_logs trong cùng transaction. Cờ pancake.staff_note_enabled bật thì sau khi lưu
 * xếp job đưa ghi chú vào đơn Pancake (mặc định tắt).
 */
@Injectable()
export class OrderStaffNoteService {
  private readonly logger = new Logger(OrderStaffNoteService.name);

  constructor(
    private readonly prisma: PrismaService,
    // Optional: test và nơi khởi tạo trực tiếp không có hàng đợi/cấu hình thì chỉ lưu ghi chú, như trước khi có cờ.
    @Optional() private readonly config?: SystemConfigService,
    @Optional() @InjectQueue(QUEUE_PANCAKE_PUSH) private readonly pancakeQueue?: Queue,
  ) {}

  /**
   * `baseUpdatedAt`: mốc của ghi chú người sửa đang thấy (null = lúc mở chưa có ghi chú). Người khác vừa lưu chen giữa thì mốc lệch và
   * lệnh bị từ chối 409, để không ghi đè mất chữ của đồng nghiệp. Chữ rỗng là xoá ghi chú.
   */
  async save(actorId: string, idOrCode: string, note: string, baseUpdatedAt: string | null) {
    const result = await this.saveNote(actorId, idOrCode, note, baseUpdatedAt);
    if (result.changed) await this.queuePancakeNote(result.orderId, result.code);
    return result;
  }

  /** Sau commit. Lỗi xếp hàng không làm hỏng lần lưu: ghi chú đã lưu và vẫn in trên phiếu soạn hàng; lần lưu sau xếp lại. */
  private async queuePancakeNote(orderId: string, code: string): Promise<void> {
    if (!this.pancakeQueue || !(await pancakeStaffNoteEnabled(this.config))) return;
    try {
      await enqueuePancakeStaffNote(this.pancakeQueue, orderId);
    } catch (err) {
      this.logger.error(`Không xếp được job gửi ghi chú kho đơn ${code} sang Pancake: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async saveNote(actorId: string, idOrCode: string, note: string, baseUpdatedAt: string | null) {
    const order = await this.prisma.order.findFirst({ where: { OR: [{ id: idOrCode }, { code: idOrCode }] }, select: { id: true, code: true, status: true } });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
    if (!STAFF_NOTE_OPEN_STATUSES.includes(order.status)) {
      throw new BadRequestException(`Đơn ${order.code} ${STATUS_CLOSED_TEXT[order.status] ?? 'đã đóng'}, không sửa ghi chú nội bộ nữa.`);
    }
    if (note.length > ORDER_STAFF_NOTE_MAX) throw new BadRequestException(`Ghi chú nội bộ tối đa ${ORDER_STAFF_NOTE_MAX} ký tự.`);

    return this.prisma.$transaction(async (tx) => {
      // Hai người lưu cùng một đơn: khoá theo đơn để lần đọc mốc + ghi + audit của từng người không đan vào nhau.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'order-staff-note'}), hashtext(${order.id}))`;
      // Kho giao/huỷ đơn đúng lúc đang lưu: đọc lại trạng thái với FOR SHARE (lệnh đổi trạng thái đang chạy phải xong trước, lệnh mới chờ
      // transaction ngắn này) để không lưu ghi chú lên đơn vừa đóng và audit ghi đúng trạng thái lúc lưu.
      const [fresh] = await tx.$queryRaw<{ status: OrderStatus }[]>`SELECT "status"::text AS status FROM "orders" WHERE "id" = ${order.id} FOR SHARE`;
      if (!fresh) throw new NotFoundException('Không tìm thấy đơn hàng.');
      if (!STAFF_NOTE_OPEN_STATUSES.includes(fresh.status)) {
        throw new BadRequestException(`Đơn ${order.code} ${STATUS_CLOSED_TEXT[fresh.status] ?? 'đã đóng'}, không sửa ghi chú nội bộ nữa.`);
      }
      const current = await tx.orderStaffNote.findUnique({ where: { orderId: order.id }, select: { note: true, updatedAt: true, updatedById: true } });
      const seen = current?.updatedAt.toISOString() ?? null;
      if (seen !== baseUpdatedAt) {
        // Mốc và chữ hiện tại đi kèm để bên gọi không có màn hình (MSS) tải lại được rồi gửi tiếp; web chỉ đọc `message` như trước.
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: 'Ghi chú nội bộ của đơn này vừa được người khác sửa. Tải lại để xem bản mới rồi sửa tiếp.',
          current: { updatedAt: seen, note: current?.note ?? null },
        });
      }
      const before = current?.note ?? null;
      const after = note || null;
      if (before === after) return { orderId: order.id, code: order.code, changed: false, staffNote: await this.view(tx, order.id, current) };

      const saved = after
        ? await tx.orderStaffNote.upsert({
            where: { orderId: order.id },
            create: { orderId: order.id, note: after, updatedById: actorId },
            update: { note: after, updatedById: actorId },
            select: { note: true, updatedAt: true, updatedById: true },
          })
        : null;
      if (!after) await tx.orderStaffNote.delete({ where: { orderId: order.id } });
      await tx.adminAuditLog.create({
        data: {
          actorId,
          action: ORDER_STAFF_NOTE_AUDIT_ACTION,
          targetType: 'ORDER',
          targetIds: [order.id],
          payload: { code: order.code, status: fresh.status, before, after },
        },
      });
      return { orderId: order.id, code: order.code, changed: true, staffNote: await this.view(tx, order.id, saved) };
    });
  }

  private async view(tx: Prisma.TransactionClient, orderId: string, row: NoteRow | null): Promise<OrderStaffNoteView | null> {
    if (!row) return null;
    return (await staffNoteViews(tx, new Map([[orderId, row]]))).get(orderId) ?? null;
  }
}
