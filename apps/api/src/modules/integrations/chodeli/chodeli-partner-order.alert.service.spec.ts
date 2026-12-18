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

  it('Mua hộ (đặt tay, huỷ) là tin một lần: khoá không chứa chi tiết, không hết hạn; đã có bản ghi thì không gửi lại', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const prisma = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'a1' }]) },
      notificationLog: { findFirst },
    };
    const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
    const svc = new ChodeliPartnerOrderAlertService(prisma as never, notifications as never);
    await svc.alert('TB1', 'muaho_manual', '1 món (MH-x)');
    const opts = notifications.notify.mock.calls[0]![3];
    expect(opts).toEqual({ dedupeKey: 'partner-b2c:TB1:muaho_manual', inAppOnly: true });
    expect(findFirst.mock.calls[0]![0].where).toEqual({
      templateCode: 'OPS_PANCAKE_ALERT',
      channel: 'INAPP',
      payload: { path: ['dedupeKey'], equals: 'partner-b2c:TB1:muaho_manual' },
    });
    findFirst.mockResolvedValue({ id: 'n1' });
    notifications.notify.mockClear();
    await svc.alert('TB1', 'muaho_manual', '1 món (MH-x)');
    await svc.alert('TB1', 'muaho_cancel', '1 món (MH-x)');
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(await svc.alerted('TB1', 'muaho_manual')).toBe(true);
    findFirst.mockRejectedValue(new Error('db'));
    expect(await svc.alerted('TB1', 'muaho_manual')).toBe(false);
  });

  it('tin huỷ Mua hộ và tin đơn lẫn món có câu mở đầu riêng', async () => {
    const prisma = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'a1' }]) },
      notificationLog: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
    const svc = new ChodeliPartnerOrderAlertService(prisma as never, notifications as never);
    await svc.alert('TB1', 'muaho_cancel', '1 món (MH-x)');
    await svc.alert('TB2', 'mixed_lines', '1 món không có mã Chợ Deli, không gửi nửa đơn');
    const [c1, c2] = notifications.notify.mock.calls;
    expect(c1![2].message).toMatch(/Khách đã huỷ đơn có hàng Mua hộ, KAM huỷ phần đã đặt tay: 1 món/);
    expect(c2![2].message).toMatch(/Đơn Chợ Deli có món không thuộc Chợ Deli, chưa gửi ERP/);
    expect(c2![3]).toMatchObject({ dedupeWithinMs: 24 * 3600_000 });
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
