import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UpdateOrderStatusDto } from './admin.controller';
import { AdminService } from './admin.service';
import { BulkOrderStatusDto } from './bulk-ops/bulk-ops.controller';

const errors = (cls: new () => object, body: object) =>
  validateSync(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true }).map((e) => e.property);

describe('Nhân viên huỷ đơn phải chọn một lý do', () => {
  it('một đơn: thiếu, rỗng, null hay mã lạ (kể cả mã của khách) đều bị từ chối', () => {
    for (const cancelReasonCode of [undefined, null, '', 'HACK', 'CHANGED_MIND', ['OTHER']]) {
      expect(errors(UpdateOrderStatusDto, { status: 'CANCELLED', cancelReasonCode })).toEqual(['cancelReasonCode']);
    }
    expect(errors(UpdateOrderStatusDto, { status: 'CANCELLED', cancelReasonCode: 'OUT_OF_STOCK' })).toEqual([]);
  });

  it('một đơn: trạng thái khác không cần lý do, nhưng null hay mã lạ vẫn bị từ chối', () => {
    for (const status of ['CONFIRMED', 'PACKED', 'DELIVERED']) expect(errors(UpdateOrderStatusDto, { status })).toEqual([]);
    for (const cancelReasonCode of [null, 'HACK']) expect(errors(UpdateOrderStatusDto, { status: 'PACKED', cancelReasonCode })).toEqual(['cancelReasonCode']);
  });

  it('hàng loạt: lượt thật phải có lý do; xem trước và đóng gói thì không', () => {
    const base = { orderIds: ['o1'], targetStatus: 'CANCELLED' };
    expect(errors(BulkOrderStatusDto, base)).toEqual(['cancelReasonCode']);
    expect(errors(BulkOrderStatusDto, { ...base, dryRun: false, cancelReasonCode: 'HACK' })).toEqual(['cancelReasonCode']);
    expect(errors(BulkOrderStatusDto, { ...base, dryRun: false, cancelReasonCode: 'DUPLICATE' })).toEqual([]);
    expect(errors(BulkOrderStatusDto, { ...base, dryRun: true })).toEqual([]);
    expect(errors(BulkOrderStatusDto, { orderIds: ['o1'], targetStatus: 'PACKED', dryRun: false })).toEqual([]);
    for (const cancelReasonCode of [null, 'HACK']) {
      expect(errors(BulkOrderStatusDto, { ...base, dryRun: true, cancelReasonCode })).toEqual(['cancelReasonCode']);
      expect(errors(BulkOrderStatusDto, { orderIds: ['o1'], targetStatus: 'PACKED', dryRun: false, cancelReasonCode })).toEqual(['cancelReasonCode']);
    }
  });

  it('mã lý do đi tới lần đổi trạng thái, không lẫn vào chữ khách đọc', async () => {
    const order = { id: 'o1', code: 'TB-1', status: 'CONFIRMED' };
    const setStatus = jest.fn(async (_id: string, _to: string, opts: { outcome: { changed?: boolean } }) => {
      opts.outcome.changed = true;
      return { ...order, status: 'CANCELLED' };
    });
    const self = {
      prisma: { order: { findFirst: jest.fn().mockResolvedValue(order), findUniqueOrThrow: jest.fn().mockResolvedValue({ ...order, status: 'CANCELLED' }) } },
      orderStatus: { setStatus },
      logger: { warn: jest.fn() },
    };
    await AdminService.prototype.changeOrderStatus.call(self as never, { id: 'a1', role: 'ADMIN' } as never, 'o1', 'CANCELLED', undefined, 'SUSPECTED_FAKE');
    const opts = setStatus.mock.calls[0]![2] as Record<string, unknown>;
    expect(opts).toMatchObject({ cancelReasonCode: 'SUSPECTED_FAKE', actorType: 'ADMIN' });
    expect(opts.note).toBeUndefined();
    expect(opts.customerReason).toBeUndefined();
  });
});
