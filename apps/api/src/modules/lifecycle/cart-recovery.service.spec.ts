import { CartRecoveryService } from './cart-recovery.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';

const vn = (iso: string) => new Date(`${iso}+07:00`);

function setup(values: Record<string, unknown>) {
  const reminder = { updateMany: jest.fn().mockResolvedValue({ count: 0 }), deleteMany: jest.fn().mockResolvedValue({ count: 0 }), findMany: jest.fn().mockResolvedValue([]) };
  const $transaction = jest.fn().mockResolvedValue(0);
  const prisma = { cartRecoveryReminder: reminder, $transaction } as unknown as PrismaService;
  const config = { get: async <T>(k: string, f?: T) => (k in values ? values[k] : f) as T } as unknown as SystemConfigService;
  const notify = jest.fn();
  const svc = new CartRecoveryService(prisma, config, { notify } as unknown as NotificationsService);
  return { svc, reminder, $transaction, notify };
}

const ON = { 'remarketing.cart_recovery_safe_enabled': true };

describe('CartRecoveryService: đơn đã đặt sau khi bỏ giỏ', () => {
  it('đơn đã bị quản trị xoá vẫn được tính, để không nhắc giỏ cho người đã đặt', async () => {
    const placedAt = vn('2026-12-02T10:00:00');
    // Giả lập middleware xoá mềm: đơn đã xoá chỉ hiện khi câu truy vấn tự nêu `deletedAt`.
    const db = {
      cart: { findMany: jest.fn().mockResolvedValue([{ id: 'c1', userId: 'u1' }]) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1' }]) },
      order: { groupBy: jest.fn(({ where }: { where: object }) => Promise.resolve('deletedAt' in where ? [{ userId: 'u1', _max: { createdAt: placedAt } }] : [])) },
    };
    const { svc } = setup(ON);
    const ctx = await (svc as unknown as { loadDispatchContext(d: unknown, r: unknown[]): Promise<{ lastOrderAt: Map<string, Date> }> })
      .loadDispatchContext(db, [{ cartId: 'c1', abandonedAt: vn('2026-12-01T10:00:00') }]);
    expect(ctx.lastOrderAt.get('u1')).toEqual(placedAt);
  });
});

describe('CartRecoveryService.runOnce: cờ và cấu hình', () => {
  it('cờ chưa đặt (mặc định tắt) hoặc chuỗi "true": không chạm DB', async () => {
    for (const values of [{}, { 'remarketing.cart_recovery_safe_enabled': 'true' }]) {
      const { svc, reminder, $transaction } = setup(values);
      expect(await svc.runOnce(vn('2026-12-20T10:00:00'))).toBeNull();
      expect(reminder.updateMany).not.toHaveBeenCalled();
      expect($transaction).not.toHaveBeenCalled();
    }
  });

  it('công tắc tổng nhắc giỏ tắt thì hàng đợi cũng dừng', async () => {
    const { svc, $transaction } = setup({ ...ON, 'remarketing.cart_abandon_enabled': false });
    expect(await svc.runOnce(vn('2026-12-20T10:00:00'))).toBeNull();
    expect($transaction).not.toHaveBeenCalled();
  });

  it('khung giờ hỏng (mở ≥ đóng) hoặc ngưỡng giờ ≥ trần: dừng, không xếp, không gửi', async () => {
    for (const bad of [
      { 'remarketing.cart_recovery_send_start_hour': 20, 'remarketing.cart_recovery_send_end_hour': 9 },
      { 'remarketing.cart_recovery_min_hours': 72, 'remarketing.cart_abandon_max_hours': 72 },
    ]) {
      const { svc, $transaction, reminder } = setup({ ...ON, ...bad });
      expect(await svc.runOnce(vn('2026-12-20T10:00:00'))).toBeNull();
      expect($transaction).not.toHaveBeenCalled();
      expect(reminder.findMany).not.toHaveBeenCalled();
    }
  });

  it('ngoài khung giờ (22:00 VN): vẫn xếp hàng nhưng không đọc dòng tới hạn để gửi', async () => {
    const { svc, $transaction, reminder, notify } = setup(ON);
    const r = await svc.runOnce(vn('2026-12-20T22:00:00'));
    expect($transaction).toHaveBeenCalledTimes(1);
    expect(reminder.findMany).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(r).toMatchObject({ sent: 0, queued: 0 });
  });

  it('dòng SENDING kẹt quá 30 phút đóng FAILED (không gửi lại); dòng đã đóng quá 90 ngày bị xoá', async () => {
    const now = vn('2026-12-20T10:00:00');
    const { svc, reminder } = setup(ON);
    await svc.runOnce(now);
    expect(reminder.updateMany).toHaveBeenCalledWith({
      where: { status: 'SENDING', claimedAt: { lt: new Date(now.getTime() - 30 * 60_000) } },
      data: { status: 'FAILED', reason: 'STALE' },
    });
    expect(reminder.deleteMany.mock.calls[0][0].where.createdAt).toEqual({ lt: new Date(now.getTime() - 90 * 24 * 3_600_000) });
    expect(reminder.deleteMany.mock.calls[0][0].where.status.in).not.toContain('PENDING');
  });
});
