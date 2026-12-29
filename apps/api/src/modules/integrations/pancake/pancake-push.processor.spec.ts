import { UnrecoverableError } from 'bullmq';
import { PancakePushProcessor } from './pancake-push.processor';
import type { PancakeOrderService } from './pancake-order.service';
import { PancakeApiError, PancakeCancelRefusedError, PancakeOrderDataError } from './pancake-outbound';
import { ATTENTION_TOTAL_MISMATCH } from './pancake-attention';
import type { PrismaService } from '../../../prisma/prisma.service';
import { baseOrder, fakeOrderDb } from '../../../../test/fakes/pancake-order.fake';

function makeJob(orderId: string, attemptsMade: number, attempts: number, name = 'push') {
  return { name, data: { orderId }, attemptsMade, opts: { attempts } } as never;
}

function mk(overrides: Record<string, jest.Mock> = {}) {
  const svc = {
    pushOrder: jest.fn().mockResolvedValue('pk1'),
    markPushFailure: jest.fn().mockResolvedValue(undefined),
    syncPayment: jest.fn().mockResolvedValue(undefined),
    cancelOnPancake: jest.fn().mockResolvedValue(undefined),
    syncCodSwitch: jest.fn().mockResolvedValue(undefined),
    syncStaffNote: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { svc, proc: new PancakePushProcessor(svc as unknown as PancakeOrderService) };
}

describe('PancakePushProcessor', () => {
  it('job push → pushOrder(orderId)', async () => {
    const { svc, proc } = mk();
    await proc.process(makeJob('o1', 0, 5));
    expect(svc.pushOrder).toHaveBeenCalledWith('o1');
  });

  it('lỗi ở lần KHÔNG phải cuối → ghi lý do (không FAILED) rồi ném tiếp cho BullMQ retry', async () => {
    const { svc, proc } = mk({ pushOrder: jest.fn().mockRejectedValue(new Error('Pancake 500')) });
    await expect(proc.process(makeJob('o1', 0, 5))).rejects.toThrow('Pancake 500');
    expect(svc.markPushFailure).toHaveBeenCalledWith('o1', expect.any(Error), false);
  });

  it('lỗi ở lần CUỐI → chốt FAILED (+ Cần xử lý) rồi vẫn ném để BullMQ đánh dấu failed', async () => {
    const { svc, proc } = mk({ pushOrder: jest.fn().mockRejectedValue(new Error('Pancake 500')) });
    await expect(proc.process(makeJob('o1', 4, 5))).rejects.toThrow('Pancake 500');
    expect(svc.markPushFailure).toHaveBeenCalledWith('o1', expect.any(Error), true);
  });

  it('thiếu dữ liệu người nhận → dừng ngay (UnrecoverableError), báo admin luôn', async () => {
    const { svc, proc } = mk({ pushOrder: jest.fn().mockRejectedValue(new PancakeOrderDataError('thiếu SĐT')) });
    await expect(proc.process(makeJob('o1', 0, 5))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(svc.markPushFailure).toHaveBeenCalledWith('o1', expect.any(PancakeOrderDataError), true);
  });

  it('SYNC-5: Pancake từ chối dứt khoát (4xx) → dừng ngay (UnrecoverableError), chốt FAILED + báo luôn; lỗi tạm (5xx/429/mạng) vẫn thử lại', async () => {
    const refused = mk({ pushOrder: jest.fn().mockRejectedValue(new PancakeApiError('Pancake trả 422 khi tạo đơn: sai SĐT', false)) });
    await expect(refused.proc.process(makeJob('o1', 0, 5))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(refused.svc.markPushFailure).toHaveBeenCalledWith('o1', expect.any(PancakeApiError), true);

    for (const err of [new PancakeApiError('Pancake trả 503', true), new PancakeApiError('Pancake trả 429', true), new Error('ECONNRESET')]) {
      const transient = mk({ pushOrder: jest.fn().mockRejectedValue(err) });
      const failure = await transient.proc.process(makeJob('o1', 0, 5)).catch((e: unknown) => e);
      expect(failure).toBe(err);
      expect(failure).not.toBeInstanceOf(UnrecoverableError);
      expect(transient.svc.markPushFailure).toHaveBeenCalledWith('o1', err, false);
    }
  });

  it('401/403 (khoá API sai) → dừng ngay, không thử lại 4 lần nữa; 409/425 (tạm) vẫn thử lại', async () => {
    for (const status of [401, 403]) {
      const cfg = mk({ pushOrder: jest.fn().mockRejectedValue(new PancakeApiError(`Pancake trả ${status} khi tạo đơn`, false, false, status)) });
      await expect(cfg.proc.process(makeJob('o1', 0, 5))).rejects.toBeInstanceOf(UnrecoverableError);
      expect(cfg.svc.markPushFailure).toHaveBeenCalledWith('o1', expect.any(PancakeApiError), true);
    }
    for (const status of [409, 425]) {
      const err = new PancakeApiError(`Pancake trả ${status} khi tạo đơn`, true, false, status);
      const tmp = mk({ pushOrder: jest.fn().mockRejectedValue(err) });
      const failure = await tmp.proc.process(makeJob('o1', 0, 5)).catch((e: unknown) => e);
      expect(failure).not.toBeInstanceOf(UnrecoverableError);
      expect(tmp.svc.markPushFailure).toHaveBeenCalledWith('o1', err, false);
    }
  });

  it('SYNC-5: huỷ bị Pancake từ chối dứt khoát → UnrecoverableError (không thử lại 4 lần nữa); mất kết nối vẫn ném nguyên lỗi để BullMQ thử lại', async () => {
    const refused = mk({ cancelOnPancake: jest.fn().mockRejectedValue(new PancakeCancelRefusedError('Pancake trả 400', 8)) });
    await expect(refused.proc.process(makeJob('o1', 0, 5, 'cancel'))).rejects.toBeInstanceOf(UnrecoverableError);

    const err = new PancakeApiError('ECONNRESET', true);
    const down = mk({ cancelOnPancake: jest.fn().mockRejectedValue(err) });
    await expect(down.proc.process(makeJob('o1', 0, 5, 'cancel'))).rejects.toBe(err);
  });

  it('job thanh toán gặp 401/403 → dừng ngay (UnrecoverableError), lỗi tạm vẫn ném nguyên để BullMQ thử lại', async () => {
    const cfg = mk({ syncPayment: jest.fn().mockRejectedValue(new PancakeApiError('Pancake trả 401', false, false, 401)) });
    await expect(cfg.proc.process(makeJob('o1', 0, 5, 'payment'))).rejects.toBeInstanceOf(UnrecoverableError);
    const err = new PancakeApiError('Pancake trả 503', true, false, 503);
    const tmp = mk({ syncPayment: jest.fn().mockRejectedValue(err) });
    const failure = await tmp.proc.process(makeJob('o1', 0, 5, 'payment')).catch((e: unknown) => e);
    expect(failure).toBe(err);
  });

  it('job cancel / payment → gọi đúng handler kèm cờ lần cuối', async () => {
    const { svc, proc } = mk();
    await proc.process(makeJob('o1', 4, 5, 'cancel'));
    await proc.process(makeJob('o2', 0, 5, 'payment'));
    expect(svc.cancelOnPancake).toHaveBeenCalledWith('o1', true);
    expect(svc.syncPayment).toHaveBeenCalledWith('o2', false);
    expect(svc.pushOrder).not.toHaveBeenCalled();
  });
});

describe('PancakePushProcessor — job cancel xong thì đơn rời "Cần xử lý Pancake"', () => {
  const run = async (row: Record<string, unknown>) => {
    const t = fakeOrderDb([baseOrder({ pancakeOrderId: 'pk-1', pancakeAttention: ATTENTION_TOTAL_MISMATCH, ...row })]);
    const { svc } = mk();
    await new PancakePushProcessor(svc as unknown as PancakeOrderService, t.prisma as unknown as PrismaService).process(makeJob('o1', 0, 5, 'cancel'));
    return t.row().pancakeAttention;
  };
  it('đã huỷ cả hai bên: gỡ; Pancake chưa huỷ, đã giao vận chuyển, hay đơn Tubu còn mở: giữ', async () => {
    expect(await run({ status: 'CANCELLED', pancakeCancelStatus: 'CANCELLED' })).toBeNull();
    expect(await run({ status: 'CANCELLED', pancakeCancelStatus: 'NOT_FOUND' })).toBeNull();
    for (const row of [
      { status: 'CANCELLED', pancakeCancelStatus: 'PENDING' },
      { status: 'CANCELLED', pancakeCancelStatus: 'TOO_LATE' },
      { status: 'CONFIRMED', pancakeCancelStatus: 'CANCELLED' },
    ]) {
      expect(await run(row)).toBe(ATTENTION_TOTAL_MISMATCH);
    }
  });
});

describe('PancakePushProcessor — job cod-switch (khách đổi chuyển khoản sang COD)', () => {
  it('gọi syncCodSwitch, cờ lượt cuối đúng theo số lần thử', async () => {
    const { svc, proc } = mk({ syncCodSwitch: jest.fn().mockResolvedValue(undefined) });
    await proc.process(makeJob('o1', 0, 5, 'cod-switch'));
    await proc.process(makeJob('o1', 4, 5, 'cod-switch'));
    expect(svc.syncCodSwitch).toHaveBeenNthCalledWith(1, 'o1', false);
    expect(svc.syncCodSwitch).toHaveBeenNthCalledWith(2, 'o1', true);
    expect(svc.pushOrder).not.toHaveBeenCalled();
    expect(svc.syncPayment).not.toHaveBeenCalled();
  });

  it('lỗi tạm: ném tiếp cho BullMQ thử lại; khoá API sai (401): dừng hẳn', async () => {
    const transient = mk({ syncCodSwitch: jest.fn().mockRejectedValue(new PancakeApiError('Pancake 503', true, false, 503)) });
    await expect(transient.proc.process(makeJob('o1', 0, 5, 'cod-switch'))).rejects.toBeInstanceOf(PancakeApiError);
    const config = mk({ syncCodSwitch: jest.fn().mockRejectedValue(new PancakeApiError('Pancake trả 401', false, false, 401)) });
    await expect(config.proc.process(makeJob('o1', 0, 5, 'cod-switch'))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(config.svc.markPushFailure).not.toHaveBeenCalled();
  });
});

describe('PancakePushProcessor — job staff-note (ghi chú nội bộ cho kho)', () => {
  it('gọi syncStaffNote(orderId, cờ lượt cuối) và KHÔNG rơi xuống pushOrder / handler khác', async () => {
    const { svc, proc } = mk();
    await proc.process(makeJob('o1', 0, 5, 'staff-note'));
    await proc.process(makeJob('o2', 4, 5, 'staff-note'));
    expect(svc.syncStaffNote.mock.calls).toEqual([
      ['o1', false],
      ['o2', true],
    ]);
    expect(svc.pushOrder).not.toHaveBeenCalled();
    expect(svc.markPushFailure).not.toHaveBeenCalled();
    expect(svc.syncPayment).not.toHaveBeenCalled();
    expect(svc.cancelOnPancake).not.toHaveBeenCalled();
    expect(svc.syncCodSwitch).not.toHaveBeenCalled();
  });

  it('lỗi tạm (5xx/429/mạng, hay ghi chú vừa đổi) → ném nguyên lỗi cho BullMQ thử lại, không ghi lỗi đẩy đơn', async () => {
    for (const err of [new PancakeApiError('Pancake trả 503', true, false, 503), new PancakeApiError('Pancake trả 429', true, false, 429), new Error('ECONNRESET'), new Error('ghi chú kho vừa đổi')]) {
      const { svc, proc } = mk({ syncStaffNote: jest.fn().mockRejectedValue(err) });
      const failure = await proc.process(makeJob('o1', 0, 5, 'staff-note')).catch((e: unknown) => e);
      expect(failure).toBe(err);
      expect(failure).not.toBeInstanceOf(UnrecoverableError);
      expect(svc.pushOrder).not.toHaveBeenCalled();
      expect(svc.markPushFailure).not.toHaveBeenCalled();
    }
  });

  it('khoá API sai (401/403) → UnrecoverableError, không thử lại, vẫn không đẩy đơn', async () => {
    for (const status of [401, 403]) {
      const { svc, proc } = mk({ syncStaffNote: jest.fn().mockRejectedValue(new PancakeApiError(`Pancake trả ${status}`, false, false, status)) });
      await expect(proc.process(makeJob('o1', 0, 5, 'staff-note'))).rejects.toBeInstanceOf(UnrecoverableError);
      expect(svc.pushOrder).not.toHaveBeenCalled();
      expect(svc.markPushFailure).not.toHaveBeenCalled();
    }
  });
});
