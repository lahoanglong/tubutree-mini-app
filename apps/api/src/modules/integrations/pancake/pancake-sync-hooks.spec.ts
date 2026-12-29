import { PancakeHandedOverError, PancakeSyncHooks, PancakeUnreachableError } from './pancake-sync-hooks';
import { PancakeApiError } from './pancake-outbound';
import {
  ATTENTION_COD_RETURN_UNVERIFIED,
  ATTENTION_COD_SWITCH_PENDING,
  ATTENTION_CUSTOMER_EDIT_PENDING,
  ATTENTION_PAYMENT_PENDING,
  ATTENTION_PUSH_FAILED,
  ATTENTION_TOTAL_MISMATCH,
  ATTENTION_UNDERPAID,
} from './pancake-attention';
import { PANCAKE_DELETED_REASON } from './pancake-status.map';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { PancakeClient } from './pancake.client';
import { baseOrder, fakeOrderDb, fakeQueue } from '../../../../test/fakes/pancake-order.fake';
import { registerOrderMirrorTouch } from '../mss/mss-order-mirror.touch';

function setup(order: Record<string, unknown> = {}, client: Record<string, unknown> = {}) {
  const db = fakeOrderDb([baseOrder(order)]);
  const c = {
    isConfigured: jest.fn().mockReturnValue(true),
    getOrder: jest.fn().mockResolvedValue({ id: 'pk-1', status: 1 }),
    updateOrder: jest.fn().mockResolvedValue({ id: 'pk-1', status: 6 }),
    searchOrders: jest.fn().mockResolvedValue([]),
    ...client,
  };
  const queue = fakeQueue();
  const alerts = { alert: jest.fn().mockResolvedValue(undefined) };
  const hooks = new PancakeSyncHooks(db.prisma as unknown as PrismaService, c as unknown as PancakeClient, queue as never, alerts as never);
  return { ...db, client: c, queue, alerts, hooks };
}

const subject = (o: Record<string, unknown>) => ({ id: 'o1', code: 'TUBU1', pancakeOrderId: null, pancakePushClaimedAt: null, ...o }) as never;

describe('PancakeSyncHooks.precheckCancel (D1)', () => {
  it('chưa từng lên Pancake → NONE, không gọi Pancake', async () => {
    const t = setup();
    expect(await t.hooks.precheckCancel(subject({}), 'INTERACTIVE')).toEqual({ kind: 'NONE' });
    expect(t.client.getOrder).not.toHaveBeenCalled();
  });

  it('Pancake chưa gửi hàng → PUT status 6 với timeout ngắn, CONFIRMED', async () => {
    const t = setup();
    const d = await t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-1' }), 'INTERACTIVE');
    expect(d).toEqual({ kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: 'pk-1' });
    expect(t.client.getOrder).toHaveBeenCalledWith('pk-1', { timeoutMs: PancakeSyncHooks.CANCEL_TIMEOUT_MS });
    expect(t.client.updateOrder).toHaveBeenCalledWith('pk-1', { status: 6 }, { timeoutMs: PancakeSyncHooks.CANCEL_TIMEOUT_MS });
  });

  it.each([2, 3, 4, 5, 15, 16])('Pancake ở trạng thái %s (đã bàn giao vận chuyển) → từ chối huỷ', async (status) => {
    const t = setup({}, { getOrder: jest.fn().mockResolvedValue({ id: 'pk-1', status }) });
    const err = await t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-1' }), 'INTERACTIVE').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PancakeHandedOverError);
    expect((err as Error).message).toBe('Đơn đã bàn giao cho đơn vị vận chuyển, bạn liên hệ CSKH');
    expect(t.client.updateOrder).not.toHaveBeenCalled();
  });

  it('Pancake không còn đơn → CONFIRMED NOT_FOUND', async () => {
    const t = setup({}, { getOrder: jest.fn().mockResolvedValue(null) });
    expect(await t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-1' }), 'INTERACTIVE')).toMatchObject({ kind: 'CONFIRMED', cancelStatus: 'NOT_FOUND' });
  });

  it('cron (BACKGROUND): Pancake không phản hồi → DEFERRED; các lần sau trong 60s đi thẳng đường hoãn (không treo cron)', async () => {
    const t = setup({}, { getOrder: jest.fn().mockRejectedValue(new PancakeApiError('timeout of 5000ms exceeded', true)) });
    expect(await t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-1' }), 'BACKGROUND')).toMatchObject({ kind: 'DEFERRED' });
    expect(await t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-2' }), 'BACKGROUND')).toMatchObject({
      kind: 'DEFERRED',
      reason: 'Pancake vừa không phản hồi',
    });
    expect(t.client.getOrder).toHaveBeenCalledTimes(1);
  });

  describe('người bấm huỷ (INTERACTIVE) — không hỏi được Pancake thì từ chối, không huỷ (R3-CANCEL-1, R2-PANCAKE-1)', () => {
    it.each([
      ['timeout', new PancakeApiError('timeout of 5000ms exceeded', true)],
      ['lỗi mạng', new Error('socket hang up')],
      ['Pancake 401', new PancakeApiError('Pancake trả 401 khi đọc đơn: unauthorized', false)],
    ])('%s → PancakeUnreachableError "Kho chưa phản hồi…"', async (_label, failure) => {
      const t = setup({}, { getOrder: jest.fn().mockRejectedValue(failure) });
      const err = await t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-1' }), 'INTERACTIVE').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(PancakeUnreachableError);
      expect((err as Error).message).toBe('Kho chưa phản hồi, bạn thử lại sau ít phút');
      expect(t.client.updateOrder).not.toHaveBeenCalled();
    });

    it('Pancake chưa cấu hình mà đơn đã lên Pancake → từ chối', async () => {
      const t = setup({}, { isConfigured: jest.fn().mockReturnValue(false) });
      await expect(t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-1' }), 'INTERACTIVE')).rejects.toBeInstanceOf(PancakeUnreachableError);
    });

    it('đơn chưa lên Pancake → vẫn NONE dù Pancake chưa cấu hình (huỷ bình thường)', async () => {
      const t = setup({}, { isConfigured: jest.fn().mockReturnValue(false) });
      expect(await t.hooks.precheckCancel(subject({}), 'INTERACTIVE')).toEqual({ kind: 'NONE' });
    });

    it('khoảng nghỉ 60s sau một lần timeout (ở đơn khác) KHÔNG áp cho người bấm: vẫn hỏi Pancake và thấy đã gửi hàng', async () => {
      const getOrder = jest
        .fn()
        .mockRejectedValueOnce(new PancakeApiError('timeout of 5000ms exceeded', true))
        .mockResolvedValue({ id: 'pk-2', status: 2 });
      const t = setup({}, { getOrder });
      await expect(t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-1' }), 'BACKGROUND')).resolves.toMatchObject({ kind: 'DEFERRED' });
      await expect(t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-2' }), 'INTERACTIVE')).rejects.toBeInstanceOf(PancakeHandedOverError);
      expect(getOrder).toHaveBeenCalledTimes(2);
      // Cron vẫn giữ khoảng nghỉ của mình.
      expect(await t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-3' }), 'BACKGROUND')).toMatchObject({ reason: 'Pancake vừa không phản hồi' });
    });

    it('Pancake trả lời "chưa gửi hàng" nhưng từ chối lệnh huỷ → DEFERRED (trạng thái đã biết, job thử lại)', async () => {
      const t = setup(
        {},
        {
          getOrder: jest.fn().mockResolvedValue({ id: 'pk-1', status: 1 }),
          updateOrder: jest.fn().mockRejectedValue(new PancakeApiError('Pancake trả 400 khi cập nhật đơn: locked', false)),
        },
      );
      expect(await t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-1' }), 'INTERACTIVE')).toMatchObject({ kind: 'DEFERRED' });
    });

    it('Pancake trả 409 dứt khoát cho lệnh huỷ → DEFERRED, không PancakeUnreachableError, không bật unreachableUntil (đơn vẫn huỷ ở Tubu)', async () => {
      const t = setup({}, { updateOrder: jest.fn().mockRejectedValue(new PancakeApiError('Pancake trả 409 khi cập nhật đơn', false, false, 409)) });
      const d = await t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-1' }), 'INTERACTIVE');
      expect(d.kind).toBe('DEFERRED');
      expect((t.hooks as unknown as { unreachableUntil: number }).unreachableUntil).toBe(0);
    });

    it('Pancake trả 425 cho lệnh huỷ → DEFERRED, không bật unreachableUntil', async () => {
      const t = setup({}, { updateOrder: jest.fn().mockRejectedValue(new PancakeApiError('Pancake trả 425 khi cập nhật đơn', false, false, 425)) });
      const d = await t.hooks.precheckCancel(subject({ pancakeOrderId: 'pk-1' }), 'INTERACTIVE');
      expect(d.kind).toBe('DEFERRED');
      expect((t.hooks as unknown as { unreachableUntil: number }).unreachableUntil).toBe(0);
    });

    it('nhiều đơn cùng mã trên Pancake, một đơn đã gửi hàng → từ chối như đã bàn giao', async () => {
      const t = setup(
        {},
        {
          searchOrders: jest.fn().mockResolvedValue([
            { id: 1, status: 1, custom_id: 'TUBU1' },
            { id: 2, status: 2, custom_id: 'TUBU1' },
          ]),
        },
      );
      await expect(t.hooks.precheckCancel(subject({ pancakePushClaimedAt: new Date() }), 'INTERACTIVE')).rejects.toBeInstanceOf(
        PancakeHandedOverError,
      );
    });
  });

  it('chỉ có mốc đẩy (chưa rõ id) → tra theo mã; không thấy → NOT_FOUND; thấy → huỷ đơn đó', async () => {
    const a = setup();
    expect(await a.hooks.precheckCancel(subject({ pancakePushClaimedAt: new Date() }), 'INTERACTIVE')).toMatchObject({ kind: 'CONFIRMED', cancelStatus: 'NOT_FOUND' });
    const b = setup({}, { searchOrders: jest.fn().mockResolvedValue([{ id: 88, status: 0, custom_id: 'TUBU1' }]) });
    expect(await b.hooks.precheckCancel(subject({ pancakePushClaimedAt: new Date() }), 'INTERACTIVE')).toEqual({
      kind: 'CONFIRMED',
      cancelStatus: 'CANCELLED',
      pancakeOrderId: '88',
    });
  });
});

describe('PancakeSyncHooks.precheckCancel — đơn Pancake khớp mã nhưng mã đơn Pancake không đọc được (W11)', () => {
  const UNREADABLE: [string, unknown][] = [
    ['số lẻ 1.5', 1.5],
    ['chuỗi rỗng', ''],
    ['object', { a: 1 }],
    ['2**60 (quá 2^53)', 2 ** 60],
    ['thiếu', undefined],
  ];

  it.each(UNREADABLE)('đơn còn sống id %s → DEFERRED, không chốt NOT_FOUND, không huỷ', async (_label, id) => {
    const t = setup({}, { searchOrders: jest.fn().mockResolvedValue([{ id, status: 1, custom_id: 'TUBU1' }]) });
    for (const mode of ['INTERACTIVE', 'BACKGROUND'] as const) {
      expect(await t.hooks.precheckCancel(subject({ pancakePushClaimedAt: new Date() }), mode)).toMatchObject({ kind: 'DEFERRED' });
    }
    expect(t.client.updateOrder).not.toHaveBeenCalled();
  });

  it('đơn id rác đã gửi hàng → từ chối như đã bàn giao (không cần mã đơn để biết hàng đã đi)', async () => {
    const t = setup({}, { searchOrders: jest.fn().mockResolvedValue([{ id: {}, status: 2, custom_id: 'TUBU1' }]) });
    await expect(t.hooks.precheckCancel(subject({ pancakePushClaimedAt: new Date() }), 'INTERACTIVE')).rejects.toBeInstanceOf(PancakeHandedOverError);
  });

  it('đơn id rác nhưng đã huỷ bên Pancake, hoặc mã đơn khác → không chặn: NOT_FOUND', async () => {
    const t = setup(
      {},
      {
        searchOrders: jest.fn().mockResolvedValue([
          { id: {}, status: 6, custom_id: 'TUBU1' },
          { id: {}, status: 1, custom_id: 'TUBU9' },
        ]),
      },
    );
    expect(await t.hooks.precheckCancel(subject({ pancakePushClaimedAt: new Date() }), 'INTERACTIVE')).toMatchObject({ kind: 'CONFIRMED', cancelStatus: 'NOT_FOUND' });
  });

  it('hai đơn sống, một id rác → DEFERRED', async () => {
    const t = setup(
      {},
      {
        searchOrders: jest.fn().mockResolvedValue([
          { id: 7, status: 1, custom_id: 'TUBU1' },
          { id: {}, status: 1, custom_id: 'TUBU1' },
        ]),
      },
    );
    expect(await t.hooks.precheckCancel(subject({ pancakePushClaimedAt: new Date() }), 'INTERACTIVE')).toMatchObject({ kind: 'DEFERRED' });
  });
});

describe('PancakeSyncHooks.afterLocalCancel — job push lỗi (hi)', () => {
  it('đơn chưa từng lên Pancake (return sớm) vẫn gỡ job push đã lỗi; job đang chạy thì giữ', async () => {
    const t = setup();
    const failed = { getState: jest.fn().mockResolvedValue('failed'), remove: jest.fn().mockResolvedValue(undefined) };
    t.queue.getJob.mockResolvedValue(failed);
    expect(await t.hooks.afterLocalCancel('o1')).toBe(true);
    expect(t.queue.getJob).toHaveBeenCalledWith('o1');
    expect(failed.remove).toHaveBeenCalledTimes(1);

    const active = { getState: jest.fn().mockResolvedValue('active'), remove: jest.fn() };
    t.queue.getJob.mockResolvedValue(active);
    await t.hooks.afterLocalCancel('o1');
    expect(active.remove).not.toHaveBeenCalled();
  });

  it('lỗi Redis khi gỡ không làm hỏng việc huỷ', async () => {
    const t = setup();
    t.queue.getJob.mockRejectedValue(new Error('redis'));
    await expect(t.hooks.afterLocalCancel('o1')).resolves.toBe(true);
  });
});

describe('PancakeSyncHooks.afterLocalCancel', () => {
  it('CONFIRMED → ghi kết quả + id tìm được, không xếp job', async () => {
    const t = setup({ status: 'CANCELLED', pancakePushClaimedAt: new Date() });
    await t.hooks.afterLocalCancel('o1', { kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: '88' });
    expect(t.row()).toMatchObject({ pancakeCancelStatus: 'CANCELLED', pancakeOrderId: '88', pancakePushClaimedAt: null });
    expect(t.queue.add).not.toHaveBeenCalled();
  });

  it('CONFIRMED: đã huỷ cả hai bên thì rời "Cần xử lý Pancake" (lệch tổng tiền, chưa đẩy, chưa sửa xong...); việc tiền thật còn chờ thì ở lại', async () => {
    const confirmed = { kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: '88' } as const;
    const after = async (pancakeAttention: string) => {
      const t = setup({ status: 'CANCELLED', pancakeOrderId: '88', pancakeAttention, pancakeAttentionAt: new Date() });
      expect(await t.hooks.afterLocalCancel('o1', confirmed)).toBe(true);
      return t.row();
    };
    const mismatch = `${ATTENTION_TOTAL_MISMATCH}: Pancake 120.000đ, Tubu 100.000đ`;
    for (const moot of [mismatch, `${ATTENTION_PUSH_FAILED}: thiếu SĐT`, `${ATTENTION_CUSTOMER_EDIT_PENDING}: timeout`, `${mismatch} | ${ATTENTION_COD_SWITCH_PENDING}`]) {
      expect(await after(moot)).toMatchObject({ pancakeAttention: null, pancakeAttentionAt: null });
    }
    expect((await after(PANCAKE_DELETED_REASON)).pancakeAttention).toBeNull();
    // Còn người phải quyết tiền thì con số lệch là thứ họ cần đọc.
    for (const money of [`${ATTENTION_UNDERPAID} 20.000đ`, ATTENTION_COD_RETURN_UNVERIFIED]) {
      expect((await after(`${mismatch} | ${ATTENTION_PUSH_FAILED} | ${money}`)).pancakeAttention).toBe(`${mismatch} | ${money}`);
    }
  });

  it.each(['PAID', 'REFUNDED'])('CONFIRMED, đơn đã thu tiền (%s): dòng lệch tổng tiền ở lại vì tiền hoàn tính theo tổng của Tubu, có thể hoàn dư', async (paymentStatus) => {
    const mismatch = `${ATTENTION_TOTAL_MISMATCH}: Pancake 400.000đ, Tubu 500.000đ`;
    const t = setup({ status: 'CANCELLED', paymentMethod: 'BANK_TRANSFER', paymentStatus, pancakeOrderId: '88', pancakeAttention: `${mismatch} | ${ATTENTION_PAYMENT_PENDING}` });
    await t.hooks.afterLocalCancel('o1', { kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: '88' });
    expect(t.row().pancakeAttention).toBe(mismatch);
  });

  it('NONE: đơn chưa từng lên Pancake thì "Chưa đẩy được" hết nghĩa; lần đẩy có thể đã tạo đơn thì giữ', async () => {
    const reason = `${ATTENTION_PUSH_FAILED}: thiếu SĐT`;
    const never = setup({ status: 'CANCELLED', pancakeAttention: reason });
    expect(await never.hooks.afterLocalCancel('o1', { kind: 'NONE' })).toBe(true);
    expect(never.row()).toMatchObject({ pancakeAttention: null, pancakeCancelStatus: null });
    const maybe = setup({ status: 'CANCELLED', pancakeAttention: reason, pancakePushClaimedAt: new Date() });
    await maybe.hooks.afterLocalCancel('o1', { kind: 'NONE' });
    expect(maybe.row()).toMatchObject({ pancakeAttention: reason, pancakeCancelStatus: 'PENDING' });
  });

  it('CONFIRMED mà gỡ dòng "Cần xử lý" lỗi: lần huỷ vẫn tính là xong, không bắt người gọi chạy lại', async () => {
    const t = setup({ status: 'CANCELLED', pancakeOrderId: '88', pancakeAttention: ATTENTION_TOTAL_MISMATCH });
    t.prisma.order.findUnique.mockRejectedValueOnce(new Error('P2024'));
    await expect(t.hooks.afterLocalCancel('o1', { kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: '88' })).resolves.toBe(true);
    expect(t.row().pancakeCancelStatus).toBe('CANCELLED');
  });

  it('DEFERRED → PENDING + "Cần xử lý Pancake" + job huỷ có retry', async () => {
    const t = setup({ status: 'CANCELLED', pancakeOrderId: 'pk-1' });
    await t.hooks.afterLocalCancel('o1', { kind: 'DEFERRED', reason: 'timeout' });
    expect(t.row().pancakeCancelStatus).toBe('PENDING');
    expect(t.row().pancakeAttention).toContain('CHƯA huỷ được trên Pancake');
    expect(t.queue.added).toEqual([{ name: 'cancel', data: { orderId: 'o1' }, opts: { jobId: 'cancel-o1' } }]);
  });

  it('huỷ không qua cổng (Gomdon/hệ thống) mà đơn đã lên Pancake → xếp job huỷ (không cờ)', async () => {
    const t = setup({ status: 'CANCELLED', pancakeOrderId: 'pk-1' });
    await t.hooks.afterLocalCancel('o1');
    expect(t.row().pancakeAttention).toBeNull();
    expect(t.queue.added.map((j) => j.name)).toEqual(['cancel']);
  });

  it('NONE / chưa lên Pancake → không làm gì', async () => {
    const t = setup({ status: 'CANCELLED' });
    await t.hooks.afterLocalCancel('o1', { kind: 'NONE' });
    await t.hooks.afterLocalCancel('o1');
    expect(t.row().pancakeCancelStatus).toBeNull();
    expect(t.queue.add).not.toHaveBeenCalled();
  });

  it('NONE lúc hỏi nhưng lần đẩy song song vừa tạo đơn Pancake → vẫn xếp job huỷ', async () => {
    const t = setup({ status: 'CANCELLED', pancakeOrderId: 'pk-late' });
    await t.hooks.afterLocalCancel('o1', { kind: 'NONE' });
    expect(t.row().pancakeCancelStatus).toBe('PENDING');
    expect(t.queue.added.map((j) => j.name)).toEqual(['cancel']);
  });

  it('CONFIRMED (tra theo mã không thấy) nhưng lần đẩy vừa lưu id khác → không ghi NOT_FOUND, xếp job huỷ', async () => {
    const t = setup({ status: 'CANCELLED', pancakeOrderId: 'pk-late' });
    await t.hooks.afterLocalCancel('o1', { kind: 'CONFIRMED', cancelStatus: 'NOT_FOUND', pancakeOrderId: null });
    expect(t.row().pancakeCancelStatus).toBe('PENDING');
    expect(t.queue.added.map((j) => j.name)).toEqual(['cancel']);
  });

  it('lỗi xếp job không ném ra (huỷ đã commit; cron cứu hộ quét PENDING)', async () => {
    const t = setup({ status: 'CANCELLED', pancakeOrderId: 'pk-1' });
    t.queue.add.mockRejectedValue(new Error('redis down'));
    await expect(t.hooks.afterLocalCancel('o1')).resolves.toBe(true);
    expect(t.row().pancakeCancelStatus).toBe('PENDING');
  });

  it('Q19: đã đặt PENDING thì trả true (cron quét PENDING lo); lỗi TRƯỚC khi đặt PENDING trả false để người gọi không ghi mốc xong', async () => {
    const queued = setup({ status: 'CANCELLED', pancakeOrderId: 'pk-1' });
    await expect(queued.hooks.afterLocalCancel('o1')).resolves.toBe(true);

    const blip = setup({ status: 'CANCELLED', pancakeOrderId: 'pk-1' });
    blip.prisma.order.findUnique.mockRejectedValueOnce(new Error('P2024: hết kết nối trong pool'));
    await expect(blip.hooks.afterLocalCancel('o1')).resolves.toBe(false);
    expect(blip.row().pancakeCancelStatus).toBeNull();

    const updateBlip = setup({ status: 'CANCELLED', pancakeOrderId: 'pk-1' });
    updateBlip.prisma.order.update.mockRejectedValueOnce(new Error('P2024'));
    await expect(updateBlip.hooks.afterLocalCancel('o1', { kind: 'DEFERRED', reason: 'timeout' })).resolves.toBe(false);
    expect(updateBlip.queue.add).not.toHaveBeenCalled();

    const settleBlip = setup({ status: 'CANCELLED', pancakeOrderId: 'pk-1' });
    settleBlip.prisma.order.updateMany.mockRejectedValueOnce(new Error('P2024'));
    await expect(settleBlip.hooks.afterLocalCancel('o1', { kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: 'pk-1' })).resolves.toBe(false);
  });

  it('Q19: không có gì để huỷ trên Pancake (chưa lên / đơn gian hàng tự giao) trả true, không phải lỗi', async () => {
    const none = setup({ status: 'CANCELLED' });
    await expect(none.hooks.afterLocalCancel('o1', { kind: 'NONE' })).resolves.toBe(true);
    const merchant = setup({ fulfiller: 'MERCHANT', status: 'CANCELLED', pancakePushClaimedAt: new Date() });
    await expect(merchant.hooks.afterLocalCancel('o1')).resolves.toBe(true);
  });
});

describe('PancakeSyncHooks.afterPaid', () => {
  it('xếp job thanh toán; lỗi không ném', async () => {
    const t = setup();
    await t.hooks.afterPaid('o1');
    expect(t.queue.added).toEqual([{ name: 'payment', data: { orderId: 'o1' }, opts: { jobId: 'payment-o1' } }]);
    t.queue.add.mockRejectedValue(new Error('redis down'));
    await expect(t.hooks.afterPaid('o1')).resolves.toBeUndefined();
  });
});

describe('PancakeSyncHooks — đơn gian hàng đối tác tự giao (D4) không chạm Pancake', () => {
  it('precheckCancel đơn MERCHANT → NONE, không hỏi Pancake kể cả khi cột Pancake có dấu vết lạ', async () => {
    const t = setup({ fulfiller: 'MERCHANT' });
    expect(await t.hooks.precheckCancel(subject({ fulfiller: 'MERCHANT', pancakePushClaimedAt: new Date() }), 'INTERACTIVE')).toEqual({ kind: 'NONE' });
    expect(t.client.searchOrders).not.toHaveBeenCalled();
    expect(t.client.getOrder).not.toHaveBeenCalled();
  });

  it('afterLocalCancel đơn MERCHANT → không xếp job huỷ, không ghi pancakeCancelStatus', async () => {
    const t = setup({ fulfiller: 'MERCHANT', status: 'CANCELLED', pancakePushClaimedAt: new Date() });
    await t.hooks.afterLocalCancel('o1', { kind: 'NONE' });
    await t.hooks.afterLocalCancel('o1');
    expect(t.queue.added).toEqual([]);
    expect(t.row().pancakeCancelStatus).toBeNull();
  });

  it('afterPaid đơn MERCHANT → không xếp job thanh toán Pancake; đơn TUBU thì có', async () => {
    const m = setup({ fulfiller: 'MERCHANT' });
    await m.hooks.afterPaid('o1');
    expect(m.queue.added).toEqual([]);
    const t = setup();
    await t.hooks.afterPaid('o1');
    expect(t.queue.added.map((j) => j.name)).toEqual(['payment']);
  });
});

describe('PancakeSyncHooks.afterCodSwitch', () => {
  it('xếp job cod-switch cho đơn kho Tubu', async () => {
    const t = setup({ pancakeOrderId: 'pk-1' });
    await t.hooks.afterCodSwitch('o1');
    expect(t.queue.added).toEqual([expect.objectContaining({ name: 'cod-switch', data: { orderId: 'o1' } })]);
  });

  it('gian hàng đối tác tự giao: không xếp gì', async () => {
    const t = setup({ fulfiller: 'MERCHANT', pancakeOrderId: null });
    await t.hooks.afterCodSwitch('o1');
    expect(t.queue.added).toEqual([]);
  });

  it('xếp lỗi mà đơn đã lên Pancake → "Cần xử lý Pancake" để sửa tay ghi chú; chưa lên thì thôi (lần đẩy sau dựng thân COD)', async () => {
    const onPancake = setup({ pancakeOrderId: 'pk-1' });
    onPancake.queue.add.mockRejectedValue(new Error('redis down'));
    await expect(onPancake.hooks.afterCodSwitch('o1')).resolves.toBeUndefined();
    expect(onPancake.row().pancakeAttention).toEqual(expect.stringContaining('thu COD'));

    const notYet = setup({ pancakeOrderId: null });
    notYet.queue.add.mockRejectedValue(new Error('redis down'));
    await expect(notYet.hooks.afterCodSwitch('o1')).resolves.toBeUndefined();
    expect(notYet.row().pancakeAttention ?? null).toBeNull();
  });
});

describe('PancakeSyncHooks: đọc đơn lỗi không làm mất lệnh im lặng (P-T-409)', () => {
  const failLookup = (t: ReturnType<typeof setup>) => {
    const log = {
      error: jest.spyOn((t.hooks as unknown as { logger: { error: (m: string) => void } }).logger, 'error').mockImplementation(() => undefined),
      warn: jest.spyOn((t.hooks as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined),
    };
    (t.prisma as unknown as { order: { findUnique: jest.Mock } }).order.findUnique = jest.fn().mockRejectedValue(new Error('connection reset'));
    return log;
  };

  it('afterCodSwitch: đọc đơn lỗi → log lỗi có mã đơn, KHÔNG xếp lệnh, không ném (trước đây im lặng)', async () => {
    const t = setup({ pancakeOrderId: 'pk-1' });
    const log = failLookup(t);
    await expect(t.hooks.afterCodSwitch('o1')).resolves.toBeUndefined();
    expect(t.queue.added).toEqual([]);
    expect(log.error.mock.calls.map((c) => String(c[0])).some((m) => m.includes('o1') && m.includes('sửa ghi chú COD') && m.includes('cần xử lý tay'))).toBe(true);
    expect(t.alerts.alert).toHaveBeenCalledWith('o1', expect.stringContaining('không đọc được đơn'), expect.anything());
  });

  it('afterCustomerEdit: đọc đơn lỗi → log lỗi có mã đơn, không xếp lệnh, không ném', async () => {
    const t = setup({ pancakeOrderId: 'pk-1' });
    const log = failLookup(t);
    await expect(t.hooks.afterCustomerEdit('o1')).resolves.toBeUndefined();
    expect(t.queue.added).toEqual([]);
    expect(log.error.mock.calls.map((c) => String(c[0])).some((m) => m.includes('o1') && m.includes('sửa địa chỉ/ghi chú'))).toBe(true);
  });

  it('afterPaid: đọc đơn lỗi → ghi cảnh báo nhưng VẪN xếp job thanh toán (cron cứu hộ/job tự kiểm lại)', async () => {
    const t = setup();
    const log = failLookup(t);
    await t.hooks.afterPaid('o1');
    expect(t.queue.added.map((j) => j.name)).toEqual(['payment']);
    expect(log.warn.mock.calls.map((c) => String(c[0])).some((m) => m.includes('o1') && m.includes('kiểm gian hàng tự giao'))).toBe(true);
  });

  it('đọc đơn thành công: không có dòng log lỗi đọc đơn', async () => {
    const t = setup({ pancakeOrderId: 'pk-1' });
    const error = jest.spyOn((t.hooks as unknown as { logger: { error: (m: string) => void } }).logger, 'error').mockImplementation(() => undefined);
    await t.hooks.afterCodSwitch('o1');
    expect(error).not.toHaveBeenCalled();
    expect(t.queue.added.map((j) => j.name)).toEqual(['cod-switch']);
  });
});

describe('PancakeSyncHooks.afterLocalCancel: bản sao MSS (pancake_order_id ghi sau lần touch của setStatus)', () => {
  const touch = jest.fn().mockResolvedValue('recorded');
  beforeEach(() => {
    touch.mockClear();
    registerOrderMirrorTouch(touch);
  });
  afterEach(() => registerOrderMirrorTouch(null));

  it('CONFIRMED có id Pancake vừa ghi vào đơn: touch lại để MSS thấy pancake_order_id', async () => {
    const t = setup({ status: 'CANCELLED', pancakePushClaimedAt: new Date() });
    await t.hooks.afterLocalCancel('o1', { kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: '88' });
    expect(touch).toHaveBeenCalledWith('o1');
  });

  it('CONFIRMED nhưng không ghi được (id khác đã nằm trong đơn): không touch', async () => {
    const t = setup({ status: 'CANCELLED', pancakeOrderId: '77' });
    await t.hooks.afterLocalCancel('o1', { kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: '88' });
    expect(touch).not.toHaveBeenCalled();
  });

  it('CONFIRMED không kèm id Pancake (chỉ cờ huỷ): không đổi cột được phản chiếu nên không touch', async () => {
    const t = setup({ status: 'CANCELLED' });
    await t.hooks.afterLocalCancel('o1', { kind: 'CONFIRMED', cancelStatus: 'CANCELLED' } as never);
    expect(touch).not.toHaveBeenCalled();
  });
});
