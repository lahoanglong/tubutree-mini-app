import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { maskVnPhonesInText } from '../../common/mask-pii';
import { PrismaService } from '../../prisma/prisma.service';
import { MSS_ADMIN_COMMANDS_KEY, MSS_ADMIN_COMMAND_ACTORS_KEY, MSS_ADMIN_PAYMENT_COMMANDS_KEY } from '../integrations/mss/mss-flag-keys';
import { SystemConfigService } from '../system-config/system-config.service';
import { AdminService } from './admin.service';
import { MssAdminCommandName, type ParsedMssAdminCommand } from './mss-admin-command.parse';
import { OrderStaffNoteService } from './order-staff-note.service';

export const MSS_ADMIN_COMMAND_AUDIT_ACTION = 'MSS_ADMIN_COMMAND';
/** Một lệnh đang chạy lâu hơn mức này coi như tiến trình cũ đã chết: lần gửi lại được nhận tiếp. */
export const MSS_COMMAND_PENDING_STALE_MS = 120_000;

export type MssCommandReply = {
  ok: true;
  command: MssAdminCommandName;
  order_code: string;
  changed: boolean;
  replayed: boolean;
  status?: string;
  payment_status?: 'PAID';
  already_paid?: boolean;
  note_updated_at?: string | null;
};

interface Mapped {
  id: string;
  role: 'ADMIN' | 'STAFF';
  staffPermissions: string[];
}

function err(status: number, code: string, message = code, extra: Record<string, unknown> = {}): HttpException {
  return new HttpException({ error: code, message, ...extra }, status);
}

/**
 * Chạy lệnh MSS (W328, hợp đồng orders-console v1). Mọi lệnh đi qua đúng hàm mà màn quản trị Tubu dùng (changeOrderStatus,
 * OrderStaffNoteService.save) dưới danh nghĩa tài khoản Tubu đã ánh xạ, nên quyền, luật chuyển trạng thái, audit và thông báo khách
 * không có đường riêng. Khoá idempotency được chiếm (insert) TRƯỚC khi chạy; kết quả và mã HTTP của lỗi nghiệp vụ được lưu để gửi lại
 * trả đúng kết quả cũ mà không chạy lần hai. Lỗi hạ tầng (5xx) thì nhả khoá để MSS thử lại.
 */
@Injectable()
export class MssAdminCommandsService {
  private readonly logger = new Logger(MssAdminCommandsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly admin: AdminService,
    private readonly notes: OrderStaffNoteService,
  ) {}

  async execute(cmd: ParsedMssAdminCommand): Promise<MssCommandReply> {
    if ((await this.config.get<unknown>(MSS_ADMIN_COMMANDS_KEY, false)) !== true) throw err(403, 'commands_disabled');

    if (cmd.command === 'order.confirm_payment' && (await this.config.get<unknown>(MSS_ADMIN_PAYMENT_COMMANDS_KEY, false)) !== true) {
      throw err(403, 'payment_commands_disabled');
    }
    await this.assertActorAllowed(cmd);
    // Dòng lịch sử đơn do CHÍNH lệnh này ghi phải tạo từ lúc này trở đi.
    const startedAt = new Date();

    const replay = await this.replayIfSeen(cmd);
    if (replay) return replay;

    const user = await this.mapActor(cmd);
    const claimed = await this.claim(cmd);
    if ('reply' in claimed) return claimed.reply;
    const rowId = claimed.id;
    // Trạng thái đơn trước khi chạy: chỉ khi lệnh đổi trạng thái THỰC SỰ cần đổi (đang ở trạng thái khác) thì lỗi sau commit mới được coi là đã đổi.
    const preStatus = cmd.command === 'order.status' ? await this.prisma.order.findUnique({ where: { code: cmd.orderCode }, select: { status: true } }).then((o) => o?.status, () => undefined) : undefined;
    let reply: MssCommandReply;
    try {
      reply = await this.run(cmd, user);
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() < 500) {
        await this.finish(rowId, e.getStatus(), e.getResponse());
        throw e;
      }
      // Lỗi không phải HttpException có thể xảy ra SAU khi việc đã commit (đọc lại sau markPaid/setStatus): thấy dấu vết đã ghi thì
      // chốt lệnh là đã làm (changed:true + audit đúng) thay vì nhả khoá để lần gửi lại báo "đã có người làm rồi".
      const landed = e instanceof HttpException ? null : await this.recoverLanded(cmd, user, startedAt, preStatus);
      if (landed) {
        await this.audit(cmd, user, landed.orderId, true);
        try {
          await this.finish(rowId, 200, landed.reply);
        } catch (fe) {
          this.logger.error(`Không lưu được kết quả lệnh MSS ${cmd.idempotencyKey}: ${fe instanceof Error ? fe.message : String(fe)}`);
        }
        return landed.reply;
      }
      await this.release(rowId, cmd.idempotencyKey);
      throw e;
    }
    // Việc đã commit: lỗi lưu kết quả không được nhả khoá (lần gửi lại sẽ chạy lại), chỉ ghi log; khoá PENDING hết hạn sẽ được nhận tiếp.
    try {
      await this.finish(rowId, 200, reply);
    } catch (e) {
      this.logger.error(`Không lưu được kết quả lệnh MSS ${cmd.idempotencyKey}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return reply;
  }

  /**
   * Sau lỗi hạ tầng: việc có thật sự đã ghi không? Thanh toán: đơn đã PAID và lịch sử đơn có dòng mang khoá lệnh này. Đổi trạng thái: đơn đang ở
   * trạng thái đích và có dòng lịch sử mới của đúng người này tới trạng thái đó. Không chắc thì null (nhả khoá như cũ); ghi chú nội bộ không có dấu vết.
   */
  private async recoverLanded(cmd: ParsedMssAdminCommand, user: Mapped, startedAt: Date, preStatus: string | undefined): Promise<{ orderId: string; reply: MssCommandReply } | null> {
    if (cmd.command !== 'order.status' && cmd.command !== 'order.confirm_payment') return null;
    try {
      const order = await this.prisma.order.findUnique({ where: { code: cmd.orderCode }, select: { id: true, status: true, paymentStatus: true } });
      if (!order) return null;
      if (cmd.command === 'order.confirm_payment') {
        if (order.paymentStatus !== 'PAID') return null;
        const h = await this.prisma.orderStatusHistory.findFirst({ where: { orderId: order.id, note: { contains: `khoá ${cmd.idempotencyKey})` } }, select: { id: true } });
        if (!h) return null;
        return { orderId: order.id, reply: { ok: true, command: cmd.command, order_code: cmd.orderCode, changed: true, replayed: false, payment_status: 'PAID', already_paid: false } };
      }
      // Đơn đã ở trạng thái đích từ trước (hoặc không đọc được trạng thái trước): không có gì để nói lệnh NÀY đã đổi.
      if (order.status !== cmd.status || preStatus === undefined || preStatus === cmd.status) return null;
      const h = await this.prisma.orderStatusHistory.findFirst({ where: { orderId: order.id, toStatus: cmd.status, actorId: user.id, createdAt: { gte: startedAt } }, select: { id: true } });
      if (!h) return null;
      return { orderId: order.id, reply: { ok: true, command: cmd.command, order_code: cmd.orderCode, changed: true, replayed: false, status: order.status } };
    } catch (e) {
      this.logger.error(`Không kiểm được dấu vết lệnh MSS ${cmd.idempotencyKey}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  /** Cùng khoá + cùng băm: trả kết quả đã lưu. Khác băm: 409. Đang chạy: 409 (chưa quá hạn) hoặc nhận tiếp. */
  private async replayIfSeen(cmd: ParsedMssAdminCommand): Promise<MssCommandReply | null> {
    const row = await this.prisma.mssAdminCommand.findUnique({ where: { idempotencyKey: cmd.idempotencyKey } });
    if (!row) return null;
    if (row.bodySha256 !== cmd.bodySha256) throw err(409, 'idempotency_conflict');
    if (row.state === 'DONE') {
      if (row.httpStatus === 200) return { ...(row.resultJson as MssCommandReply), replayed: true };
      throw new HttpException(row.resultJson as Record<string, unknown>, row.httpStatus ?? 500);
    }
    if (Date.now() - row.updatedAt.getTime() < MSS_COMMAND_PENDING_STALE_MS) throw err(409, 'command_in_progress');
    await this.prisma.mssAdminCommand.deleteMany({ where: { idempotencyKey: cmd.idempotencyKey, state: 'PENDING', updatedAt: row.updatedAt } });
    return null;
  }

  /**
   * Tubu không tin `actor.tubu_user_id` chỉ vì thân được ký: id phải nằm trong danh sách chủ đã duyệt (config rỗng = từ chối hết).
   * Kiểm trước khi đọc DB/khoá idempotency để lệnh bị từ chối không để lại dấu gì.
   */
  private async assertActorAllowed(cmd: ParsedMssAdminCommand): Promise<void> {
    const raw = await this.config.get<unknown>(MSS_ADMIN_COMMAND_ACTORS_KEY, []);
    const allowed = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
    if (!allowed.includes(cmd.actor.tubuUserId)) throw err(403, 'actor_not_allowed');
  }

  /** Tài khoản Tubu phải còn dùng được và đủ quyền làm đúng việc này như khi tự đăng nhập quản trị; lỗi thì 403, chưa lưu gì. */
  private async mapActor(cmd: ParsedMssAdminCommand): Promise<Mapped> {
    const u = await this.prisma.user.findUnique({ where: { id: cmd.actor.tubuUserId }, select: { id: true, role: true, isBlocked: true, mergedIntoId: true, staffPermissions: true } });
    if (!u || u.isBlocked || u.mergedIntoId || (u.role !== 'ADMIN' && u.role !== 'STAFF')) throw err(403, 'staff_not_mapped');
    const perms = u.staffPermissions ?? [];
    const need = cmd.command === 'order.status' ? ['CSKH', 'KHO'] : cmd.command === 'order.confirm_payment' ? ['KE_TOAN'] : ['CSKH'];
    const allowed = u.role === 'ADMIN' || need.some((p) => perms.includes(p));
    if (!allowed) throw err(403, 'forbidden_for_staff');
    return { id: u.id, role: u.role, staffPermissions: perms };
  }

  private async claim(cmd: ParsedMssAdminCommand): Promise<{ id: string } | { reply: MssCommandReply }> {
    try {
      const row = await this.prisma.mssAdminCommand.create({
        data: {
          idempotencyKey: cmd.idempotencyKey,
          command: cmd.command,
          orderCode: cmd.orderCode,
          bodySha256: cmd.bodySha256,
          actorMssUserId: cmd.actor.mssUserId,
          actorTubuUserId: cmd.actor.tubuUserId,
        },
      });
      return { id: row.id };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        // Hai lần gửi cùng khoá đua nhau: bên thua đọc lại hàng của bên thắng (cùng băm thì trả kết quả hoặc "đang chạy").
        const again = await this.replayIfSeen(cmd);
        if (again) return { reply: again };
        throw err(409, 'command_in_progress');
      }
      throw e;
    }
  }

  private async run(cmd: ParsedMssAdminCommand, user: Mapped): Promise<MssCommandReply> {
    if (cmd.command === 'order.status') {
      let r;
      try {
        r = await this.admin.changeOrderStatus({ id: user.id, role: user.role, staffPermissions: user.staffPermissions }, cmd.orderCode, cmd.status, cmd.note);
      } catch (e) {
        throw this.mapBusiness(e, 'transition_blocked', 'status_conflict');
      }
      await this.audit(cmd, user, r.order.id, r.changed);
      return { ok: true, command: cmd.command, order_code: cmd.orderCode, changed: r.changed, replayed: false, status: r.order.status };
    }
    if (cmd.command === 'order.confirm_payment') return this.runConfirmPayment(cmd, user);
    try {
      const r = await this.notes.save(user.id, cmd.orderCode, cmd.note, cmd.baseUpdatedAt);
      return { ok: true, command: cmd.command, order_code: cmd.orderCode, changed: r.changed, replayed: false, note_updated_at: r.staffNote?.updatedAt ?? null };
    } catch (e) {
      throw this.mapBusiness(e, 'note_closed', 'note_conflict');
    }
  }

  /**
   * Xác nhận đã nhận tiền (W337): đi qua AdminService.confirmOrderPayment như nút "Đã nhận tiền" của admin (markPaid atomic: hai lệnh
   * song song, dù khác khoá, chỉ một lật PAID, bên kia nhận already_paid). Lớp thêm của đường MSS: số tiền MSS nói phải BẰNG tổng đơn
   * (lệch 409), và đơn đã huỷ/trả bị từ chối (khoản hoàn tiền về muộn là việc của người ở Tubu).
   */
  private async runConfirmPayment(cmd: Extract<ParsedMssAdminCommand, { command: 'order.confirm_payment' }>, user: Mapped): Promise<MssCommandReply> {
    const order = await this.prisma.order.findUnique({ where: { code: cmd.orderCode }, select: { id: true, total: true, status: true } });
    if (!order) throw err(404, 'order_not_found');
    if (order.status === 'CANCELLED' || order.status === 'RETURNED') throw err(400, 'order_closed', 'Đơn đã huỷ/trả: ghi nhận tiền về muộn làm ở Tubu.');
    if (order.total !== cmd.amount) throw err(409, 'amount_mismatch', `Số tiền ${cmd.amount} khác tổng đơn ${order.total}.`);
    // Dấu vết ai bấm bên MSS nằm trong lịch sử đơn (order_status_history), cạnh mã GD.
    // Bỏ dấu phân cách và chữ "Mã GD" khỏi phần MSS gửi: không để chữ MSS giả một mã giao dịch trong lịch sử đơn.
    const clean = (v: string) => v.replace(/[·]|Mã\s*GD/gi, ' ').replace(/\s+/g, ' ').trim();
    const note = `Qua MSS (${clean(cmd.actor.mssUsername)}, khoá ${cmd.idempotencyKey})${cmd.note ? ` · ${clean(cmd.note)}` : ''}`.slice(0, 500);
    let r;
    try {
      r = await this.admin.confirmOrderPayment(user.id, cmd.orderCode, { amount: cmd.amount, ...(cmd.bankRef ? { bankRef: cmd.bankRef } : {}), note }, { byStaff: user.role !== 'ADMIN' });
    } catch (e) {
      throw this.mapBusiness(e, 'payment_blocked', 'payment_conflict');
    }
    // Đơn bị huỷ/trả đúng lúc đang xác nhận: Tubu đã ghi khoản hoàn tiền về muộn (một lần), người ở Tubu xử lý; MSS không được báo "đã nhận tiền".
    await this.audit(cmd, user, order.id, !r.alreadyPaid);
    if (r.latePayment) throw err(409, 'status_conflict', 'Đơn vừa bị huỷ/trả khi xác nhận tiền; xem mục Hoàn tiền khách ở Tubu.');
    return { ok: true, command: cmd.command, order_code: cmd.orderCode, changed: !r.alreadyPaid, replayed: false, payment_status: 'PAID', already_paid: r.alreadyPaid };
  }

  private mapBusiness(e: unknown, badRequestCode: string, conflictCode: string): unknown {
    if (e instanceof NotFoundException) return err(404, 'order_not_found');
    if (e instanceof ForbiddenException) return err(403, 'forbidden_for_staff', e.message);
    if (e instanceof ConflictException) {
      const r = e.getResponse() as { current?: { updatedAt?: string | null; note?: string | null } };
      // Ghi chú nội bộ trả về MSS cũng che số điện thoại như màn quản trị.
      const current = r?.current ? { updated_at: r.current.updatedAt ?? null, note: r.current.note ? maskVnPhonesInText(r.current.note) : null } : undefined;
      return err(409, conflictCode, e.message, current ? { current } : {});
    }
    if (e instanceof BadRequestException) return err(400, badRequestCode, e.message);
    return e;
  }

  private async audit(cmd: ParsedMssAdminCommand, user: Mapped, orderId: string, changed: boolean): Promise<void> {
    try {
      await this.prisma.adminAuditLog.create({
        data: {
          actorId: user.id,
          action: MSS_ADMIN_COMMAND_AUDIT_ACTION,
          targetType: 'ORDER',
          targetIds: [orderId],
          payload: { command: cmd.command, code: cmd.orderCode, changed, mssUserId: cmd.actor.mssUserId, mssUsername: cmd.actor.mssUsername, mssRole: cmd.actor.mssRole, key: cmd.idempotencyKey },
        },
      });
    } catch (e) {
      this.logger.error(`Không ghi được audit lệnh MSS ${cmd.command} đơn ${cmd.orderCode}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async finish(id: string, httpStatus: number, result: unknown): Promise<void> {
    await this.prisma.mssAdminCommand.updateMany({
      where: { id, state: 'PENDING' },
      data: { state: 'DONE', httpStatus, resultJson: result as Prisma.InputJsonValue },
    });
  }

  private async release(id: string, key: string): Promise<void> {
    try {
      await this.prisma.mssAdminCommand.deleteMany({ where: { id, state: 'PENDING' } });
    } catch (e) {
      this.logger.error(`Không nhả được khoá lệnh MSS ${key}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
