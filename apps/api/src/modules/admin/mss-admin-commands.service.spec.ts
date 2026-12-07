import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { parseMssAdminCommand } from './mss-admin-command.parse';
import { MSS_COMMAND_PENDING_STALE_MS, MssAdminCommandsService } from './mss-admin-commands.service';

const TS = 1_764_900_000;
const KEY = 'k_0123456789abcdef';
const actor = { mss_user_id: 'u1', mss_username: 'lan', mss_role: 'SALE', tubu_user_id: 'tubu-u1' };
const statusBody = (params: Record<string, unknown> = { status: 'PACKED' }, over: Record<string, unknown> = {}) => ({ command: 'order.status', order_code: 'TUBU2026111912345', idempotency_key: KEY, actor, issued_at: TS, params, ...over });
const noteBody = (params: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ command: 'order.staff_note', order_code: 'TUBU2026111912345', idempotency_key: KEY, actor, issued_at: TS, params, ...over });
const status = (params?: Record<string, unknown>, over?: Record<string, unknown>) => parseMssAdminCommand('order.status', statusBody(params, over), String(TS));
const payBody = (params: Record<string, unknown> = { amount: 250000 }, over: Record<string, unknown> = {}) => ({ command: 'order.confirm_payment', order_code: 'TUBU2026111912345', idempotency_key: KEY, actor, issued_at: TS, params, ...over });
const pay = (params?: Record<string, unknown>, over?: Record<string, unknown>) => parseMssAdminCommand('order.confirm_payment', payBody(params, over), String(TS));
const staffNote = (params: Record<string, unknown>, over?: Record<string, unknown>) => parseMssAdminCommand('order.staff_note', noteBody(params, over), String(TS));

interface Row { id: string; idempotencyKey: string; bodySha256: string; state: string; httpStatus: number | null; resultJson: unknown; updatedAt: Date }

function setup(opts: { actors?: unknown; payFlag?: unknown; flag?: unknown; user?: Record<string, unknown> | null; rows?: Row[] } = {}) {
  const rows: Row[] = opts.rows ?? [];
  const user = opts.user === undefined ? { id: 'tubu-u1', role: 'STAFF', isBlocked: false, mergedIntoId: null, staffPermissions: ['CSKH'] } : opts.user;
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    order: { findUnique: jest.fn().mockResolvedValue({ id: 'o1', total: 250000, status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID' }) },
    orderStatusHistory: { findFirst: jest.fn().mockResolvedValue(null) },
    orderStaffNote: { findUnique: jest.fn().mockResolvedValue({ updatedAt: new Date('2026-12-05T01:00:00.000Z') }) },
    adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
    mssAdminCommand: {
      findUnique: jest.fn(async ({ where }: { where: { idempotencyKey: string } }) => rows.find((r) => r.idempotencyKey === where.idempotencyKey) ?? null),
      create: jest.fn(async ({ data }: { data: { idempotencyKey: string; bodySha256: string } }) => {
        if (rows.some((r) => r.idempotencyKey === data.idempotencyKey)) throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
        const id = `row${rows.length + 1}-${data.idempotencyKey}`;
        rows.push({ id, idempotencyKey: data.idempotencyKey, bodySha256: data.bodySha256, state: 'PENDING', httpStatus: null, resultJson: null, updatedAt: new Date() });
        return { id };
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const r = rows.find((x) => x.id === where.id);
        if (r) Object.assign(r, data, { updatedAt: new Date() });
        return { count: r ? 1 : 0 };
      }),
      deleteMany: jest.fn(async ({ where }: { where: { id?: string; idempotencyKey?: string; state?: string } }) => {
        const i = rows.findIndex((x) => (!where.id || x.id === where.id) && (!where.idempotencyKey || x.idempotencyKey === where.idempotencyKey) && (!where.state || x.state === where.state));
        if (i >= 0) rows.splice(i, 1);
        return { count: i >= 0 ? 1 : 0 };
      }),
    },
  };
  const actors = opts.actors === undefined ? ['tubu-u1'] : opts.actors;
  const config = { get: jest.fn(async (key: string, fb: unknown) => (key === 'mss.admin_commands_enabled' ? (opts.flag === undefined ? true : opts.flag) : key === 'mss.admin_command_actors' ? actors : key === 'mss.admin_commands_payment_enabled' ? (opts.payFlag === undefined ? true : opts.payFlag) : fb)) };
  const admin = {
    changeOrderStatus: jest.fn().mockResolvedValue({ order: { id: 'o1', status: 'PACKED' }, changed: true }),
    confirmOrderPayment: jest.fn().mockResolvedValue({ ok: true, alreadyPaid: false, latePayment: false }),
  };
  const notes = { save: jest.fn().mockResolvedValue({ changed: true, staffNote: { updatedAt: '2026-12-05T02:00:00.000Z' } }) };
  const svc = new MssAdminCommandsService(prisma as never, config as never, admin as never, notes as never);
  return { svc, prisma, config, admin, notes, rows };
}

const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(HttpException);
    const h = e as HttpException;
    return { status: h.getStatus(), error: (h.getResponse() as { error: string }).error };
  }
  throw new Error('expected failure');
};

describe('MssAdminCommandsService', () => {
  it('cờ tắt: 403 commands_disabled, không đụng DB, không chạy', async () => {
    const t = setup({ flag: false });
    expect(await fail(t.svc.execute(status()))).toEqual({ status: 403, error: 'commands_disabled' });
    expect(t.prisma.user.findUnique).not.toHaveBeenCalled();
    expect(t.admin.changeOrderStatus).not.toHaveBeenCalled();
  });

  it('cờ không phải true đúng nghĩa (chuỗi "true"): vẫn tắt', async () => {
    const t = setup({ flag: 'true' });
    expect((await fail(t.svc.execute(status()))).error).toBe('commands_disabled');
  });

  it('order.status: gọi changeOrderStatus dưới tài khoản đã ánh xạ, lưu kết quả, ghi audit', async () => {
    const t = setup();
    const r = await t.svc.execute(status({ status: 'PACKED', note: 'đã gói' }));
    expect(r).toEqual({ ok: true, command: 'order.status', order_code: 'TUBU2026111912345', changed: true, replayed: false, status: 'PACKED' });
    expect(t.admin.changeOrderStatus).toHaveBeenCalledWith({ id: 'tubu-u1', role: 'STAFF', staffPermissions: ['CSKH'] }, 'TUBU2026111912345', 'PACKED', 'đã gói');
    expect(t.rows[0]).toMatchObject({ state: 'DONE', httpStatus: 200 });
    expect(t.prisma.adminAuditLog.create.mock.calls[0][0].data).toMatchObject({ actorId: 'tubu-u1', action: 'MSS_ADMIN_COMMAND', targetIds: ['o1'] });
  });

  it('gửi lại cùng khoá + cùng thân: trả kết quả cũ replayed:true, KHÔNG chạy lần hai (kể cả issued_at khác)', async () => {
    const t = setup();
    await t.svc.execute(status());
    const again = parseMssAdminCommand('order.status', statusBody({ status: 'PACKED' }, { issued_at: TS + 60 }), String(TS + 60));
    const r = await t.svc.execute(again);
    expect(r).toMatchObject({ ok: true, changed: true, replayed: true, status: 'PACKED' });
    expect(t.admin.changeOrderStatus).toHaveBeenCalledTimes(1);
  });

  it('cùng khoá, thân khác: 409 idempotency_conflict, không chạy', async () => {
    const t = setup();
    await t.svc.execute(status());
    expect(await fail(t.svc.execute(status({ status: 'SHIPPING' })))).toEqual({ status: 409, error: 'idempotency_conflict' });
    expect(t.admin.changeOrderStatus).toHaveBeenCalledTimes(1);
  });

  it('lỗi nghiệp vụ được lưu: gửi lại trả đúng mã cũ, không chạy lại', async () => {
    const t = setup();
    t.admin.changeOrderStatus.mockRejectedValue(new BadRequestException('Đơn đã giao'));
    expect(await fail(t.svc.execute(status()))).toEqual({ status: 400, error: 'transition_blocked' });
    expect(t.rows[0]).toMatchObject({ state: 'DONE', httpStatus: 400 });
    expect(await fail(t.svc.execute(status()))).toEqual({ status: 400, error: 'transition_blocked' });
    expect(t.admin.changeOrderStatus).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['NotFound', new NotFoundException('x'), 404, 'order_not_found'],
    ['Forbidden', new ForbiddenException('x'), 403, 'forbidden_for_staff'],
  ])('ánh xạ %s từ changeOrderStatus', async (_n, e, st, code) => {
    const t = setup();
    t.admin.changeOrderStatus.mockRejectedValue(e);
    expect(await fail(t.svc.execute(status()))).toEqual({ status: st, error: code });
  });

  it('lỗi hạ tầng (5xx/không rõ): nhả khoá để thử lại được', async () => {
    const t = setup();
    t.admin.changeOrderStatus.mockRejectedValueOnce(new Error('db down'));
    await expect(t.svc.execute(status())).rejects.toThrow('db down');
    expect(t.rows).toHaveLength(0);
    expect((await t.svc.execute(status())).replayed).toBe(false);
    expect(t.admin.changeOrderStatus).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['không có tài khoản', null],
    ['bị khoá', { id: 'tubu-u1', role: 'STAFF', isBlocked: true, staffPermissions: ['CSKH'] }],
    ['vai khách hàng', { id: 'tubu-u1', role: 'CUSTOMER', isBlocked: false, staffPermissions: [] }],
  ])('tài khoản %s: 403 staff_not_mapped, không lưu khoá', async (_n, user) => {
    const t = setup({ user });
    expect(await fail(t.svc.execute(status()))).toEqual({ status: 403, error: 'staff_not_mapped' });
    expect(t.rows).toHaveLength(0);
    expect(t.admin.changeOrderStatus).not.toHaveBeenCalled();
  });

  it('tài khoản đã gộp (mergedIntoId): 403 staff_not_mapped', async () => {
    const t = setup({ user: { id: 'tubu-u1', role: 'ADMIN', isBlocked: false, mergedIntoId: 'other', staffPermissions: [] } });
    expect(await fail(t.svc.execute(status()))).toEqual({ status: 403, error: 'staff_not_mapped' });
  });

  it('đơn bị webhook đổi trạng thái giữa chừng (Conflict): 409 status_conflict, không dùng mã ghi chú', async () => {
    const t = setup();
    t.admin.changeOrderStatus.mockRejectedValue(new ConflictException('đơn vừa đổi'));
    expect(await fail(t.svc.execute(status()))).toEqual({ status: 409, error: 'status_conflict' });
  });

  it('việc đã commit mà lưu kết quả lỗi: không nhả khoá, trả kết quả, lần gửi lại không chạy lại sau khi hết hạn chờ', async () => {
    const t = setup();
    t.prisma.mssAdminCommand.updateMany.mockRejectedValueOnce(new Error('db hiccup'));
    expect((await t.svc.execute(status())).ok).toBe(true);
    expect(t.rows).toHaveLength(1);
    expect(await fail(t.svc.execute(status()))).toEqual({ status: 409, error: 'command_in_progress' });
    expect(t.admin.changeOrderStatus).toHaveBeenCalledTimes(1);
  });

  it('STAFF không quyền CSKH/KHO: 403 forbidden_for_staff', async () => {
    const t = setup({ user: { id: 'tubu-u1', role: 'STAFF', isBlocked: false, staffPermissions: [] } });
    expect(await fail(t.svc.execute(status()))).toEqual({ status: 403, error: 'forbidden_for_staff' });
    expect(t.rows).toHaveLength(0);
  });

  it('ghi chú: KHO không đủ quyền (cần CSKH) nhưng đổi trạng thái thì được', async () => {
    const t = setup({ user: { id: 'tubu-u1', role: 'STAFF', isBlocked: false, staffPermissions: ['KHO'] } });
    expect(await fail(t.svc.execute(staffNote({ note: 'x', base_updated_at: null })))).toEqual({ status: 403, error: 'forbidden_for_staff' });
    expect((await t.svc.execute(status())).ok).toBe(true);
  });

  it('ADMIN làm được cả hai lệnh', async () => {
    const t = setup({ user: { id: 'tubu-u1', role: 'ADMIN', isBlocked: false, staffPermissions: [] } });
    expect((await t.svc.execute(status())).ok).toBe(true);
    expect((await t.svc.execute(staffNote({ note: 'x', base_updated_at: null }, { idempotency_key: 'k_other_0123456789' }))).ok).toBe(true);
  });

  it('staff_note có base_updated_at: truyền nguyên mốc cho OrderStaffNoteService', async () => {
    const t = setup();
    const r = await t.svc.execute(staffNote({ note: 'gọi trước', base_updated_at: '2026-12-05T01:00:00.000Z' }));
    expect(t.notes.save).toHaveBeenCalledWith('tubu-u1', 'TUBU2026111912345', 'gọi trước', '2026-12-05T01:00:00.000Z');
    expect(r).toEqual({ ok: true, command: 'order.staff_note', order_code: 'TUBU2026111912345', changed: true, replayed: false, note_updated_at: '2026-12-05T02:00:00.000Z' });
  });

  it.each([
    ['rỗng', []],
    ['không phải mảng', 'tubu-u1'],
    ['không có id này', ['other-user']],
  ])('allowlist %s: 403 actor_not_allowed, không đọc DB, không lưu khoá, không chạy', async (_n, actors) => {
    const t = setup({ actors });
    expect(await fail(t.svc.execute(status()))).toEqual({ status: 403, error: 'actor_not_allowed' });
    expect(t.prisma.user.findUnique).not.toHaveBeenCalled();
    expect(t.rows).toHaveLength(0);
    expect(t.admin.changeOrderStatus).not.toHaveBeenCalled();
  });

  it('allowlist chặn cả ghi chú và cả lệnh gửi lại đã có kết quả (gỡ id khỏi danh sách có hiệu lực ngay)', async () => {
    const t = setup();
    await t.svc.execute(status());
    (t.config.get as jest.Mock).mockImplementation(async (key: string, fb: unknown) => (key === 'mss.admin_commands_enabled' ? true : key === 'mss.admin_command_actors' ? [] : fb));
    expect((await fail(t.svc.execute(status()))).error).toBe('actor_not_allowed');
    expect((await fail(t.svc.execute(staffNote({ note: 'x', base_updated_at: null }, { idempotency_key: 'k_other_0123456789' })))).error).toBe('actor_not_allowed');
  });

  it('staff_note mốc lệch: 409 note_conflict', async () => {
    const t = setup();
    t.notes.save.mockRejectedValue(new ConflictException('vừa được người khác sửa'));
    expect(await fail(t.svc.execute(staffNote({ note: 'x', base_updated_at: null })))).toEqual({ status: 409, error: 'note_conflict' });
  });

  it('staff_note 409: thân lỗi mang current.updated_at và chữ ghi chú đã che số điện thoại, để MSS tải lại rồi gửi khoá mới', async () => {
    const t = setup();
    t.notes.save.mockRejectedValue(new ConflictException({ message: 'vừa được người khác sửa. Tải lại', current: { updatedAt: '2026-12-05T01:00:00.000Z', note: 'gọi 0912345678 trước' } }));
    const e = await t.svc.execute(staffNote({ note: 'x', base_updated_at: null })).catch((x) => x);
    expect((e as HttpException).getStatus()).toBe(409);
    const body = (e as HttpException).getResponse() as { error: string; current: { updated_at: string; note: string } };
    expect(body.error).toBe('note_conflict');
    expect(body.current.updated_at).toBe('2026-12-05T01:00:00.000Z');
    expect(body.current.note).not.toContain('0912345678');
    expect(body.current.note).toContain('gọi');
  });

  describe('lỗi hạ tầng SAU khi đã commit', () => {
    it('confirm_payment đã lật PAID (lịch sử đơn có khoá lệnh này) rồi lỗi: không nhả khoá, trả changed:true, audit changed:true', async () => {
      const t = setup({ user: { id: 'tubu-u1', role: 'STAFF', isBlocked: false, mergedIntoId: null, staffPermissions: ['KE_TOAN'] } });
      t.admin.confirmOrderPayment.mockRejectedValue(new Error('db blip sau commit'));
      t.prisma.order.findUnique.mockResolvedValue({ id: 'o1', total: 250000, status: 'CONFIRMED', paymentStatus: 'PAID' });
      t.prisma.orderStatusHistory.findFirst.mockResolvedValue({ id: 'h1' });
      const r = await t.svc.execute(pay());
      expect(r).toMatchObject({ ok: true, changed: true, already_paid: false, payment_status: 'PAID', replayed: false });
      expect(t.rows[0]).toMatchObject({ state: 'DONE', httpStatus: 200 });
      expect(t.prisma.adminAuditLog.create.mock.calls.at(-1)![0].data.payload).toMatchObject({ command: 'order.confirm_payment', changed: true });
      expect(t.prisma.orderStatusHistory.findFirst.mock.calls[0][0].where).toMatchObject({ orderId: 'o1', note: { contains: `khoá ${KEY})` } });
    });

    it('confirm_payment lỗi mà chưa thấy dấu vết đã ghi: nhả khoá và ném lại lỗi (MSS gửi lại, như trước)', async () => {
      const t = setup({ user: { id: 'tubu-u1', role: 'STAFF', isBlocked: false, mergedIntoId: null, staffPermissions: ['KE_TOAN'] } });
      t.admin.confirmOrderPayment.mockRejectedValue(new Error('db down'));
      t.prisma.orderStatusHistory.findFirst.mockResolvedValue(null);
      await expect(t.svc.execute(pay())).rejects.toThrow('db down');
      expect(t.rows).toHaveLength(0);
    });

    it('order.status đã đổi sang trạng thái đích (có dòng lịch sử mới của người này) rồi lỗi: trả changed:true, audit changed:true', async () => {
      const t = setup();
      t.admin.changeOrderStatus.mockRejectedValue(new Error('db blip'));
      let n = 0;
      t.prisma.order.findUnique.mockImplementation(async () => ({ id: 'o1', total: 250000, status: n++ === 0 ? 'CONFIRMED' : 'PACKED', paymentStatus: 'UNPAID' }));
      t.prisma.orderStatusHistory.findFirst.mockResolvedValue({ id: 'h2' });
      const r = await t.svc.execute(status({ status: 'PACKED' }));
      expect(r).toMatchObject({ ok: true, changed: true, status: 'PACKED' });
      expect(t.rows[0]).toMatchObject({ state: 'DONE', httpStatus: 200 });
      expect(t.prisma.adminAuditLog.create.mock.calls.at(-1)![0].data.payload).toMatchObject({ changed: true });
      expect(t.prisma.orderStatusHistory.findFirst.mock.calls[0][0].where).toMatchObject({ orderId: 'o1', toStatus: 'PACKED', actorId: 'tubu-u1' });
    });

    const MSS_KEY = 'mss-cmd-0123456789abcdef0123456789abcdef';
    const acc = { id: 'tubu-u1', role: 'STAFF', isBlocked: false, mergedIntoId: null, staffPermissions: ['KE_TOAN'] };

    it('khoá thật của MSS (mss-cmd-…) chung tiền tố: đơn PAID do LỆNH KHÁC lật thì lệnh này KHÔNG được nhận công (tra cả khoá có ngoặc đóng)', async () => {
      const t = setup({ user: acc });
      t.admin.confirmOrderPayment.mockRejectedValue(new Error('db blip'));
      t.prisma.order.findUnique.mockResolvedValue({ id: 'o1', total: 250000, status: 'CONFIRMED', paymentStatus: 'PAID' });
      t.prisma.orderStatusHistory.findFirst.mockImplementation(async ({ where }: { where: { note: { contains: string } } }) => (where.note.contains === 'khoá mss-cmd-AAAA)' ? { id: 'h-other' } : null));
      await expect(t.svc.execute(pay({ amount: 250000 }, { idempotency_key: MSS_KEY }))).rejects.toThrow('db blip');
      expect(t.prisma.orderStatusHistory.findFirst.mock.calls[0][0].where.note.contains).toBe(`khoá ${MSS_KEY})`);
      expect(t.rows).toHaveLength(0);
      expect(t.prisma.adminAuditLog.create).not.toHaveBeenCalled();
    });

    it('confirm_payment: dòng ghi chú gửi cho markPaid mang cả khoá', async () => {
      const t = setup({ user: acc });
      await t.svc.execute(pay({ amount: 250000 }, { idempotency_key: MSS_KEY }));
      expect(t.admin.confirmOrderPayment.mock.calls[0][2].note).toContain(`khoá ${MSS_KEY})`);
    });

    it('PAID mà không có dòng lịch sử mang khoá: nhả khoá (kiểm cả đường tra lịch sử)', async () => {
      const t = setup({ user: acc });
      t.admin.confirmOrderPayment.mockRejectedValue(new Error('db blip'));
      t.prisma.order.findUnique.mockResolvedValue({ id: 'o1', total: 250000, status: 'CONFIRMED', paymentStatus: 'PAID' });
      t.prisma.orderStatusHistory.findFirst.mockResolvedValue(null);
      await expect(t.svc.execute(pay())).rejects.toThrow('db blip');
      expect(t.prisma.orderStatusHistory.findFirst).toHaveBeenCalledTimes(1);
      expect(t.rows).toHaveLength(0);
    });

    it('order.status: đơn đã ở trạng thái đích TRƯỚC lệnh (không có gì để đổi) thì lỗi sau đó không được nhận công; dòng lịch sử phải tạo từ lúc bắt đầu', async () => {
      const t = setup();
      t.admin.changeOrderStatus.mockRejectedValue(new Error('db blip'));
      t.prisma.order.findUnique.mockResolvedValue({ id: 'o1', total: 250000, status: 'PACKED', paymentStatus: 'UNPAID' });
      t.prisma.orderStatusHistory.findFirst.mockResolvedValue({ id: 'h-old' });
      await expect(t.svc.execute(status({ status: 'PACKED' }))).rejects.toThrow('db blip');
      expect(t.rows).toHaveLength(0);
      const u = setup();
      u.admin.changeOrderStatus.mockRejectedValue(new Error('db blip'));
      let calls = 0;
      u.prisma.order.findUnique.mockImplementation(async () => ({ id: 'o1', total: 250000, status: calls++ === 0 ? 'CONFIRMED' : 'PACKED', paymentStatus: 'UNPAID' }));
      u.prisma.orderStatusHistory.findFirst.mockResolvedValue({ id: 'h-new' });
      const before = Date.now();
      await u.svc.execute(status({ status: 'PACKED' }));
      const gte = (u.prisma.orderStatusHistory.findFirst.mock.calls[0][0].where.createdAt as { gte: Date }).gte;
      expect(gte.getTime()).toBeGreaterThanOrEqual(before - 1000);
    });

    it('order.status lỗi mà đơn chưa ở trạng thái đích: nhả khoá như trước; staff_note không có đường khôi phục', async () => {
      const t = setup();
      t.admin.changeOrderStatus.mockRejectedValue(new Error('db down'));
      await expect(t.svc.execute(status({ status: 'PACKED' }))).rejects.toThrow('db down');
      expect(t.rows).toHaveLength(0);
      const n = setup();
      n.notes.save.mockRejectedValue(new Error('db down'));
      await expect(n.svc.execute(staffNote({ note: 'x', base_updated_at: null }))).rejects.toThrow('db down');
      expect(n.rows).toHaveLength(0);
    });
  });

  it('khoá đang PENDING còn mới: 409 command_in_progress, không chạy', async () => {
    const cmd = status();
    const t = setup({ rows: [{ id: 'old', idempotencyKey: KEY, bodySha256: cmd.bodySha256, state: 'PENDING', httpStatus: null, resultJson: null, updatedAt: new Date() }] });
    expect(await fail(t.svc.execute(cmd))).toEqual({ status: 409, error: 'command_in_progress' });
    expect(t.admin.changeOrderStatus).not.toHaveBeenCalled();
  });

  it('khoá PENDING đã quá hạn: nhận tiếp và chạy', async () => {
    const cmd = status();
    const t = setup({ rows: [{ id: 'old', idempotencyKey: KEY, bodySha256: cmd.bodySha256, state: 'PENDING', httpStatus: null, resultJson: null, updatedAt: new Date(Date.now() - MSS_COMMAND_PENDING_STALE_MS - 1000) }] });
    expect((await t.svc.execute(cmd)).replayed).toBe(false);
    expect(t.admin.changeOrderStatus).toHaveBeenCalledTimes(1);
  });

  it('hai lệnh cùng khoá chạy song song: chỉ một chạy, bên kia 409 command_in_progress', async () => {
    const t = setup();
    let release!: () => void;
    t.admin.changeOrderStatus.mockImplementation(() => new Promise((res) => { release = () => res({ order: { id: 'o1', status: 'PACKED' }, changed: true }); }));
    const first = t.svc.execute(status());
    await new Promise((r) => setImmediate(r));
    expect(await fail(t.svc.execute(status()))).toEqual({ status: 409, error: 'command_in_progress' });
    release();
    expect((await first).ok).toBe(true);
    expect(t.admin.changeOrderStatus).toHaveBeenCalledTimes(1);
  });

  describe('order.confirm_payment (W337, chạm tiền)', () => {
    const acct = (role: string, perms: string[]) => ({ id: 'tubu-u1', role, isBlocked: false, mergedIntoId: null, staffPermissions: perms });

    it.each([[false], [undefined], ['true'], [1]])('cờ thanh toán %p (cờ chung bật): 403 payment_commands_disabled, không đọc DB, không chạm tiền', async (payFlag) => {
      const t = setup({ user: acct('ADMIN', []), payFlag: payFlag === undefined ? null : payFlag });
      expect(await fail(t.svc.execute(pay()))).toEqual({ status: 403, error: 'payment_commands_disabled' });
      expect(t.prisma.user.findUnique).not.toHaveBeenCalled();
      expect(t.rows).toHaveLength(0);
      expect(t.admin.confirmOrderPayment).not.toHaveBeenCalled();
    });

    it('cờ chung tắt, cờ thanh toán bật: vẫn 403 commands_disabled', async () => {
      const t = setup({ user: acct('ADMIN', []), flag: false, payFlag: true });
      expect((await fail(t.svc.execute(pay()))).error).toBe('commands_disabled');
    });

    it('cờ thanh toán tắt không ảnh hưởng đổi trạng thái và ghi chú', async () => {
      const t = setup({ user: acct('ADMIN', []), payFlag: false });
      expect((await t.svc.execute(status())).ok).toBe(true);
      expect((await t.svc.execute(staffNote({ note: 'x', base_updated_at: null }, { idempotency_key: 'k_other_0123456789' }))).ok).toBe(true);
    });

    it('ADMIN: số tiền khớp tổng đơn → confirmOrderPayment (byStaff false) kèm dấu vết MSS trong ghi chú, trả PAID', async () => {
      const t = setup({ user: acct('ADMIN', []) });
      const r = await t.svc.execute(pay({ amount: 250000, bank_ref: 'FT1', note: 'sao kê 5/12' }));
      expect(r).toEqual({ ok: true, command: 'order.confirm_payment', order_code: 'TUBU2026111912345', changed: true, replayed: false, payment_status: 'PAID', already_paid: false });
      const [adminId, code, dto, opts] = t.admin.confirmOrderPayment.mock.calls[0];
      expect([adminId, code, opts]).toEqual(['tubu-u1', 'TUBU2026111912345', { byStaff: false }]);
      expect(dto).toMatchObject({ amount: 250000, bankRef: 'FT1' });
      expect(dto.note).toBe('Qua MSS (lan, khoá k_0123456789abcdef) · sao kê 5/12');
    });

    it('KE_TOAN: được, byStaff true', async () => {
      const t = setup({ user: acct('STAFF', ['KE_TOAN']) });
      expect((await t.svc.execute(pay())).ok).toBe(true);
      expect(t.admin.confirmOrderPayment.mock.calls[0][3]).toEqual({ byStaff: true });
    });

    it.each([['CSKH'], ['KHO'], ['MARKETING']])('STAFF chỉ có %s: 403 forbidden_for_staff, không lưu khoá, không chạm tiền', async (perm) => {
      const t = setup({ user: acct('STAFF', [perm]) });
      expect(await fail(t.svc.execute(pay()))).toEqual({ status: 403, error: 'forbidden_for_staff' });
      expect(t.rows).toHaveLength(0);
      expect(t.admin.confirmOrderPayment).not.toHaveBeenCalled();
    });

    it('allowlist rỗng: 403 actor_not_allowed, không chạm tiền', async () => {
      const t = setup({ user: acct('ADMIN', []), actors: [] });
      expect((await fail(t.svc.execute(pay()))).error).toBe('actor_not_allowed');
      expect(t.admin.confirmOrderPayment).not.toHaveBeenCalled();
    });

    it.each([[249999], [250001]])('số tiền %i lệch tổng đơn 250000: 409 amount_mismatch, KHÔNG gọi confirmOrderPayment, kết quả được lưu', async (amount) => {
      const t = setup({ user: acct('ADMIN', []) });
      expect(await fail(t.svc.execute(pay({ amount })))).toEqual({ status: 409, error: 'amount_mismatch' });
      expect(t.admin.confirmOrderPayment).not.toHaveBeenCalled();
      expect(t.rows[0]).toMatchObject({ state: 'DONE', httpStatus: 409 });
    });

    it.each([['CANCELLED'], ['RETURNED']])('đơn %s: 400 order_closed, không ghi tiền về muộn', async (st) => {
      const t = setup({ user: acct('ADMIN', []) });
      t.prisma.order.findUnique.mockResolvedValue({ id: 'o1', total: 250000, status: st });
      expect(await fail(t.svc.execute(pay()))).toEqual({ status: 400, error: 'order_closed' });
      expect(t.admin.confirmOrderPayment).not.toHaveBeenCalled();
    });

    it('đơn không có: 404 order_not_found', async () => {
      const t = setup({ user: acct('ADMIN', []) });
      t.prisma.order.findUnique.mockResolvedValue(null);
      expect((await fail(t.svc.execute(pay()))).error).toBe('order_not_found');
    });

    it('hai lệnh song song KHÁC khoá, cùng đơn: một lật PAID (changed true), bên kia already_paid (changed false)', async () => {
      const t = setup({ user: acct('ADMIN', []) });
      t.admin.confirmOrderPayment.mockResolvedValueOnce({ ok: true, alreadyPaid: false, latePayment: false }).mockResolvedValueOnce({ ok: true, alreadyPaid: true, latePayment: false });
      const [a, b] = await Promise.all([t.svc.execute(pay()), t.svc.execute(pay({ amount: 250000 }, { idempotency_key: 'k_second_0123456789' }))]);
      expect([a.changed, b.changed].sort()).toEqual([false, true]);
      expect([a.already_paid, b.already_paid].sort()).toEqual([false, true]);
    });

    it('hai lệnh song song CÙNG khoá: chỉ một chạy confirmOrderPayment', async () => {
      const t = setup({ user: acct('ADMIN', []) });
      let release!: () => void;
      t.admin.confirmOrderPayment.mockImplementation(() => new Promise((res) => { release = () => res({ ok: true, alreadyPaid: false, latePayment: false }); }));
      const first = t.svc.execute(pay());
      await new Promise((r) => setImmediate(r));
      expect((await fail(t.svc.execute(pay()))).error).toBe('command_in_progress');
      release();
      expect((await first).changed).toBe(true);
      expect(t.admin.confirmOrderPayment).toHaveBeenCalledTimes(1);
    });

    it('gửi lại cùng khoá sau khi xong: replayed:true, không chạy lại; cùng khoá khác số tiền: 409 idempotency_conflict', async () => {
      const t = setup({ user: acct('ADMIN', []) });
      await t.svc.execute(pay());
      expect(await t.svc.execute(pay())).toMatchObject({ replayed: true, payment_status: 'PAID' });
      expect((await fail(t.svc.execute(pay({ amount: 100 })))).error).toBe('idempotency_conflict');
      expect(t.admin.confirmOrderPayment).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['BadRequest (đơn đại lý/COD…)', new BadRequestException('đơn COD'), 400, 'payment_blocked'],
      ['Forbidden (tự bấm đơn của mình)', new ForbiddenException('đơn của chính mình'), 403, 'forbidden_for_staff'],
      ['NotFound', new NotFoundException('x'), 404, 'order_not_found'],
    ])('ánh xạ lỗi %s', async (_n, e, st, code) => {
      const t = setup({ user: acct('ADMIN', []) });
      t.admin.confirmOrderPayment.mockRejectedValue(e);
      expect(await fail(t.svc.execute(pay()))).toEqual({ status: st, error: code });
    });

    it('đơn bị huỷ đúng lúc xác nhận (latePayment): 409 status_conflict, không báo PAID', async () => {
      const t = setup({ user: acct('ADMIN', []) });
      t.admin.confirmOrderPayment.mockResolvedValue({ ok: true, alreadyPaid: false, latePayment: true });
      expect(await fail(t.svc.execute(pay()))).toEqual({ status: 409, error: 'status_conflict' });
      expect(t.prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
    });

    it('mã GD đã dùng (Conflict): 409 payment_conflict, không phải status_conflict', async () => {
      const t = setup({ user: acct('ADMIN', []) });
      t.admin.confirmOrderPayment.mockRejectedValue(new ConflictException('mã GD đã dùng'));
      expect(await fail(t.svc.execute(pay()))).toEqual({ status: 409, error: 'payment_conflict' });
    });

    it('chữ MSS không giả được mã giao dịch hay dấu phân cách trong ghi chú lịch sử', async () => {
      const t = setup({ user: acct('ADMIN', []) });
      await t.svc.execute(pay({ amount: 250000, note: 'x · Mã GD FT999' }, { actor: { ...actor, mss_username: 'a) · Mã GD FT1 · (b' } }));
      const note = t.admin.confirmOrderPayment.mock.calls[0][2].note as string;
      expect(note).not.toMatch(/Mã\s*GD/i);
      expect(note.split('·')).toHaveLength(2);
    });

    it('lỗi hạ tầng: nhả khoá (markPaid atomic nên gửi lại an toàn)', async () => {
      const t = setup({ user: acct('ADMIN', []) });
      t.admin.confirmOrderPayment.mockRejectedValueOnce(new Error('db down'));
      await expect(t.svc.execute(pay())).rejects.toThrow('db down');
      expect(t.rows).toHaveLength(0);
    });

    it('ghi audit MSS_ADMIN_COMMAND cho lệnh tiền', async () => {
      const t = setup({ user: acct('ADMIN', []) });
      await t.svc.execute(pay());
      expect(t.prisma.adminAuditLog.create.mock.calls[0][0].data).toMatchObject({ action: 'MSS_ADMIN_COMMAND', targetIds: ['o1'], payload: expect.objectContaining({ command: 'order.confirm_payment', mssUsername: 'lan' }) });
    });
  });
});
