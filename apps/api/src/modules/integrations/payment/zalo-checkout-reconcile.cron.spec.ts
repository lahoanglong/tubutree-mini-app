import { ZaloCheckoutReconcileCron } from './zalo-checkout-reconcile.cron';

const NOW = new Date('2026-12-08T03:00:00.000Z');

function setup(opts: { configured?: boolean; attempts?: Array<{ id: string; appTransId: string; gatewayOrderId: string }>; reconcile?: jest.Mock } = {}) {
  const findMany = jest.fn().mockResolvedValue(opts.attempts ?? []);
  const update = jest.fn().mockResolvedValue({});
  const reconcileAttempt = opts.reconcile ?? jest.fn().mockResolvedValue('PENDING');
  const cron = new ZaloCheckoutReconcileCron(
    { paymentAttempt: { findMany, update } } as never,
    { configured: opts.configured ?? true, reconcileAttempt } as never,
  );
  return { cron, findMany, update, reconcileAttempt };
}

describe('ZaloCheckoutReconcileCron', () => {
  it('chưa cấu hình Checkout SDK: bỏ qua, không đụng DB', async () => {
    const { cron, findMany } = setup({ configured: false });
    expect(await cron.reconcile(NOW)).toEqual({ skipped: 'NOT_CONFIGURED' });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('chỉ quét lệnh ZALO_CHECKOUT chưa ghi tiền, đã biết mã đơn Zalo, trong 48 giờ và đã đủ 3 phút tuổi', async () => {
    const { cron, findMany } = setup();
    await cron.reconcile(NOW);
    const arg = findMany.mock.calls[0]![0];
    expect(arg.where).toMatchObject({ provider: 'ZALO_CHECKOUT', succeededAt: null, resolvedAt: null, gatewayOrderId: { not: null } });
    expect(arg.where.createdAt.gte).toEqual(new Date(NOW.getTime() - 48 * 3_600_000));
    expect(arg.where.createdAt.lte).toEqual(new Date(NOW.getTime() - 3 * 60_000));
    expect(arg.take).toBe(50);
  });

  it('lệnh đã ghi thất bại vẫn được hỏi lại nhưng thưa hơn (60 phút) lệnh chưa thất bại (4 phút)', async () => {
    const { cron, findMany } = setup();
    await cron.reconcile(NOW);
    const [open, failed] = findMany.mock.calls[0]![0].where.OR;
    expect(open.failedAt).toBeNull();
    expect(open.OR[1].lastQueriedAt.lte).toEqual(new Date(NOW.getTime() - 4 * 60_000));
    expect(failed.failedAt).toEqual({ not: null });
    expect(failed.OR[1].lastQueriedAt.lte).toEqual(new Date(NOW.getTime() - 60 * 60_000));
  });

  it('đếm đã trả / thất bại / chưa trả, một lệnh lỗi không dừng cả lô, mọi lệnh đều được đóng dấu lastQueriedAt', async () => {
    const reconcile = jest
      .fn()
      .mockResolvedValueOnce('PAID')
      .mockResolvedValueOnce('FAILED')
      .mockRejectedValueOnce(new Error('zalo 500'))
      .mockResolvedValueOnce('PENDING');
    const attempts = ['a', 'b', 'c', 'd'].map((x) => ({ id: x, appTransId: `zc_${x}`, gatewayOrderId: `ZMP-${x}` }));
    const { cron, update } = setup({ attempts, reconcile });
    expect(await cron.reconcile(NOW)).toEqual({ scanned: 4, paid: 1, failed: 1, pending: 1, errors: 1 });
    expect(reconcile).toHaveBeenCalledWith('zc_a', 'ZMP-a');
    expect(update).toHaveBeenCalledTimes(4);
    expect(update).toHaveBeenCalledWith({ where: { id: 'c' }, data: { lastQueriedAt: NOW } });
  });

  it('đang chạy dở thì lượt sau bỏ qua (không chạy chồng)', async () => {
    let release!: () => void;
    const gate = new Promise<string>((r) => {
      release = () => r('PENDING');
    });
    const { cron } = setup({ attempts: [{ id: 'a', appTransId: 'zc_a', gatewayOrderId: 'ZMP-a' }], reconcile: jest.fn().mockReturnValue(gate) });
    const first = cron.reconcile(NOW);
    await new Promise((r) => setImmediate(r));
    expect(await cron.reconcile(NOW)).toEqual({ skipped: 'RUNNING' });
    release();
    await first;
    expect(await cron.reconcile(NOW)).toMatchObject({ scanned: 1 });
  });
});
