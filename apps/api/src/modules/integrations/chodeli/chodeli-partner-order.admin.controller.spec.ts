import { ChodeliPartnerOrderAdminController } from './chodeli-partner-order.admin.controller';

const prismaStub = { partnerOrderPush: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };

describe('ChodeliPartnerOrderAdminController', () => {
  it('liệt kê đơn ERP từ chối hoặc hết lượt, chỉ mã lỗi ngắn', async () => {
    const queue = { getFailed: jest.fn().mockResolvedValue([
      { id: 'TB1', data: { code: 'TB1' }, failedReason: 'chodeli_http_409_price_mismatch', attemptsMade: 1, finishedOn: Date.parse('2026-12-17T03:00:00Z') },
      { id: 'TB2', data: { code: 'TB2' }, failedReason: 'chodeli_timeout', attemptsMade: 8, finishedOn: undefined },
    ]) };
    const out = await new ChodeliPartnerOrderAdminController(queue as never, prismaStub as never).failedOrders();
    expect(queue.getFailed).toHaveBeenCalledWith(0, 99);
    expect(out.orders).toEqual([
      { externalRef: 'TB1', kind: 'tao', reason: '409_price_mismatch', attempts: 1, failedAt: '2026-12-17T03:00:00.000Z' },
      { externalRef: 'TB2', kind: 'tao', reason: 'timeout', attempts: 8, failedAt: null },
    ]);
  });

  const job = (state: string) => ({ getState: jest.fn().mockResolvedValue(state), retry: jest.fn().mockResolvedValue(undefined) });

  it('thử lại: job huỷ hỏng được ưu tiên hơn job tạo (cả hai cùng hỏng thì chỉ chạy lại job huỷ)', async () => {
    const cancel = job('failed');
    const create = job('failed');
    const queue = { getJob: jest.fn(async (id: string) => (id === 'cancel-TB1' ? cancel : id === 'TB1' ? create : null)) };
    await expect(new ChodeliPartnerOrderAdminController(queue as never, prismaStub as never).retry('TB1')).resolves.toEqual({ ok: true });
    expect(cancel.retry).toHaveBeenCalledWith('failed');
    expect(create.retry).not.toHaveBeenCalled();
  });

  it('thử lại: không có job huỷ hỏng thì chạy lại job tạo; không job nào hỏng thì 404 not_failed; mã sai định dạng bị từ chối', async () => {
    const create = job('failed');
    const queue = { getJob: jest.fn(async (id: string) => (id === 'TB1' ? create : id === 'cancel-TB1' ? job('completed') : null)) };
    const ctl = new ChodeliPartnerOrderAdminController(queue as never, prismaStub as never);
    await expect(ctl.retry('TB1')).resolves.toEqual({ ok: true });
    expect(create.retry).toHaveBeenCalledWith('failed');
    await expect(ctl.retry('TB9')).rejects.toThrow('not_failed');
    queue.getJob.mockClear();
    await expect(ctl.retry('../x y')).rejects.toThrow('not_failed');
    expect(queue.getJob).not.toHaveBeenCalled();
  });

  it('danh sách có thêm đơn "chưa rõ" từ DB (không trùng đơn đã có job hỏng) và nhận ra job huỷ', async () => {
    const queue = { getFailed: jest.fn().mockResolvedValue([{ id: 'cancel-TB1', name: 'cancel', data: { code: 'TB1' }, failedReason: 'chodeli_http_409_too_late', attemptsMade: 1, finishedOn: 0 }]) };
    const stub = { partnerOrderPush: { findMany: jest.fn().mockResolvedValue([{ orderCode: 'TB1', pushAttempts: 1, createdAt: new Date('2026-12-17T01:00:00Z') }, { orderCode: 'TB3', pushAttempts: 2, createdAt: new Date('2026-12-17T02:00:00Z') }]) } };
    const out = await new ChodeliPartnerOrderAdminController(queue as never, stub as never).failedOrders();
    expect(out.orders.map((o) => [o.externalRef, o.kind, o.reason])).toEqual([['TB1', 'huy', '409_too_late'], ['TB3', 'chua_ro', 'chua_ro']]);
    expect(stub.partnerOrderPush.findMany.mock.calls[0]![0].where).toMatchObject({ pushState: 'UNKNOWN', ackedAt: null });
  });

  const failedJob = () => ({ getState: jest.fn().mockResolvedValue('failed'), remove: jest.fn().mockResolvedValue(undefined) });

  it('đã kiểm tay lệnh tạo: chỉ ghi ackedAt, chỉ gỡ job tạo hỏng; job huỷ hỏng giữ nguyên để lệnh huỷ còn tới ERP', async () => {
    const createJob = failedJob();
    const cancelJob = failedJob();
    const queue = { getJob: jest.fn(async (id: string) => (id === 'TB1' ? createJob : id === 'cancel-TB1' ? cancelJob : null)) };
    const stub = { partnerOrderPush: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
    const ctl = new ChodeliPartnerOrderAdminController(queue as never, stub as never);
    await expect(ctl.ack('TB1', { kind: 'tao' })).resolves.toEqual({ ok: true });
    expect(stub.partnerOrderPush.updateMany).toHaveBeenCalledWith({ where: { orderCode: 'TB1' }, data: { ackedAt: expect.any(Date) } });
    expect(createJob.remove).toHaveBeenCalled();
    expect(cancelJob.remove).not.toHaveBeenCalled();
    await ctl.ack('TB1', { kind: 'chua_ro' });
    expect(stub.partnerOrderPush.updateMany).toHaveBeenLastCalledWith({ where: { orderCode: 'TB1' }, data: { ackedAt: expect.any(Date) } });
    expect(cancelJob.remove).not.toHaveBeenCalled();
  });

  it('đã kiểm tay lệnh huỷ: ghi cancelAckedAt cùng ackedAt và gỡ cả job huỷ lẫn job tạo hỏng', async () => {
    const createJob = failedJob();
    const cancelJob = failedJob();
    const queue = { getJob: jest.fn(async (id: string) => (id === 'TB1' ? createJob : id === 'cancel-TB1' ? cancelJob : null)) };
    const stub = { partnerOrderPush: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
    await new ChodeliPartnerOrderAdminController(queue as never, stub as never).ack('TB1', { kind: 'huy' });
    const data = stub.partnerOrderPush.updateMany.mock.calls[0]![0].data;
    expect(data).toEqual({ ackedAt: expect.any(Date), cancelAckedAt: expect.any(Date) });
    expect(data.cancelAckedAt).toBe(data.ackedAt);
    expect(cancelJob.remove).toHaveBeenCalled();
    expect(createJob.remove).toHaveBeenCalled();
  });

  it('đã kiểm tay: job còn sống không bị gỡ, 404 khi không có gì để đóng, mã sai bị từ chối', async () => {
    const live = { getState: jest.fn().mockResolvedValue('waiting'), remove: jest.fn() };
    const queue = { getJob: jest.fn(async (id: string) => (id === 'cancel-TB1' ? live : null)) };
    const stub = { partnerOrderPush: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
    const ctl = new ChodeliPartnerOrderAdminController(queue as never, stub as never);
    await ctl.ack('TB1', { kind: 'huy' });
    expect(live.remove).not.toHaveBeenCalled();
    stub.partnerOrderPush.updateMany.mockResolvedValue({ count: 0 });
    await expect(ctl.ack('TB404', { kind: 'tao' })).rejects.toThrow('not_found');
    await expect(ctl.ack('../x y', { kind: 'tao' })).rejects.toThrow('not_found');
  });
});
