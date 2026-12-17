import { ChodeliPartnerOrderAdminController } from './chodeli-partner-order.admin.controller';

describe('ChodeliPartnerOrderAdminController', () => {
  it('liệt kê đơn ERP từ chối hoặc hết lượt, chỉ mã lỗi ngắn', async () => {
    const queue = { getFailed: jest.fn().mockResolvedValue([
      { id: 'TB1', data: { code: 'TB1' }, failedReason: 'chodeli_http_409_price_mismatch', attemptsMade: 1, finishedOn: Date.parse('2026-12-17T03:00:00Z') },
      { id: 'TB2', data: { code: 'TB2' }, failedReason: 'chodeli_timeout', attemptsMade: 8, finishedOn: undefined },
    ]) };
    const out = await new ChodeliPartnerOrderAdminController(queue as never).failedOrders();
    expect(queue.getFailed).toHaveBeenCalledWith(0, 99);
    expect(out.orders).toEqual([
      { externalRef: 'TB1', reason: '409_price_mismatch', attempts: 1, failedAt: '2026-12-17T03:00:00.000Z' },
      { externalRef: 'TB2', reason: 'timeout', attempts: 8, failedAt: null },
    ]);
  });
});
