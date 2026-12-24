import { MODULE_METADATA } from '@nestjs/common/constants';
import { OpsModule } from '../../ops/ops.module';
import { ChodeliPartnerFailedOrders } from './chodeli-partner-failed-orders';
import { ChodeliPartnerOrderAdminController } from './chodeli-partner-order.admin.controller';
import { ChodeliPartnerOrderModule } from './chodeli-partner-order.module';

const job = (code: string, name: string, finishedOn: number | undefined) => ({ id: code, name, data: { code }, failedReason: 'chodeli_timeout', attemptsMade: 8, finishedOn });
/** Bộ quét dời `updatedAt` về hiện tại mỗi lượt báo, nên mốc chờ phải lấy từ `createdAt`. */
const row = (orderCode: string, createdAt: string) => ({ orderCode, pushAttempts: 1, createdAt: new Date(createdAt), updatedAt: new Date() });
const build = (jobs: unknown[] | Error, rows: unknown[] = []) => {
  const queue = { name: 'q', getFailed: jobs instanceof Error ? jest.fn().mockRejectedValue(jobs) : jest.fn().mockResolvedValue(jobs) } as never;
  const prisma = { partnerOrderPush: { findMany: jest.fn().mockResolvedValue(rows) } } as never;
  return { svc: new ChodeliPartnerFailedOrders(queue, prisma), controller: new ChodeliPartnerOrderAdminController(queue, prisma) };
};

describe('ChodeliPartnerFailedOrders', () => {
  it('số trên thẻ bằng số dòng của danh sách; mốc cũ nhất lấy trên cả job hỏng lẫn đơn chưa rõ', async () => {
    const { svc, controller } = build(
      [job('TB1', 'push', Date.parse('2026-12-20T03:00:00Z')), job('TB2', 'cancel', undefined)],
      [row('TB1', '2026-12-19T00:00:00Z'), row('TB3', '2026-12-20T01:00:00Z')],
    );
    const { orders } = await controller.failedOrders();
    expect(orders.map((o) => [o.externalRef, o.kind])).toEqual([['TB1', 'tao'], ['TB2', 'huy'], ['TB3', 'chua_ro']]);
    expect(await svc.summary()).toEqual({ count: orders.length, oldestAt: new Date('2026-12-20T01:00:00Z') });
  });

  it('Redis lỗi: thẻ vẫn đếm đơn chưa rõ trong DB để không kéo sập cả hộp việc; danh sách thì báo lỗi', async () => {
    const { svc, controller } = build(new Error('redis down'), [row('TB3', '2026-12-20T01:00:00Z')]);
    await expect(svc.summary()).resolves.toEqual({ count: 1, oldestAt: new Date('2026-12-20T01:00:00Z') });
    await expect(controller.failedOrders()).rejects.toThrow('redis down');
  });

  it('Redis treo (lệnh không bao giờ trả lời): thẻ vẫn trả số sau hạn chờ', async () => {
    jest.useFakeTimers();
    try {
      const queue = { getFailed: () => new Promise(() => undefined) } as never;
      const prisma = { partnerOrderPush: { findMany: jest.fn().mockResolvedValue([row('TB3', '2026-12-20T01:00:00Z')]) } } as never;
      const summary = new ChodeliPartnerFailedOrders(queue, prisma).summary();
      await jest.advanceTimersByTimeAsync(5_000);
      await expect(summary).resolves.toMatchObject({ count: 1 });
    } finally {
      jest.useRealTimers();
    }
  });

  it('không có gì thì 0 và không có mốc', async () => {
    await expect(build([]).svc.summary()).resolves.toEqual({ count: 0, oldestAt: null });
  });

  it('hộp việc được nối thật: OpsModule nhập module này và module cho dùng ChodeliPartnerFailedOrders', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, OpsModule)).toContain(ChodeliPartnerOrderModule);
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, ChodeliPartnerOrderModule)).toContain(ChodeliPartnerFailedOrders);
  });
});
