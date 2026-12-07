import 'reflect-metadata';
import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { STAFF_PERMISSIONS_KEY } from '../../common/staff-permissions';
import { OrderStaffNoteController, SaveOrderStaffNoteDto } from './order-staff-note.controller';
import { ORDER_STAFF_NOTE_AUDIT_ACTION, OrderStaffNoteService } from './order-staff-note.service';

const T0 = new Date('2026-11-28T14:00:00.000Z');
const T1 = new Date('2026-11-28T14:05:00.000Z');

function setup(
  opts: { status?: string; txStatus?: string; current?: { note: string; updatedAt: Date; updatedById: string } | null; order?: null; config?: unknown; queue?: unknown } = {},
) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([{ status: opts.txStatus ?? opts.status ?? 'CONFIRMED' }]),
    orderStaffNote: {
      findUnique: jest.fn().mockResolvedValue(opts.current ?? null),
      upsert: jest.fn().mockImplementation(({ create }: { create: { note: string; updatedById: string } }) => Promise.resolve({ note: create.note, updatedAt: T1, updatedById: create.updatedById })),
      delete: jest.fn().mockResolvedValue({}),
    },
    adminAuditLog: { create: jest.fn().mockResolvedValue({ id: 'log1' }) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'cskh1', fullName: 'Lan CSKH' }]) },
  };
  const prisma = {
    order: { findFirst: jest.fn().mockResolvedValue(opts.order === null ? null : { id: 'o1', code: 'TB1', status: opts.status ?? 'CONFIRMED' }) },
    $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  return { svc: new OrderStaffNoteService(prisma as never, opts.config as never, opts.queue as never), prisma, tx };
}

describe('OrderStaffNoteService — ghi chú nội bộ cho kho (w51-01)', () => {
  it('lưu ghi chú mới: upsert + một dòng audit chữ cũ/mới, trả tên người lưu', async () => {
    const { svc, tx } = setup();
    const r = await svc.save('cskh1', 'TB1', 'Gọi khách trước khi giao', null);
    expect(r).toEqual({
      orderId: 'o1',
      code: 'TB1',
      changed: true,
      staffNote: { note: 'Gọi khách trước khi giao', updatedAt: T1.toISOString(), updatedById: 'cskh1', updatedByName: 'Lan CSKH' },
    });
    expect(tx.adminAuditLog.create).toHaveBeenCalledWith({
      data: {
        actorId: 'cskh1',
        action: ORDER_STAFF_NOTE_AUDIT_ACTION,
        targetType: 'ORDER',
        targetIds: ['o1'],
        payload: { code: 'TB1', status: 'CONFIRMED', before: null, after: 'Gọi khách trước khi giao' },
      },
    });
  });

  it('mốc người sửa đang thấy đã cũ: 409, không ghi gì', async () => {
    const { svc, tx } = setup({ current: { note: 'Bản của người khác', updatedAt: T1, updatedById: 'a2' } });
    await expect(svc.save('cskh1', 'TB1', 'Bản của tôi', T0.toISOString())).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.save('cskh1', 'TB1', 'Bản của tôi', null)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.orderStaffNote.upsert).not.toHaveBeenCalled();
    expect(tx.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it('409 kèm mốc và chữ hiện tại để bên gọi (MSS) tải lại rồi gửi tiếp', async () => {
    const { svc } = setup({ current: { note: 'Bản của Tubu', updatedAt: T1, updatedById: 'a2' } });
    const e = await svc.save('cskh1', 'TB1', 'Bản của MSS', null).catch((x) => x);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ message: expect.stringContaining('Tải lại'), current: { updatedAt: T1.toISOString(), note: 'Bản của Tubu' } });
  });

  it('409 khi chưa từng có ghi chú mà người gửi mốc cũ: current.updatedAt null', async () => {
    const { svc } = setup({ current: null });
    const e = await svc.save('cskh1', 'TB1', 'x', T0.toISOString()).catch((x) => x);
    expect(e.getResponse()).toMatchObject({ current: { updatedAt: null, note: null } });
  });

  it('chữ rỗng xoá ghi chú và ghi audit after = null', async () => {
    const { svc, tx } = setup({ current: { note: 'Cũ', updatedAt: T0, updatedById: 'a2' } });
    const r = await svc.save('cskh1', 'o1', '', T0.toISOString());
    expect(r).toMatchObject({ changed: true, staffNote: null });
    expect(tx.orderStaffNote.delete).toHaveBeenCalledWith({ where: { orderId: 'o1' } });
    expect(tx.adminAuditLog.create.mock.calls[0][0].data.payload).toMatchObject({ before: 'Cũ', after: null });
  });

  it('chữ không đổi: không ghi, không audit', async () => {
    const { svc, tx } = setup({ current: { note: 'Giữ nguyên', updatedAt: T0, updatedById: 'cskh1' } });
    const r = await svc.save('cskh1', 'o1', 'Giữ nguyên', T0.toISOString());
    expect(r.changed).toBe(false);
    expect(tx.orderStaffNote.upsert).not.toHaveBeenCalled();
    expect(tx.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it.each(['DELIVERED', 'CANCELLED', 'RETURNED'])('đơn %s đã đóng: 400 trước khi mở transaction', async (status) => {
    const { svc, prisma } = setup({ status });
    await expect(svc.save('cskh1', 'o1', 'Muộn', null)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('kho đóng đơn đúng lúc đang lưu (trạng thái đọc lại trong transaction đã DELIVERED): 400, không ghi, không audit', async () => {
    const { svc, tx } = setup({ status: 'SHIPPING', txStatus: 'DELIVERED' });
    await expect(svc.save('cskh1', 'o1', 'Muộn', null)).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.orderStaffNote.upsert).not.toHaveBeenCalled();
    expect(tx.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it('audit ghi trạng thái đọc lại trong transaction, không phải bản đọc trước khoá', async () => {
    const { svc, tx } = setup({ status: 'CONFIRMED', txStatus: 'PACKED' });
    await svc.save('cskh1', 'o1', 'Gói kỹ', null);
    expect(tx.adminAuditLog.create.mock.calls[0][0].data.payload).toMatchObject({ status: 'PACKED' });
  });

  it('không có đơn: 404', async () => {
    const { svc } = setup({ order: null });
    await expect(svc.save('cskh1', 'x', 'a', null)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('OrderStaffNoteService — đưa ghi chú kho sang Pancake (cờ pancake.staff_note_enabled)', () => {
  const fakeQueue = () => ({ name: 'pancake-push', getJob: jest.fn().mockResolvedValue(null), add: jest.fn().mockResolvedValue({}) });
  const fakeConfig = (value: unknown) => ({ get: jest.fn().mockResolvedValue(value) });

  it('cờ bật + ghi chú đổi → xếp đúng một job staff-note của đơn, sau khi transaction đã commit', async () => {
    const queue = fakeQueue();
    const config = fakeConfig(true);
    const { svc, prisma } = setup({ config, queue });
    const r = await svc.save('cskh1', 'TB1', 'Gọi khách trước khi giao', null);
    expect(r.changed).toBe(true);
    expect(config.get).toHaveBeenCalledWith('pancake.staff_note_enabled', false);
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith('staff-note', { orderId: 'o1' }, { jobId: 'staff-note-o1' });
    expect(prisma.$transaction.mock.invocationCallOrder[0]).toBeLessThan(queue.add.mock.invocationCallOrder[0]!);
  });

  it('xoá ghi chú (chữ rỗng) cũng là đổi → xếp job để gỡ chữ cũ khỏi đơn Pancake', async () => {
    const queue = fakeQueue();
    const { svc } = setup({ current: { note: 'Cũ', updatedAt: T0, updatedById: 'a2' }, config: fakeConfig(true), queue });
    const r = await svc.save('cskh1', 'o1', '', T0.toISOString());
    expect(r).toMatchObject({ changed: true, staffNote: null });
    expect(queue.add).toHaveBeenCalledWith('staff-note', { orderId: 'o1' }, { jobId: 'staff-note-o1' });
  });

  it('job staff-note cùng id đã xong (completed/failed) → gỡ rồi xếp lại, để lần lưu sau vẫn chạy', async () => {
    const queue = fakeQueue();
    const finished = { getState: jest.fn().mockResolvedValue('completed'), remove: jest.fn().mockResolvedValue(undefined) };
    queue.getJob.mockResolvedValue(finished);
    const { svc } = setup({ config: fakeConfig(true), queue });
    await svc.save('cskh1', 'o1', 'Gói kỹ', null);
    expect(queue.getJob).toHaveBeenCalledWith('staff-note-o1');
    expect(finished.remove).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('ghi chú không đổi → không xếp job', async () => {
    const queue = fakeQueue();
    const { svc } = setup({ current: { note: 'Giữ nguyên', updatedAt: T0, updatedById: 'cskh1' }, config: fakeConfig(true), queue });
    const r = await svc.save('cskh1', 'o1', 'Giữ nguyên', T0.toISOString());
    expect(r.changed).toBe(false);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('cờ tắt hoặc sai kiểu (chỉ đúng boolean true mới bật) → lưu bình thường, không xếp job', async () => {
    for (const value of [false, 'true', 1, null, undefined]) {
      const queue = fakeQueue();
      const { svc } = setup({ config: fakeConfig(value), queue });
      const r = await svc.save('cskh1', 'o1', 'Gói kỹ', null);
      expect(r.changed).toBe(true);
      expect(queue.add).not.toHaveBeenCalled();
      expect(queue.getJob).not.toHaveBeenCalled();
    }
  });

  it('không có dịch vụ cấu hình hoặc không có hàng đợi (khởi tạo trực tiếp) → chỉ lưu ghi chú, không ném', async () => {
    const queue = fakeQueue();
    const noConfig = setup({ queue });
    await expect(noConfig.svc.save('cskh1', 'o1', 'Gói kỹ', null)).resolves.toMatchObject({ changed: true });
    expect(queue.add).not.toHaveBeenCalled();

    const config = fakeConfig(true);
    const noQueue = setup({ config });
    await expect(noQueue.svc.save('cskh1', 'o1', 'Gói kỹ', null)).resolves.toMatchObject({ changed: true });
    expect(config.get).not.toHaveBeenCalled();

    const none = setup();
    await expect(none.svc.save('cskh1', 'o1', 'Gói kỹ', null)).resolves.toMatchObject({ changed: true });
  });

  it('đọc cờ lỗi → lưu bình thường, không xếp job', async () => {
    const queue = fakeQueue();
    const config = { get: jest.fn().mockRejectedValue(new Error('db down')) };
    const { svc } = setup({ config, queue });
    await expect(svc.save('cskh1', 'o1', 'Gói kỹ', null)).resolves.toMatchObject({ changed: true });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('xếp job lỗi (Redis hỏng) → ghi log lỗi, lần lưu vẫn thành công và trả đúng kết quả', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const queue = fakeQueue();
      queue.add.mockRejectedValue(new Error('redis down'));
      const { svc, tx } = setup({ config: fakeConfig(true), queue });
      const r = await svc.save('cskh1', 'TB1', 'Gọi khách trước khi giao', null);
      expect(r).toMatchObject({ orderId: 'o1', code: 'TB1', changed: true, staffNote: { note: 'Gọi khách trước khi giao' } });
      expect(tx.orderStaffNote.upsert).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0]![0]).toEqual(expect.stringContaining('TB1'));
      expect(error.mock.calls[0]![0]).toEqual(expect.stringContaining('redis down'));
    } finally {
      error.mockRestore();
    }
  });

  it('lưu bị từ chối (409 mốc cũ, 400 đơn đã đóng, 404) → không xếp job', async () => {
    const stale = fakeQueue();
    await expect(setup({ current: { note: 'Của người khác', updatedAt: T1, updatedById: 'a2' }, config: fakeConfig(true), queue: stale }).svc.save('cskh1', 'o1', 'Bản của tôi', T0.toISOString())).rejects.toBeInstanceOf(
      ConflictException,
    );
    const closed = fakeQueue();
    await expect(setup({ status: 'DELIVERED', config: fakeConfig(true), queue: closed }).svc.save('cskh1', 'o1', 'Muộn', null)).rejects.toBeInstanceOf(BadRequestException);
    const missing = fakeQueue();
    await expect(setup({ order: null, config: fakeConfig(true), queue: missing }).svc.save('cskh1', 'x', 'a', null)).rejects.toBeInstanceOf(NotFoundException);
    for (const q of [stale, closed, missing]) expect(q.add).not.toHaveBeenCalled();
  });
});

describe('OrderStaffNoteController', () => {
  it('ADMIN và nhân viên CSKH (không KHO, Kế toán, Marketing)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, OrderStaffNoteController)).toEqual(['ADMIN']);
    expect(Reflect.getMetadata(STAFF_PERMISSIONS_KEY, OrderStaffNoteController.prototype.save)).toEqual(['CSKH']);
  });

  it('DTO: baseUpdatedAt bắt buộc gửi (null hoặc ISO), ghi chú tối đa 500 ký tự', () => {
    const errs = (b: object) => validateSync(plainToInstance(SaveOrderStaffNoteDto, b)).length;
    expect(errs({ note: 'Gói kỹ', baseUpdatedAt: null })).toBe(0);
    expect(errs({ note: '', baseUpdatedAt: T0.toISOString() })).toBe(0);
    expect(errs({ note: 'Gói kỹ' })).toBeGreaterThan(0);
    expect(errs({ note: 'Gói kỹ', baseUpdatedAt: 'hôm qua' })).toBeGreaterThan(0);
    expect(errs({ note: 'x'.repeat(501), baseUpdatedAt: null })).toBeGreaterThan(0);
  });
});
