import { ChodeliPartnerOrderAlertService } from './chodeli-partner-order.alert.service';

describe('ChodeliPartnerOrderAlertService', () => {
  it('báo từng ADMIN qua mẫu in-app có sẵn, chỉ mã đơn + loại + mã lỗi + chỗ xử lý', async () => {
    const prisma = { user: { findMany: jest.fn().mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]) } };
    const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
    await new ChodeliPartnerOrderAlertService(prisma as never, notifications as never).alert('TB1', 'rejected', '422_unknown_sku');
    expect(prisma.user.findMany.mock.calls[0]![0].where).toEqual({ isBlocked: false, role: 'ADMIN' });
    expect(notifications.notify).toHaveBeenCalledTimes(2);
    const [to, template, data, opts] = notifications.notify.mock.calls[0]!;
    expect([to, template]).toEqual(['a1', 'OPS_PANCAKE_ALERT']);
    expect(data.order_code).toBe('TB1');
    expect(data.message).toMatch(/ERP Chợ Deli từ chối: 422_unknown_sku/);
    expect(data.message).not.toMatch(/\d{9,}/);
    expect(opts).toMatchObject({ inAppOnly: true, dedupeKey: 'partner-b2c:TB1:rejected:422_unknown_sku' });
  });

  it('lỗi gửi một admin không chặn admin khác, lỗi đọc admin không ném', async () => {
    const prisma = { user: { findMany: jest.fn().mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]) } };
    const notifications = { notify: jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(undefined) };
    const svc = new ChodeliPartnerOrderAlertService(prisma as never, notifications as never);
    await svc.alert('TB1', 'stuck', 'đang chờ gửi');
    expect(notifications.notify).toHaveBeenCalledTimes(2);
    prisma.user.findMany.mockRejectedValue(new Error('db'));
    await expect(svc.alert('TB1', 'stuck', 'x')).resolves.toBeUndefined();
  });
});
