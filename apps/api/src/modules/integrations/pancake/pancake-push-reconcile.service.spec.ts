import { PancakePushReconcileService } from './pancake-push-reconcile.service';
import { PANCAKE_CANCEL_REFUSED_PREFIX, PancakeOrderService } from './pancake-order.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { PancakeClient } from './pancake.client';
import type { GomdonAlertService } from '../gomdon/gomdon-alert.service';

type Where = { createdAt?: { gte?: Date; lt?: Date }; status?: unknown; pancakeCancelStatus?: unknown; paidAt?: unknown; pancakeErrorKind?: unknown; pancakeAttentionAt?: unknown };

/** Lần ghi "đã xét" của cả lô (pancakeLastAttemptAt) không phải thay đổi trạng thái Gomdon/Pancake của đơn nào. */
const writesExceptStamp = (updateMany: jest.Mock) => updateMany.mock.calls.filter(([a]) => !('pancakeLastAttemptAt' in a.data));

/** findMany của test chỉ trả dữ liệu cho truy vấn đẩy đơn tồn (pushStale); các truy vấn theo dõi khác lấy từ `followUps`. */
function mk(
  prisma: { order: Record<string, unknown> } & Record<string, unknown>,
  opts: {
    configured?: boolean;
    enqueuePush?: jest.Mock;
    alert?: jest.Mock;
    followUps?: { overdue?: unknown[]; cancels?: unknown[]; payments?: unknown[]; probe?: unknown[] };
    sweep?: jest.Mock;
  } = {},
) {
  const client = { isConfigured: jest.fn().mockReturnValue(opts.configured ?? true) } as unknown as PancakeClient;
  const enqueuePush = opts.enqueuePush ?? jest.fn().mockResolvedValue(undefined);
  const enqueueCancel = jest.fn().mockResolvedValue(undefined);
  const enqueuePayment = jest.fn().mockResolvedValue(undefined);
  const alert = opts.alert ?? jest.fn().mockResolvedValue(undefined);
  const stale = prisma.order.findMany as jest.Mock | undefined;
  prisma.order.updateMany ??= jest.fn().mockResolvedValue({ count: 0 });
  const overdue = jest.fn().mockResolvedValue(opts.followUps?.overdue ?? []);
  const cancels = jest.fn().mockResolvedValue(opts.followUps?.cancels ?? []);
  const payments = jest.fn().mockResolvedValue(opts.followUps?.payments ?? []);
  const probe = jest.fn().mockResolvedValue(opts.followUps?.probe ?? []);
  const sweep = opts.sweep ?? jest.fn().mockResolvedValue(0);
  if (stale) {
    prisma.order.findMany = jest.fn((args: { where: Where }) => {
      const w = args.where;
      if (w.pancakeErrorKind === 'CONFIG') return probe(args);
      // Lượt quét cờ "Cần xử lý" của đơn đã huỷ: phủ trên Postgres thật ở pancake-cancel-attention-sweep.race-spec.
      if (w.pancakeAttentionAt) return Promise.resolve([]);
      if (w.status === 'CANCELLED') return cancels(args);
      if (w.paidAt) return payments(args);
      if (w.createdAt && !w.createdAt.gte) return overdue(args);
      return stale(args);
    });
  }
  const svc = new PancakePushReconcileService(
    prisma as unknown as PrismaService,
    client,
    { enqueuePush, enqueueCancel, enqueuePayment, sweepSettledFailedJobs: sweep } as unknown as PancakeOrderService,
    { alert } as unknown as GomdonAlertService,
  );
  return { svc, enqueuePush, enqueueCancel, enqueuePayment, alert, overdue, cancels, payments, probe, sweep };
}

describe('PancakePushReconcileService.reconcile', () => {
  it('Pancake chưa cấu hình → bỏ qua, không query DB', async () => {
    const findMany = jest.fn();
    const prisma = { order: { findMany } };
    const { svc } = mk(prisma, { configured: false });
    await svc.reconcile();
    expect(prisma.order.findMany).not.toHaveBeenCalled();
  });

  it('không có đơn tồn đọng → không gọi enqueuePush', async () => {
    const { svc, enqueuePush } = mk({ order: { findMany: jest.fn().mockResolvedValue([]) } });
    await svc.reconcile();
    expect(enqueuePush).not.toHaveBeenCalled();
  });

  it('tìm đơn pancakeOrderId=null còn trong kho, 15 phút < tuổi < 72 giờ → re-enqueue từng đơn (PLATFORM-8)', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'o1', code: 'TUBU1', hasRecyclingPickup: false },
      { id: 'o2', code: 'TUBU2', hasRecyclingPickup: false },
    ]);
    const { svc, enqueuePush } = mk({ order: { findMany } });
    await svc.reconcile();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          pancakeOrderId: null,
          status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED'] },
          createdAt: { lt: expect.any(Date), gte: expect.any(Date) },
        }),
        take: PancakePushReconcileService.BATCH_SIZE,
      }),
    );
    expect(enqueuePush).toHaveBeenCalledWith('o1');
    expect(enqueuePush).toHaveBeenCalledWith('o2');
    expect(enqueuePush).toHaveBeenCalledTimes(2);
  });

  it('đơn thu gom còn chờ Gomdon (null/CREATING) < 60 phút → KHÔNG đẩy Pancake (GomdonReconcileService lo)', async () => {
    const recent = new Date(Date.now() - 20 * 60_000);
    const findMany = jest.fn().mockResolvedValue([
      { id: 'o1', code: 'TUBU1', createdAt: recent, hasRecyclingPickup: true, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: null },
      { id: 'o2', code: 'TUBU2', createdAt: recent, hasRecyclingPickup: true, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: 'CREATING' },
    ]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const { svc, enqueuePush, alert } = mk({ order: { findMany, updateMany } });
    await svc.reconcile();
    expect(enqueuePush).not.toHaveBeenCalled();
    expect(writesExceptStamp(updateMany)).toEqual([]);
    expect(alert).not.toHaveBeenCalled();
  });

  it('đơn thu gom COD kẹt > 60 phút (vd job Gomdon đã COMPLETED mà không làm gì) → chốt FAILED có guard, BÁO ADMIN, RỒI đẩy Pancake', async () => {
    const old = new Date(Date.now() - 90 * 60_000);
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'o1', code: 'TUBU1', createdAt: old, hasRecyclingPickup: true, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: null,
        paymentMethod: 'COD', paymentStatus: 'UNPAID',
      },
    ]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const { svc, enqueuePush, alert } = mk({ order: { findMany, updateMany } });
    await svc.reconcile();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', gomdonOrderId: null, gomdonPartnerCode: null, OR: [{ gomdonStatus: null }, { gomdonStatus: 'AWAITING_PAYMENT' }] },
      data: { gomdonStatus: 'FAILED' },
    });
    // Chốt trạng thái TRƯỚC khi đẩy Pancake (note Pancake đọc trạng thái đã chốt).
    expect(updateMany.mock.invocationCallOrder[0]).toBeLessThan(enqueuePush.mock.invocationCallOrder[0]!);
    expect(enqueuePush).toHaveBeenCalledWith('o1');
    expect(alert).toHaveBeenCalledWith('TUBU1', expect.stringContaining('TẠO VẬN ĐƠN TAY'), 'OPS_GOMDON_ALERT', 'WAYBILL_NEEDED');
  });

  it('CREATING kẹt > 60 phút → NEEDS_MANUAL_CHECK có guard + báo KIỂM TRA GOMDON trước khi tạo tay', async () => {
    const old = new Date(Date.now() - 90 * 60_000);
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'o1', code: 'TUBU1', createdAt: old, hasRecyclingPickup: true, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: 'CREATING',
        paymentMethod: 'COD', paymentStatus: 'UNPAID',
      },
    ]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const { svc, enqueuePush, alert } = mk({ order: { findMany, updateMany } });
    await svc.reconcile();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: 'CREATING' },
      data: { gomdonStatus: 'NEEDS_MANUAL_CHECK' },
    });
    expect(enqueuePush).toHaveBeenCalledWith('o1');
    expect(alert).toHaveBeenCalledWith('TUBU1', expect.stringContaining('KIỂM TRA GOMDON'), 'OPS_GOMDON_ALERT', 'WAYBILL_NEEDED');
  });

  it('trả trước CHƯA thanh toán kẹt > 60 phút → AWAITING_PAYMENT (không FAILED) để tiền về vẫn tự đặt vận đơn; không báo động', async () => {
    const old = new Date(Date.now() - 90 * 60_000);
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'o1', code: 'TUBU1', createdAt: old, hasRecyclingPickup: true, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: null,
        status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID',
      },
    ]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const { svc, enqueuePush, alert } = mk({ order: { findMany, updateMany } });
    await svc.reconcile();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: null },
      data: { gomdonStatus: 'AWAITING_PAYMENT' },
    });
    expect(updateMany.mock.calls.some(([a]) => a.data.gomdonStatus === 'FAILED')).toBe(false);
    // Pancake vẫn phải có đơn để đối soát chuyển khoản.
    expect(enqueuePush).toHaveBeenCalledWith('o1');
    expect(alert).not.toHaveBeenCalled();
  });

  it('guard thua (count=0, tiến trình khác vừa đổi trạng thái) → không báo động', async () => {
    const old = new Date(Date.now() - 90 * 60_000);
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'o1', code: 'TUBU1', createdAt: old, hasRecyclingPickup: true, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: null,
        paymentMethod: 'COD', paymentStatus: 'UNPAID',
      },
    ]);
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const { svc, alert } = mk({ order: { findMany, updateMany } });
    await svc.reconcile();
    expect(alert).not.toHaveBeenCalled();
  });

  it('đơn thu gom đã có mã Gomdon / đã chốt FAILED / NOT_CONFIGURED / AWAITING_PAYMENT → đẩy Pancake bình thường', async () => {
    const recent = new Date(Date.now() - 20 * 60_000);
    const findMany = jest.fn().mockResolvedValue([
      { id: 'o2', code: 'TUBU2', createdAt: recent, hasRecyclingPickup: true, gomdonOrderId: '1', gomdonPartnerCode: 'GOM123', gomdonStatus: '1' },
      { id: 'o3', code: 'TUBU3', createdAt: recent, hasRecyclingPickup: true, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: 'FAILED' },
      { id: 'o4', code: 'TUBU4', createdAt: recent, hasRecyclingPickup: true, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: 'NOT_CONFIGURED' },
      { id: 'o5', code: 'TUBU5', createdAt: recent, hasRecyclingPickup: true, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: 'AWAITING_PAYMENT' },
    ]);
    const updateMany = jest.fn();
    const { svc, enqueuePush, alert } = mk({ order: { findMany, updateMany } });
    await svc.reconcile();
    expect(enqueuePush.mock.calls.map((c) => c[0])).toEqual(['o2', 'o3', 'o4', 'o5']);
    expect(writesExceptStamp(updateMany)).toEqual([]);
    expect(alert).not.toHaveBeenCalled();
  });

  it('1 đơn enqueue lỗi → vẫn tiếp tục re-enqueue các đơn còn lại (không dừng cả batch)', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'o1', code: 'TUBU1', hasRecyclingPickup: false },
      { id: 'o2', code: 'TUBU2', hasRecyclingPickup: false },
    ]);
    const enqueuePush = jest.fn().mockRejectedValueOnce(new Error('redis down')).mockResolvedValueOnce(undefined);
    const { svc } = mk({ order: { findMany } }, { enqueuePush });
    await svc.reconcile();
    expect(enqueuePush).toHaveBeenCalledTimes(2);
  });
});

describe('PancakePushReconcileService.reconcile — đơn đại lý còn backorder (C-011)', () => {
  const old = new Date(Date.now() - 20 * 60_000);
  const base = { createdAt: old, hasRecyclingPickup: false, gomdonOrderId: null, gomdonPartnerCode: null, gomdonStatus: null };

  it('đơn DEALER có item backorderedQty=3, tạo 20 phút trước → KHÔNG enqueuePush', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { ...base, id: 'd1', code: 'DLR1', type: 'DEALER', items: [{ backorderedQty: 0 }, { backorderedQty: 3 }] },
    ]);
    const { svc, enqueuePush } = mk({ order: { findMany } });
    await svc.reconcile();
    expect(enqueuePush).not.toHaveBeenCalled();
  });

  it('đơn DEALER đã đủ hàng (backorderedQty=0 hết) → vẫn re-enqueue', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { ...base, id: 'd2', code: 'DLR2', type: 'DEALER', items: [{ backorderedQty: 0 }] },
    ]);
    const { svc, enqueuePush } = mk({ order: { findMany } });
    await svc.reconcile();
    expect(enqueuePush).toHaveBeenCalledWith('d2');
  });

  it('đơn khách lẻ giữ hành vi cũ: vẫn re-enqueue dù item có backorderedQty > 0', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { ...base, id: 'r1', code: 'TUBU1', type: 'RETAIL', items: [{ backorderedQty: 2 }] },
    ]);
    const { svc, enqueuePush } = mk({ order: { findMany } });
    await svc.reconcile();
    expect(enqueuePush).toHaveBeenCalledWith('r1');
  });

  it('truy vấn loại đơn DEALER còn backorder ngay ở where (không chiếm lô BATCH_SIZE)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { svc } = mk({ order: { findMany } });
    await svc.reconcile();
    expect(findMany.mock.calls[0][0].where.AND).toContainEqual({
      NOT: { type: 'DEALER', items: { some: { backorderedQty: { gt: 0 } } } },
    });
  });
});

describe('PancakePushReconcileService.reconcile — đơn cũ, huỷ, thanh toán (PLATFORM-1, PLATFORM-8, PANCAKE-2)', () => {
  it('trả trước qua cổng chưa PAID không chiếm lô (chờ tiền); chuyển khoản chưa PAID vẫn được đẩy', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { svc } = mk({ order: { findMany } });
    await svc.reconcile();
    const not = findMany.mock.calls[0][0].where.AND[1].NOT;
    expect(not.paymentStatus).toEqual({ not: 'PAID' });
    expect(not.paymentMethod.in).toEqual(expect.arrayContaining(['ZALOPAY', 'WALLET']));
    expect(not.paymentMethod.in).not.toContain('BANK_TRANSFER');
  });

  it('đơn còn mở quá 72 giờ chưa lên Pancake → STALE + "Cần xử lý Pancake" (không tự đẩy đơn cũ)', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const { svc, enqueuePush, alert, overdue } = mk(
      { order: { findMany: jest.fn().mockResolvedValue([]), updateMany } },
      { followUps: { overdue: [{ id: 'o9', code: 'TUBU9', createdAt: new Date('2026-10-01') }] } },
    );
    await svc.reconcile();
    expect(overdue.mock.calls[0][0].where.createdAt.lt.getTime()).toBeLessThanOrEqual(Date.now() - 72 * 3_600_000);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'o9', pancakeOrderId: null }), data: { pancakePushStatus: 'STALE' } }));
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ pancakeAttention: expect.stringContaining('KHÔNG tự đẩy nữa') }) }),
    );
    expect(alert).toHaveBeenCalledTimes(1);
    expect(enqueuePush).not.toHaveBeenCalled();
  });

  /** Điều kiện "không có lượt đẩy nào đang giữ quyền": không PUSHING, hoặc PUSHING đã quá hạn thuê (tiến trình chết). */
  const leaseFree = {
    OR: [
      { pancakePushStatus: null },
      { pancakePushStatus: { not: 'PUSHING' } },
      { pancakeLastAttemptAt: null },
      { pancakeLastAttemptAt: { lt: expect.any(Date) } },
    ],
  };

  it('quá 72 giờ nhưng đang PUSHING trong hạn thuê quyền đẩy: không đánh STALE (lượt đang bay sắp ghi kết cục); lần quét sau mới đánh', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const { svc, overdue } = mk(
      { order: { findMany: jest.fn().mockResolvedValue([]), updateMany } },
      { followUps: { overdue: [{ id: 'o9', code: 'TUBU9', createdAt: new Date('2026-10-01') }] } },
    );
    await svc.reconcile();
    // Lọc ngay ở truy vấn (không chiếm lô) và lặp lại ở câu ghi (nguyên tử: lượt đẩy có thể bắt đầu giữa hai câu).
    expect(overdue.mock.calls[0][0].where.AND).toContainEqual(leaseFree);
    const stale = updateMany.mock.calls.find(([a]) => a.data?.pancakePushStatus === 'STALE');
    expect(stale![0].where.AND).toContainEqual(leaseFree);
    const lt = stale![0].where.AND.find((c: { OR?: unknown[] }) => c.OR?.length === 4).OR[3].pancakeLastAttemptAt.lt as Date;
    expect(Date.now() - lt.getTime()).toBeGreaterThanOrEqual(PancakeOrderService.PUSH_LEASE_MS - 1_000);
    expect(Date.now() - lt.getTime()).toBeLessThan(PancakeOrderService.PUSH_LEASE_MS + 5_000);
  });

  it('đơn huỷ chờ huỷ bên Pancake (PENDING/FAILED) → xếp lại job huỷ; cửa sổ tính theo ngày đặt', async () => {
    const { svc, enqueueCancel, cancels } = mk(
      { order: { findMany: jest.fn().mockResolvedValue([]) } },
      { followUps: { cancels: [{ id: 'c1', code: 'TUBU7' }] } },
    );
    await svc.reconcile();
    const where = cancels.mock.calls[0][0].where;
    expect(where).toMatchObject({ status: 'CANCELLED' });
    expect(where.createdAt.gte).toBeInstanceOf(Date);
    expect(where.OR.map((c: { pancakeCancelStatus: string }) => c.pancakeCancelStatus)).toEqual(['PENDING', 'FAILED', 'FAILED']);
    expect(enqueueCancel).toHaveBeenCalledWith('c1');
  });

  it('SYNC-5: huỷ bị Pancake TỪ CHỐI dứt khoát (FAILED) chỉ hỏi lại sau 6 giờ; PENDING và FAILED do mất kết nối vẫn 15 phút một lần', async () => {
    const { svc, cancels } = mk({ order: { findMany: jest.fn().mockResolvedValue([]) } });
    const before = Date.now();
    await svc.reconcile();
    const where = cancels.mock.calls[0][0].where;
    const [pending, failedOther, failedRefused] = where.OR;
    expect(where.updatedAt.lt.getTime()).toBeLessThanOrEqual(before - 15 * 60_000 + 1000);
    expect(pending).toEqual({ pancakeCancelStatus: 'PENDING' });
    expect(failedOther).toEqual({
      pancakeCancelStatus: 'FAILED',
      OR: [{ pancakeSyncError: null }, { NOT: { pancakeSyncError: { startsWith: PANCAKE_CANCEL_REFUSED_PREFIX } } }],
    });
    expect(failedRefused.pancakeCancelStatus).toBe('FAILED');
    expect(failedRefused.pancakeSyncError).toEqual({ startsWith: PANCAKE_CANCEL_REFUSED_PREFIX });
    expect(failedRefused.updatedAt.lt.getTime()).toBeLessThanOrEqual(before - 6 * 3_600_000 + 1000);
  });

  it('SYNC-5: đơn bị đẩy lỗi từ 20 lượt chỉ được cron thử lại mỗi 60 phút (nút "Đẩy lại" đặt lượt về 0)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { svc } = mk({ order: { findMany } });
    const before = Date.now();
    await svc.reconcile();
    const where = findMany.mock.calls[0][0].where;
    const pace = where.AND.find((c: { OR?: { AND?: unknown }[] }) => c.OR?.some((o) => 'AND' in o));
    expect(pace.OR[0].AND[0]).toEqual({ pancakePushAttempts: { lt: 20 } });
    expect(pace.OR[1].pancakeLastAttemptAt.lt.getTime()).toBeLessThanOrEqual(before - 60 * 60_000 + 1000);
  });

  it('hi: lỗi Pancake từ chối dứt khoát (DATA/REJECTED) không được thử mỗi 15 phút: chỉ nhánh chậm (60 phút) cho phép', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { svc } = mk({ order: { findMany } });
    await svc.reconcile();
    const where = findMany.mock.calls[0][0].where;
    const pace = where.AND.find((c: { OR?: { AND?: unknown }[] }) => c.OR?.some((o) => 'AND' in o));
    expect(pace.OR[0].AND[1]).toEqual({ OR: [{ pancakeErrorKind: null }, { pancakeErrorKind: { notIn: ['DATA', 'REJECTED'] } }] });
  });

  it('đơn STALE bị loại khỏi lô tự đẩy ngay ở where (không chiếm lô, không bị đóng dấu lần thử, không xếp job)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { svc } = mk({ order: { findMany } });
    await svc.reconcile();
    const where = findMany.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({ OR: [{ pancakePushStatus: null }, { pancakePushStatus: { not: 'STALE' } }] });
  });

  it('hi: nhóm đơn lỗi cấu hình (CONFIG) bị loại khỏi lô thử lại của cron', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { svc } = mk({ order: { findMany } });
    await svc.reconcile();
    const where = findMany.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({ OR: [{ pancakeErrorKind: null }, { pancakeErrorKind: { notIn: ['CONFIG'] } }] });
  });

  it('hi: 401 hàng loạt chỉ dò bằng MỘT đơn mỗi lượt (take 1), đơn dò được đóng dấu lần thử rồi enqueue', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const t = mk({ order: { findMany: jest.fn().mockResolvedValue([]), updateMany } }, { followUps: { probe: [{ id: 'oc', code: 'TUBUC' }] } });
    await t.svc.reconcile();
    expect(t.probe).toHaveBeenCalledTimes(1);
    expect(t.probe.mock.calls[0][0]).toMatchObject({ take: 1, where: { pancakeErrorKind: 'CONFIG', pancakeOrderId: null } });
    expect(t.enqueuePush).toHaveBeenCalledTimes(1);
    expect(t.enqueuePush).toHaveBeenCalledWith('oc');
    // Mốc lần thử là token hàng rào của lượt đang bay: đơn đang PUSHING trong hạn thuê không được đóng dấu (pushLeaseFreeWhere).
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'oc',
        pancakeOrderId: null,
        AND: [
          {
            OR: [{ pancakePushStatus: null }, { pancakePushStatus: { not: 'PUSHING' } }, { pancakeLastAttemptAt: null }, { pancakeLastAttemptAt: { lt: expect.any(Date) } }],
          },
        ],
      },
      data: { pancakeLastAttemptAt: expect.any(Date) },
    });
  });

  it('hi: không có đơn lỗi cấu hình thì không dò', async () => {
    const t = mk({ order: { findMany: jest.fn().mockResolvedValue([]) } });
    await t.svc.reconcile();
    expect(t.enqueuePush).not.toHaveBeenCalled();
  });

  it('hi: mỗi lượt cron gọi dọn job lỗi đã có kết cục; lỗi dọn không chặn các bước sau', async () => {
    const sweep = jest.fn().mockRejectedValue(new Error('redis'));
    const t = mk({ order: { findMany: jest.fn().mockResolvedValue([]) } }, { sweep });
    await t.svc.reconcile();
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(t.cancels).toHaveBeenCalled();
  });

  it('SYNC-6: cả lô vừa xét được đóng dấu pancakeLastAttemptAt (trừ đơn đang PUSHING) để đơn thoát trước claim không chiếm lô mãi', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'o1', code: 'TUBU1', hasRecyclingPickup: false },
      { id: 'o2', code: 'TUBU2', hasRecyclingPickup: false },
    ]);
    const updateMany = jest.fn().mockResolvedValue({ count: 2 });
    const { svc } = mk({ order: { findMany, updateMany } });
    await svc.reconcile();
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['o1', 'o2'] },
        pancakeOrderId: null,
        OR: [{ pancakePushStatus: null }, { pancakePushStatus: { not: 'PUSHING' } }],
      },
      data: { pancakeLastAttemptAt: expect.any(Date) },
    });
  });

  it('đơn đã lên Pancake, nay PAID mà Pancake chưa biết → xếp job "đã thanh toán"', async () => {
    const { svc, enqueuePayment, payments } = mk(
      { order: { findMany: jest.fn().mockResolvedValue([]) } },
      { followUps: { payments: [{ id: 'p1', code: 'TUBU8' }] } },
    );
    await svc.reconcile();
    expect(payments.mock.calls[0][0].where).toMatchObject({ pancakeOrderId: { not: null }, pancakePaymentSynced: false, paymentStatus: 'PAID' });
    expect(enqueuePayment).toHaveBeenCalledWith('p1');
  });

  it('không quét đơn đối tác tự giao (D4): đơn đó không bao giờ có pancakeOrderId', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { svc } = mk({ order: { findMany } });
    await svc.reconcile();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ fulfiller: 'TUBU' }) }),
    );
  });
});
