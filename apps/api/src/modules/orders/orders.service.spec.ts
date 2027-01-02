import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ORDER_LIST_SELECT, OrdersService } from './orders.service';
import { OrderReversalService } from './order-reversal.service';
import * as refundQueue from './refund-queue';
import * as staffNotify from './staff-order-notify';
import type { PrismaService } from '../../prisma/prisma.service';
import { fakeKeysetTable } from '../../common/keyset-cursor.testing';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { CartService } from '../cart/cart.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { FlashSaleService } from '../flash-sale/flash-sale.service';
import type { AffiliateService } from '../affiliate/affiliate.service';
import type { CouponsService } from '../coupons/coupons.service';
import { SUBSCRIPTION_NOTE_SEP, SUBSCRIPTION_ORDER_NOTE } from '../subscriptions/subscription-note';

// Sổ cái thật (khoá dòng + wallet_transactions) chạy trên Postgres ở
// test/integration-race/wallet-ledger*.race-spec.ts. Ở đây thay bằng đúng tác động số dư của nó
// (increment walletBalance trên tx) để các mock tx sẵn có vẫn đo được tiền vào ví.
jest.mock('../wallet/wallet-ledger.service', () => ({
  applyWalletDelta: jest.fn(
    async (tx: { user: { update: (a: unknown) => Promise<unknown> } }, input: { userId: string; delta: number }) => {
      await tx.user.update({ where: { id: input.userId }, data: { walletBalance: { increment: input.delta } } });
      return { applied: true, balanceAfter: 0, entryId: 'wtx' };
    },
  ),
}));

const POINTS_EXPIRES_AT = new Date('2027-10-20T00:00:00.000Z');
const loyalty = {
  reverseOrderPoints: jest.fn().mockResolvedValue(undefined),
  pointsExpiresAt: jest.fn().mockResolvedValue(POINTS_EXPIRES_AT),
} as unknown as LoyaltyService;
const cart = {} as unknown as CartService;
const notifyMock = jest.fn().mockResolvedValue(true);
// Service gửi tin qua notifySafe; hai tên dùng chung một mock để kiểm theo mã tin.
const notifications = { notify: notifyMock, notifySafe: notifyMock } as unknown as NotificationsService;
const config = { get: async <T>(_k: string, fb?: T): Promise<T> => fb as T } as unknown as SystemConfigService;
const flash = { restore: jest.fn().mockResolvedValue(undefined) } as unknown as FlashSaleService;
const affiliate = { reverseCommissionsForOrder: jest.fn().mockResolvedValue(undefined) } as unknown as AffiliateService;
const coupons = { release: jest.fn().mockResolvedValue(undefined) } as unknown as CouponsService;
// reverseFinancials dùng chung với admin.reviewReturn/OrderStatusService — dựng instance THẬT
// (không mock) trên top of cùng `flash` mock để test vẫn xác minh hành vi qua spy ở tầng tx.
const reversal = new OrderReversalService(flash, coupons);

function makeService(
  order: Record<string, unknown>,
  spies: {
    updateMany?: jest.Mock;
    userUpdate?: jest.Mock;
    /** Hoàn kho đi bằng SQL thô (catalog/variation-stock.ts). */
    executeRaw?: jest.Mock;
    coinCreate?: jest.Mock;
    gomdonQueue?: { getJob: jest.Mock; add: jest.Mock };
    orderStatus?: { precheckPancakeCancel: jest.Mock; afterPancakeCancel: jest.Mock; flagPancakeCancelDivergence?: jest.Mock };
    wastePickupHooks?: { onOrderCancelled: jest.Mock };
    /**
     * Trạng thái dòng `orders` ĐANG nằm trong DB lúc tx huỷ chạy — lệch ảnh chụp mà detail() đọc
     * trước đó (admin xác nhận chuyển khoản / webhook lật PAID, admin chuyển giao vận…). Mặc định = ảnh chụp.
     */
    db?: Record<string, unknown>;
  } = {},
) {
  const row: Record<string, unknown> = { ...order, ...(spies.db ?? {}) };
  const matches = (where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) =>
      v !== null && typeof v === 'object' && Array.isArray((v as { in?: unknown[] }).in)
        ? (v as { in: unknown[] }).in.includes(row[k])
        : row[k] === v,
    );
  // updateMany phản ánh ĐÚNG guard của Postgres: count=1 chỉ khi `where` khớp dòng trong DB (rồi ghi
  // `data` vào dòng). Bản cũ trả count=1 cho MỌI câu — guard hoàn tiền PAID→REFUNDED "thắng" cả với
  // đơn COD UNPAID. Test race "thua mọi câu ghi" vẫn truyền count=0 qua spies.updateMany.
  const updateMany =
    spies.updateMany ??
    jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      if (!matches(where)) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    });
  const userUpdate = spies.userUpdate ?? jest.fn().mockResolvedValue({});
  const executeRaw = spies.executeRaw ?? jest.fn().mockResolvedValue(1);
  const coinCreate = spies.coinCreate ?? jest.fn().mockResolvedValue({});
  /** PD-3: hoàn đơn XU cũ ghi Điểm Xanh lô quy đổi (INSERT ... ON CONFLICT DO NOTHING). */
  const pointsInsert = jest.fn().mockResolvedValue([{ id: 'ptx' }]);
  /** SELECT … FOR UPDATE khoá dòng đơn trong tx. */
  const lockRow = jest.fn().mockResolvedValue([{ id: row.id }]);
  /** Đọc lại đơn TRONG tx (sau khoá) — trả dòng DB hiện tại, không phải ảnh chụp. */
  const txFindUnique = jest.fn(async () => ({ ...row }));
  const historyCreate = jest.fn().mockResolvedValue({});
  /** Dòng vết khoản đã hoàn vào Ví (chi tiết đơn của khách đọc lại). */
  const refundTrace = jest.fn().mockResolvedValue({ count: 1 });
  // $transaction giờ là CALLBACK form (flip-status + hoàn ví/xu + restock ATOMIC). Forward tx ops vào cùng mock.
  const $transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
    cb({
      $queryRaw: lockRow,
      order: { updateMany, findUnique: txFindUnique },
      orderStatusHistory: { create: historyCreate },
      user: { update: userUpdate, findUnique: jest.fn().mockResolvedValue({ metadata: null }) },
      $executeRaw: executeRaw,
      coinTransaction: { create: coinCreate },
      pointsTransaction: { createManyAndReturn: pointsInsert },
      orderCustomerRefund: { createMany: refundTrace },
    }),
  );
  const prisma = {
    order: { findUnique: jest.fn().mockResolvedValue(order), updateMany },
    user: { update: userUpdate, findUnique: jest.fn().mockResolvedValue({ metadata: null }) },
    $executeRaw: executeRaw,
    coinTransaction: { create: coinCreate },
    $transaction,
  } as unknown as PrismaService;
  return {
    svc: new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal, spies.gomdonQueue as never, spies.orderStatus as never, spies.wastePickupHooks as never),
    updateMany,
    userUpdate,
    executeRaw,
    coinCreate,
    pointsInsert,
    $transaction,
    row,
    lockRow,
    txFindUnique,
    historyCreate,
  };
}

const baseOrder = {
  id: 'o1',
  code: 'TUBU1',
  userId: 'u1',
  status: 'CONFIRMED',
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  total: 300000,
  items: [],
  // Giao từ lâu: thẻ "Đơn này thế nào?" (order-csat.spec) không hỏi nên detailView không đọc analyticsEvent/returnRequest.
  deliveredAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

/** Dòng đơn (OrderItem) dùng chung cho các describe ảnh/tồn kho và mua lại. */
const line = (id: string, variationId: string, quantity = 1) => ({
  id, orderId: 'o1', variationId, productName: `SP ${id}`, productSlug: null, variationName: 'Mặc định',
  unitPrice: 50000, quantity, total: 50000 * quantity, flashSaleItemId: null, backorderedQty: 0,
});

describe('OrdersService.cancel', () => {
  beforeEach(() => jest.clearAllMocks());

  it('hủy được đơn CONFIRMED → set CANCELLED (atomic guard) + hoàn điểm + notify', async () => {
    const { svc, updateMany } = makeService({ ...baseOrder, status: 'CONFIRMED' });
    await svc.cancel('u1', 'TUBU1');
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', status: 'CONFIRMED' },
        data: { status: 'CANCELLED' },
      }),
    );
    expect((loyalty.reverseOrderPoints as jest.Mock)).toHaveBeenCalledWith('o1');
    expect((affiliate.reverseCommissionsForOrder as jest.Mock)).toHaveBeenCalledWith('o1');
    expect((notifications.notify as jest.Mock)).toHaveBeenCalled();
  });

  it('NIT 5 w40-02: đơn định kỳ vừa huỷ trả ghi chú khách thấy, không lộ dấu hệ thống', async () => {
    const { svc } = makeService({ ...baseOrder, status: 'CONFIRMED', source: 'subscription', note: 'Đơn đặt định kỳ (Subscribe & Save) · Gọi trước' });
    const out = await svc.cancel('u1', 'TUBU1');
    expect(out.note).toBe('Gọi trước');
  });

  it('huỷ kèm lý do: ghi vào ghi chú lịch sử (Khác kèm lời khách viết); không gửi lý do hoặc mã lạ thì ghi chú rỗng', async () => {
    const a = makeService({ ...baseOrder, status: 'CONFIRMED' });
    await a.svc.cancel('u1', 'TUBU1', { cancelReasonCode: 'CHANGED_MIND' });
    expect(a.historyCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ note: 'Khách huỷ: Đổi ý, không muốn mua nữa', reasonCode: 'CHANGED_MIND' }) });
    const b = makeService({ ...baseOrder, status: 'CONFIRMED' });
    await b.svc.cancel('u1', 'TUBU1', { cancelReasonCode: 'OTHER', cancelReasonText: '  Con ốm  ' });
    expect(b.historyCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ note: 'Khách huỷ: Lý do khác. Con ốm' }) });
    const c = makeService({ ...baseOrder, status: 'CONFIRMED' });
    await c.svc.cancel('u1', 'TUBU1');
    expect(c.historyCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ note: null }) });
    const d = makeService({ ...baseOrder, status: 'CONFIRMED' });
    await d.svc.cancel('u1', 'TUBU1', { cancelReasonCode: 'HACK' });
    expect(d.historyCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ note: null, reasonCode: null }) });
  });

  it('Q19: huỷ xong trọn vẹn ghi mốc reversalEffectsAt; đảo điểm lỗi thì KHÔNG ghi (cron chạy lại)', async () => {
    const ok = makeService({ ...baseOrder, status: 'CONFIRMED' });
    await ok.svc.cancel('u1', 'TUBU1');
    expect(ok.updateMany).toHaveBeenCalledWith({ where: { id: 'o1', reversalEffectsAt: null }, data: { reversalEffectsAt: expect.any(Date) } });

    (loyalty.reverseOrderPoints as jest.Mock).mockRejectedValueOnce(new Error('P2024'));
    const failed = makeService({ ...baseOrder, status: 'CONFIRMED' });
    await expect(failed.svc.cancel('u1', 'TUBU1')).rejects.toThrow('P2024');
    expect(failed.updateMany.mock.calls.some(([a]) => 'reversalEffectsAt' in (a as { data: object }).data)).toBe(false);
  });

  it('Q19: khoản hoàn số tiền chuyển thiếu lỗi hoặc xếp lệnh huỷ Pancake thất bại (afterPancakeCancel trả false) thì KHÔNG ghi mốc, huỷ vẫn thành công', async () => {
    const markerWrites = (updateMany: jest.Mock) => updateMany.mock.calls.filter(([a]) => 'reversalEffectsAt' in (a as { data: object }).data);
    const orderStatus = (afterPancakeCancel: jest.Mock) => ({
      precheckPancakeCancel: jest.fn().mockResolvedValue({ kind: 'NONE' }),
      afterPancakeCancel,
    });

    const spy = jest.spyOn(refundQueue, 'refundReportedUnderpayment').mockRejectedValue(new Error('P2024'));
    try {
      const refundFails = makeService({ ...baseOrder, status: 'CONFIRMED' }, { orderStatus: orderStatus(jest.fn().mockResolvedValue(true)) });
      await expect(refundFails.svc.cancel('u1', 'TUBU1')).resolves.toBeDefined();
      expect(markerWrites(refundFails.updateMany)).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }

    const pancakeFails = makeService({ ...baseOrder, status: 'CONFIRMED' }, { orderStatus: orderStatus(jest.fn().mockResolvedValue(false)) });
    await expect(pancakeFails.svc.cancel('u1', 'TUBU1')).resolves.toBeDefined();
    expect(markerWrites(pancakeFails.updateMany)).toHaveLength(0);

    const ok = makeService({ ...baseOrder, status: 'CONFIRMED' }, { orderStatus: orderStatus(jest.fn().mockResolvedValue(true)) });
    await ok.svc.cancel('u1', 'TUBU1');
    expect(markerWrites(ok.updateMany)).toHaveLength(1);
  });

  it('R3-MONEY-7: khách tự huỷ đơn đã trả có dùng Điểm Xanh → tin huỷ nói cả số tiền vào Ví lẫn số điểm thường được hoàn', async () => {
    (loyalty.reverseOrderPoints as jest.Mock).mockResolvedValueOnce(19);
    const { svc } = makeService({ ...baseOrder, status: 'CONFIRMED', paymentMethod: 'WALLET', paymentStatus: 'PAID', total: 95000 });
    await svc.cancel('u1', 'TUBU1');
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'ORDER_CANCELLED', {
      order_code: 'TUBU1',
      refund_note: ' Đã hoàn 95.000đ vào Ví Tubu. Đã hoàn 19 Điểm Xanh.',
    }, undefined, 'order=TUBU1');
  });

  it('tin huỷ trong chuông của khách nêu lý do khách đã chọn, trước phần hoàn tiền; "Lý do khác", chữ khách tự gõ và mã lạ thì không nêu', async () => {
    const note = async (input: { cancelReasonCode?: string; cancelReasonText?: string }, over: Record<string, unknown> = {}) => {
      notifyMock.mockClear();
      await makeService({ ...baseOrder, status: 'CONFIRMED', ...over }).svc.cancel('u1', 'TUBU1', input);
      return (notifyMock.mock.calls.find((c) => c[1] === 'ORDER_CANCELLED')![2] as { refund_note: string }).refund_note;
    };
    expect(await note({ cancelReasonCode: 'CHANGED_MIND' })).toBe(' Lý do: Đổi ý, không muốn mua nữa.');
    expect(await note({ cancelReasonCode: 'WRONG_ORDER' }, { paymentMethod: 'WALLET', paymentStatus: 'PAID', total: 95000 })).toBe(
      ' Lý do: Đặt nhầm sản phẩm hoặc số lượng. Đã hoàn 95.000đ vào Ví Tubu.',
    );
    expect(await note({ cancelReasonCode: 'OTHER', cancelReasonText: 'Gọi 0912345678' })).toBe('');
    expect(await note({ cancelReasonCode: 'HACK' })).toBe('');
    expect(await note({})).toBe('');
  });

  it('khách tự huỷ: báo nhân viên một lần, kèm việc đã nhận tiền hay chưa; bấm huỷ lần hai thì không báo lại', async () => {
    const spy = jest.spyOn(staffNotify, 'notifyStaffOrderCancelled').mockResolvedValue(undefined);
    try {
      await makeService({ ...baseOrder, status: 'CONFIRMED' }).svc.cancel('u1', 'TUBU1', { cancelReasonCode: 'WRONG_ORDER' });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]![1]).toEqual({ code: 'TUBU1', total: 300000, paymentMethod: 'COD', moneyReceived: false, reasonCode: 'WRONG_ORDER' });
      spy.mockClear();
      await makeService({ ...baseOrder, status: 'CONFIRMED', paymentMethod: 'WALLET', paymentStatus: 'PAID', total: 95000 }).svc.cancel('u1', 'TUBU1');
      expect(spy.mock.calls[0]![1]).toMatchObject({ moneyReceived: true });
      spy.mockClear();
      const partial = jest.spyOn(refundQueue, 'refundReportedUnderpayment').mockResolvedValue(100_000);
      await makeService({ ...baseOrder, status: 'CONFIRMED' }).svc.cancel('u1', 'TUBU1').finally(() => partial.mockRestore());
      expect(spy.mock.calls[0]![1]).toMatchObject({ moneyReceived: true });
      spy.mockClear();
      await makeService({ ...baseOrder, status: 'CANCELLED' }).svc.cancel('u1', 'TUBU1');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('khách huỷ đơn COD chưa xác nhận trong Zalo: nhân viên chưa từng nhận tin đơn mới nên không báo huỷ, khách vẫn nhận tin', async () => {
    const spy = jest.spyOn(staffNotify, 'notifyStaffOrderCancelled').mockResolvedValue(undefined);
    try {
      notifyMock.mockClear();
      await makeService({ ...baseOrder, status: 'PENDING_PAYMENT', paymentMethod: 'COD' }).svc.cancel('u1', 'TUBU1', { cancelReasonCode: 'CHANGED_MIND' });
      expect(notifyMock.mock.calls.map((c) => c[1])).toContain('ORDER_CANCELLED');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('đơn dùng coupon → hoàn coupon (release) khi hủy, không bị đốt vĩnh viễn', async () => {
    const { svc } = makeService({ ...baseOrder, status: 'CONFIRMED', couponCode: 'BDAY50K' });
    await svc.cancel('u1', 'TUBU1');
    expect((coupons.release as jest.Mock)).toHaveBeenCalledWith('BDAY50K', 'o1', expect.anything());
  });

  // MONEY-15: bấm huỷ lần hai (double-tap/mạng chậm) vào đơn vừa huỷ bị báo "Đơn đã vào quy trình giao" như thể đang giao.
  it('đơn đã CANCELLED (bấm huỷ lần hai) → trả đơn hiện tại, không ném lỗi, không hoàn tiền/thông báo lần nữa', async () => {
    const { svc, updateMany, $transaction } = makeService({ ...baseOrder, status: 'CANCELLED' });
    jest.clearAllMocks();
    await expect(svc.cancel('u1', 'TUBU1')).resolves.toMatchObject({ code: 'TUBU1', status: 'CANCELLED' });
    expect($transaction).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(loyalty.reverseOrderPoints as jest.Mock).not.toHaveBeenCalled();
    expect(affiliate.reverseCommissionsForOrder as jest.Mock).not.toHaveBeenCalled();
    expect(notifications.notify as jest.Mock).not.toHaveBeenCalled();
  });

  it('R2-MERCHANT-14: đơn trả về sau khi huỷ không kèm phí sàn đối tác hay cột vận hành Pancake/Gomdon', async () => {
    const internal = { merchantCommissionPct: '0.1500', endCustomerKey: '0909', pancakeSyncError: 'lỗi', gomdonAttempt: 1, recipientSearch: 'nguyen van a' };
    for (const status of ['CONFIRMED', 'CANCELLED']) {
      const { svc } = makeService({ ...baseOrder, ...internal, status });
      const res = (await svc.cancel('u1', 'TUBU1')) as unknown as Record<string, unknown>;
      expect(res).toMatchObject({ code: 'TUBU1' });
      for (const k of Object.keys(internal)) expect(res).not.toHaveProperty(k);
    }
  });

  it('KHÔNG hủy được đơn SHIPPING (đã vào giao)', async () => {
    const { svc, updateMany } = makeService({ ...baseOrder, status: 'SHIPPING' });
    await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('hủy đồng thời (race): request THUA (count=0) KHÔNG hoàn ví lần 2', async () => {
    const userUpdate = jest.fn().mockResolvedValue({});
    const { svc } = makeService(
      { ...baseOrder, paymentMethod: 'WALLET', paymentStatus: 'PAID' },
      { updateMany: jest.fn().mockResolvedValue({ count: 0 }), userUpdate },
    );
    await svc.cancel('u1', 'TUBU1');
    expect(userUpdate).not.toHaveBeenCalled();
    expect((loyalty.reverseOrderPoints as jest.Mock)).not.toHaveBeenCalled();
  });

  it('hoàn Ví khi đơn thanh toán bằng WALLET + PAID', async () => {
    const { svc, userUpdate } = makeService({
      ...baseOrder,
      paymentMethod: 'WALLET',
      paymentStatus: 'PAID',
    });
    await svc.cancel('u1', 'TUBU1');
    expect(userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { walletBalance: { increment: 300000 } } }),
    );
  });

  it('hoàn Ví khi đơn thanh toán bằng ZALOPAY + PAID (kênh prepaid, nhất quán reviewReturn)', async () => {
    const { svc, userUpdate } = makeService({
      ...baseOrder,
      paymentMethod: 'ZALOPAY',
      paymentStatus: 'PAID',
    });
    await svc.cancel('u1', 'TUBU1');
    expect(userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { walletBalance: { increment: 300000 } } }),
    );
  });

  it('KHÔNG hoàn Ví khi thanh toán COD', async () => {
    const { svc, userUpdate } = makeService({ ...baseOrder, paymentMethod: 'COD', paymentStatus: 'UNPAID' });
    await svc.cancel('u1', 'TUBU1');
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it('PD-3: đơn XU cũ + PAID huỷ → hoàn đúng total Điểm Xanh lô quy đổi (1 điểm = 1đ) — KHÔNG hoàn ví, KHÔNG cộng xu', async () => {
    const { svc, userUpdate, coinCreate, pointsInsert } = makeService({
      ...baseOrder,
      paymentMethod: 'XU',
      paymentStatus: 'PAID',
    });
    await svc.cancel('u1', 'TUBU1');
    // Xu không ra tiền (Q-03a): không vào walletBalance; xu đã khoá (users_coins_frozen): không vào coinsBalance.
    expect(userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { pointsConvertedBalance: { increment: 300000 } } }),
    );
    expect(userUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: { walletBalance: { increment: 300000 } } }),
    );
    expect(pointsInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ userId: 'u1', delta: 300000, lot: 'CONVERTED', reason: 'ORDER_REFUND_XU:TUBU1', refType: 'ORDER' })],
      }),
    );
    expect(coinCreate).not.toHaveBeenCalled();
  });

  // D12-02: hoàn điểm thường sau commit mà lỗi (đứt DB, SIGTERM) thì bấm huỷ lại bị chặn bởi "đã CANCELLED" → khách mất điểm vĩnh viễn.
  it('đơn dùng 20.000 Điểm Xanh thường → hoàn trong CÙNG tx huỷ (ORDER_REFUND_POINTS, lô STANDARD, có hạn), kể cả khi reverseOrderPoints sau commit ném lỗi', async () => {
    (loyalty.reverseOrderPoints as jest.Mock).mockRejectedValueOnce(new Error('P2024'));
    const { svc, pointsInsert, userUpdate } = makeService({ ...baseOrder, status: 'CONFIRMED', pointsUsed: 20000, pointsUsedConverted: 0 });
    await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('P2024');
    expect(pointsInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ userId: 'u1', delta: 20000, lot: 'STANDARD', reason: 'ORDER_REFUND_POINTS:TUBU1', refType: 'ORDER', refId: 'o1', expiresAt: POINTS_EXPIRES_AT })],
      }),
    );
    expect(userUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { pointsBalance: { increment: 20000 } } }));
  });

  // Lỗi đảo điểm/hoa hồng sau commit không được làm bỏ các bước sau: bấm huỷ lại thoát sớm vì đơn đã CANCELLED nên không còn lần chạy nào làm nốt.
  describe('lỗi đảo điểm/hoa hồng sau commit vẫn chạy hết các bước sau rồi mới ném', () => {
    const notifiedEvents = () => (notifications.notify as jest.Mock).mock.calls.map((c) => c[1]);
    let underpayment: jest.SpyInstance;
    beforeEach(() => {
      underpayment = jest.spyOn(refundQueue, 'refundReportedUnderpayment').mockResolvedValue(50_000);
    });
    afterEach(() => underpayment.mockRestore());

    it('reverseOrderPoints reject thì refundReportedUnderpayment và notify vẫn được gọi đúng một lần', async () => {
      (loyalty.reverseOrderPoints as jest.Mock).mockRejectedValueOnce(new Error('P2024'));
      const { svc } = makeService({ ...baseOrder, status: 'CONFIRMED' });
      await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('P2024');
      expect(underpayment).toHaveBeenCalledTimes(1);
      expect((affiliate.reverseCommissionsForOrder as jest.Mock)).toHaveBeenCalledTimes(1);
      expect(notifiedEvents().filter((e) => e === 'ORDER_CANCELLED')).toHaveLength(1);
    });

    it('reverseCommissionsForOrder reject thì các bước sau vẫn chạy, đảo điểm không bị bỏ', async () => {
      (affiliate.reverseCommissionsForOrder as jest.Mock).mockRejectedValueOnce(new Error('P1001'));
      const { svc } = makeService({ ...baseOrder, status: 'CONFIRMED' });
      await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('P1001');
      expect((loyalty.reverseOrderPoints as jest.Mock)).toHaveBeenCalledTimes(1);
      expect(underpayment).toHaveBeenCalledTimes(1);
      expect(notifiedEvents().filter((e) => e === 'ORDER_CANCELLED')).toHaveLength(1);
    });

    it('cả hai cùng lỗi: ném lỗi ĐẦU TIÊN (đảo điểm), huỷ vận đơn Gomdon của đơn thu gom vẫn được xếp', async () => {
      (loyalty.reverseOrderPoints as jest.Mock).mockRejectedValueOnce(new Error('P2024'));
      (affiliate.reverseCommissionsForOrder as jest.Mock).mockRejectedValueOnce(new Error('P1001'));
      const gomdonQueue = { getJob: jest.fn().mockResolvedValue(null), add: jest.fn().mockResolvedValue({}) };
      const { svc } = makeService({ ...baseOrder, status: 'CONFIRMED', hasRecyclingPickup: true }, { gomdonQueue });
      await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('P2024');
      expect(gomdonQueue.add).toHaveBeenCalledTimes(1);
      expect(notifiedEvents().filter((e) => e === 'ORDER_CANCELLED')).toHaveLength(1);
    });
  });

  it('đơn không dùng điểm thường → không đọc cấu hình hạn điểm, không ghi dòng hoàn điểm', async () => {
    const { svc, pointsInsert } = makeService({ ...baseOrder, status: 'CONFIRMED', pointsUsed: 0, pointsUsedConverted: 0 });
    await svc.cancel('u1', 'TUBU1');
    expect(loyalty.pointsExpiresAt as jest.Mock).not.toHaveBeenCalled();
    expect(pointsInsert).not.toHaveBeenCalled();
  });

  it('hủy XU race THUA (count=0) → KHÔNG hoàn xu, KHÔNG ghi sổ cái', async () => {
    const { svc, userUpdate, coinCreate } = makeService(
      { ...baseOrder, paymentMethod: 'XU', paymentStatus: 'PAID' },
      { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    );
    await svc.cancel('u1', 'TUBU1');
    expect(userUpdate).not.toHaveBeenCalled();
    expect(coinCreate).not.toHaveBeenCalled();
  });

  it('chặn xem/hủy đơn của người khác', async () => {
    const { svc } = makeService({ ...baseOrder, userId: 'someone-else' });
    await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow();
  });
});

describe('OrdersService.cancel — Pancake (D1: PANCAKE-2, BUYERMINI-1, MONEY-2, BUYERWEB-5)', () => {
  beforeEach(() => jest.clearAllMocks());

  function gate(precheck: jest.Mock = jest.fn().mockResolvedValue({ kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: 'pk-1' })) {
    return {
      precheckPancakeCancel: precheck,
      afterPancakeCancel: jest.fn().mockResolvedValue(undefined),
      flagPancakeCancelDivergence: jest.fn().mockResolvedValue(undefined),
    };
  }

  it('hỏi Pancake TRƯỚC khi lật trạng thái; Pancake huỷ xong → huỷ ở Tubu + ghi kết quả', async () => {
    const orderStatus = gate();
    const { svc, $transaction, row } = makeService({ ...baseOrder, pancakeOrderId: 'pk-1' }, { orderStatus });
    await svc.cancel('u1', 'TUBU1');
    expect(orderStatus.precheckPancakeCancel).toHaveBeenCalledWith(expect.objectContaining({ id: 'o1', pancakeOrderId: 'pk-1' }), 'CUSTOMER');
    expect(orderStatus.precheckPancakeCancel.mock.invocationCallOrder[0]).toBeLessThan($transaction.mock.invocationCallOrder[0]!);
    expect(row.status).toBe('CANCELLED');
    expect(orderStatus.afterPancakeCancel).toHaveBeenCalledWith('o1', { kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: 'pk-1' });
  });

  it('Pancake đã gửi hàng → từ chối "liên hệ CSKH", KHÔNG lật trạng thái, KHÔNG hoàn tiền', async () => {
    const orderStatus = gate(jest.fn().mockRejectedValue(new BadRequestException('Đơn đã bàn giao cho đơn vị vận chuyển, bạn liên hệ CSKH')));
    const { svc, $transaction, row, userUpdate } = makeService(
      { ...baseOrder, pancakeOrderId: 'pk-1', paymentMethod: 'WALLET', paymentStatus: 'PAID' },
      { orderStatus },
    );
    await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('Đơn đã bàn giao cho đơn vị vận chuyển, bạn liên hệ CSKH');
    expect($transaction).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
    expect(row.status).toBe('CONFIRMED');
    expect(orderStatus.afterPancakeCancel).not.toHaveBeenCalled();
  });

  it('không hỏi được Pancake → từ chối "Kho chưa phản hồi…", KHÔNG lật trạng thái, KHÔNG hoàn tiền (R3-CANCEL-1)', async () => {
    const orderStatus = gate(jest.fn().mockRejectedValue(new ConflictException('Kho chưa phản hồi, bạn thử lại sau ít phút')));
    const { svc, $transaction, row, userUpdate } = makeService(
      { ...baseOrder, pancakeOrderId: 'pk-1', paymentMethod: 'WALLET', paymentStatus: 'PAID' },
      { orderStatus },
    );
    await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('Kho chưa phản hồi, bạn thử lại sau ít phút');
    expect($transaction).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
    expect(row.status).toBe('CONFIRMED');
    expect(orderStatus.afterPancakeCancel).not.toHaveBeenCalled();
  });

  it('Pancake trả lời chưa gửi hàng nhưng chưa nhận lệnh huỷ (DEFERRED) → huỷ + hoàn tiền, job huỷ thử lại', async () => {
    const deferred = { kind: 'DEFERRED', reason: 'timeout' };
    const orderStatus = gate(jest.fn().mockResolvedValue(deferred));
    const { svc, row } = makeService({ ...baseOrder, pancakeOrderId: 'pk-1' }, { orderStatus });
    await svc.cancel('u1', 'TUBU1');
    expect(row.status).toBe('CANCELLED');
    expect(orderStatus.afterPancakeCancel).toHaveBeenCalledWith('o1', deferred);
  });

  it('đơn đang đóng gói (PACKED, chưa bàn giao) → khách vẫn huỷ được', async () => {
    const orderStatus = gate(jest.fn().mockResolvedValue({ kind: 'NONE' }));
    const { svc, row } = makeService({ ...baseOrder, status: 'PACKED' }, { orderStatus });
    await svc.cancel('u1', 'TUBU1');
    expect(row.status).toBe('CANCELLED');
  });

  it('đơn đại lý PACKED → giữ mốc cũ (đã tính doanh số thưởng), không huỷ', async () => {
    const orderStatus = gate();
    const { svc } = makeService({ ...baseOrder, type: 'DEALER', status: 'PACKED' }, { orderStatus });
    await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('Đơn đã vào quy trình giao');
    expect(orderStatus.precheckPancakeCancel).not.toHaveBeenCalled();
  });

  it('thua race huỷ (đã bị huỷ bởi request khác) → không ghi kết quả Pancake lần hai', async () => {
    const orderStatus = gate();
    const { svc } = makeService({ ...baseOrder, pancakeOrderId: 'pk-1' }, { orderStatus, updateMany: jest.fn().mockResolvedValue({ count: 0 }) });
    await svc.cancel('u1', 'TUBU1');
    expect(orderStatus.afterPancakeCancel).not.toHaveBeenCalled();
  });
});

describe('OrdersService.cancel — Pancake đã huỷ mà đơn Tubu không huỷ được (SYNC-1)', () => {
  beforeEach(() => jest.clearAllMocks());

  const decision = { kind: 'CONFIRMED', cancelStatus: 'CANCELLED', pancakeOrderId: 'pk-1' };
  const gate = () => ({
    precheckPancakeCancel: jest.fn().mockResolvedValue(decision),
    afterPancakeCancel: jest.fn().mockResolvedValue(undefined),
    flagPancakeCancelDivergence: jest.fn().mockResolvedValue(undefined),
  });

  it('tx đọc lại thấy đơn đã sang đang giao (không còn tự huỷ được) → ném đúng lỗi 400 cũ, và ghi dấu lệch', async () => {
    const orderStatus = gate();
    const { svc, row, userUpdate } = makeService(
      { ...baseOrder, pancakeOrderId: 'pk-1', paymentMethod: 'WALLET', paymentStatus: 'PAID' },
      { orderStatus, db: { status: 'SHIPPING' } },
    );
    await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('Đơn đã vào quy trình giao');
    expect(row.status).toBe('SHIPPING');
    expect(userUpdate).not.toHaveBeenCalled();
    expect(orderStatus.afterPancakeCancel).not.toHaveBeenCalled();
    expect(orderStatus.flagPancakeCancelDivergence).toHaveBeenCalledWith('o1', decision, expect.stringContaining('Đơn đã vào quy trình giao'));
  });

  it('tx thua (đơn đổi chen giữa) → trả đơn như cũ, và ghi dấu lệch', async () => {
    const orderStatus = gate();
    const { svc } = makeService({ ...baseOrder, pancakeOrderId: 'pk-1' }, { orderStatus, updateMany: jest.fn().mockResolvedValue({ count: 0 }) });
    await svc.cancel('u1', 'TUBU1');
    expect(orderStatus.flagPancakeCancelDivergence).toHaveBeenCalledWith('o1', decision, expect.any(String));
  });

  it('huỷ thành công → không ghi dấu lệch', async () => {
    const orderStatus = gate();
    const { svc, row } = makeService({ ...baseOrder, pancakeOrderId: 'pk-1' }, { orderStatus });
    await svc.cancel('u1', 'TUBU1');
    expect(row.status).toBe('CANCELLED');
    expect(orderStatus.flagPancakeCancelDivergence).not.toHaveBeenCalled();
  });
});

describe('OrdersService.cancel — atomic flip+refund (B1)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('WALLET+PAID: status flip + walletBalance increment THỰC HIỆN trong cùng $transaction callback', async () => {
    const { svc, $transaction, updateMany, userUpdate } = makeService({
      ...baseOrder,
      paymentMethod: 'WALLET',
      paymentStatus: 'PAID',
    });
    await svc.cancel('u1', 'TUBU1');
    // $transaction được gọi với 1 callback (function), không phải array of ops
    expect($transaction).toHaveBeenCalledTimes(1);
    expect(typeof $transaction.mock.calls[0]?.[0]).toBe('function');
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', status: 'CONFIRMED' },
        data: { status: 'CANCELLED' },
      }),
    );
    expect(userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { walletBalance: { increment: 300000 } } }),
    );
  });

  it('COD+UNPAID huỷ TRƯỚC khi giao (status snapshot=CONFIRMED): chỉ flip status, KHÔNG thử guard hoàn tiền, KHÔNG đụng walletBalance', async () => {
    const { svc, $transaction, userUpdate, updateMany, row } = makeService({
      ...baseOrder,
      status: 'CONFIRMED',
      paymentMethod: 'COD',
      paymentStatus: 'UNPAID',
    });
    await svc.cancel('u1', 'TUBU1');
    expect($transaction).toHaveBeenCalledTimes(1);
    // A6-06 (docs/audit-2026-09/06-web.md): COD chỉ coi là "đã thu tiền" khi status snapshot TRƯỚC
    // lần đảo là DELIVERED (xem OrderReversalService.reverseFinancials) — khách tự huỷ đơn COD chỉ
    // được phép khi còn PENDING_PAYMENT/CONFIRMED (chưa giao), nên ở đây KHÔNG được thử bất kỳ guard
    // hoàn tiền nào (khác bản cũ: luôn thử guard PAID rồi thua). Chỉ có 1 lệnh updateMany — flip status (ghi mốc
    // reversalEffectsAt sau commit là lệnh riêng, không phải guard hoàn tiền).
    expect(updateMany.mock.calls.filter(([a]) => !('reversalEffectsAt' in (a as { data: object }).data))).toHaveLength(1);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'o1', status: 'CONFIRMED' }, data: { status: 'CANCELLED' } }),
    );
    expect(userUpdate).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: 'CANCELLED', paymentStatus: 'UNPAID' });
  });

  it('race count=0: KHÔNG gọi reverseOrderPoints, KHÔNG hoàn ví', async () => {
    const userUpdate = jest.fn().mockResolvedValue({});
    const { svc } = makeService(
      { ...baseOrder, paymentMethod: 'WALLET', paymentStatus: 'PAID' },
      { updateMany: jest.fn().mockResolvedValue({ count: 0 }), userUpdate },
    );
    await svc.cancel('u1', 'TUBU1');
    expect(userUpdate).not.toHaveBeenCalled();
    expect((loyalty.reverseOrderPoints as jest.Mock)).not.toHaveBeenCalled();
    expect((affiliate.reverseCommissionsForOrder as jest.Mock)).not.toHaveBeenCalled();
  });
});

/**
 * RACE tiền: cancel() đọc đơn (detail) NGOÀI tx. Giữa lần đọc đó và tx huỷ, admin xác nhận chuyển khoản
 * (POST /admin/dealer-orders/:id/confirm-payment: PENDING_PAYMENT+UNPAID → CONFIRMED+PAID) hoặc webhook
 * Pancake/ZaloPay lật PAID. Bản cũ: đơn vẫn bị huỷ nhưng KHÔNG hoàn tiền (ảnh chụp nói UNPAID).
 */
describe('OrdersService.cancel — trạng thái đổi giữa lúc đọc đơn và tx huỷ', () => {
  beforeEach(() => jest.clearAllMocks());
  const pending = { ...baseOrder, status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' };

  it('ảnh chụp UNPAID nhưng DB đã PAID (admin xác nhận CK chen giữa) → hoàn ví ĐÚNG 1 lần, kể cả khi huỷ lặp', async () => {
    const { svc, userUpdate, row, historyCreate } = makeService(pending, {
      db: { status: 'CONFIRMED', paymentStatus: 'PAID' },
    });
    await svc.cancel('u1', 'TUBU1');
    expect(userUpdate).toHaveBeenCalledTimes(1);
    expect(userUpdate).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { walletBalance: { increment: 300000 } } });
    expect(row).toMatchObject({ status: 'CANCELLED', paymentStatus: 'REFUNDED' });
    // Lịch sử ghi đúng trạng thái THẬT trước khi huỷ (CONFIRMED), không phải ảnh chụp PENDING_PAYMENT.
    expect(historyCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromStatus: 'CONFIRMED', toStatus: 'CANCELLED', actorType: 'CUSTOMER', actorId: 'u1' }),
    });
    // Double-tap / retry: ảnh chụp vẫn cũ nhưng DB đã CANCELLED → không hoàn lần 2, không ghi vết lần 2.
    await svc.cancel('u1', 'TUBU1');
    expect(userUpdate).toHaveBeenCalledTimes(1);
    expect(historyCreate).toHaveBeenCalledTimes(1);
    expect((loyalty.reverseOrderPoints as jest.Mock)).toHaveBeenCalledTimes(1);
  });

  it('guard lật trạng thái theo ĐÚNG trạng thái hiện tại trong DB (đọc lại sau khi khoá dòng FOR UPDATE)', async () => {
    const { svc, updateMany, lockRow, txFindUnique } = makeService(pending, {
      db: { status: 'CONFIRMED', paymentStatus: 'PAID' },
    });
    await svc.cancel('u1', 'TUBU1');
    const sql = (lockRow.mock.calls[0]![0] as string[]).join('?');
    expect(sql).toMatch(/FROM "orders"[\s\S]*FOR UPDATE/);
    expect(lockRow.mock.invocationCallOrder[0]).toBeLessThan(txFindUnique.mock.invocationCallOrder[0]!);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'o1', status: 'CONFIRMED' }, data: { status: 'CANCELLED' } });
  });

  it('DB đã chuyển SHIPPING sau khi đọc đơn → từ chối huỷ, KHÔNG lật trạng thái, KHÔNG hoàn tiền/kho', async () => {
    const { svc, updateMany, userUpdate, executeRaw, historyCreate, row } = makeService(
      { ...baseOrder, paymentMethod: 'WALLET', paymentStatus: 'PAID', items: [{ variationId: 'v1', quantity: 1, backorderedQty: 0 }] },
      { db: { status: 'SHIPPING' } },
    );
    await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('Đơn đã vào quy trình giao');
    expect(updateMany).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
    expect(historyCreate).not.toHaveBeenCalled();
    expect(row.status).toBe('SHIPPING');
    expect((loyalty.reverseOrderPoints as jest.Mock)).not.toHaveBeenCalled();
  });

  it('webhook Gomdon báo bưu tá đã lấy hàng sau khi đọc đơn → từ chối huỷ trong tx', async () => {
    const { svc, updateMany } = makeService(
      { ...baseOrder, hasRecyclingPickup: true, gomdonOrderId: '77', gomdonStatus: '1' },
      { db: { gomdonStatus: '3' } },
    );
    await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('bưu tá lấy hàng');
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe('OrdersService.cancel — B5 restock', () => {
  beforeEach(() => jest.clearAllMocks());

  it('cancel THẮNG → tx.variation.update increment cho mỗi item', async () => {
    const items = [
      { variationId: 'v1', quantity: 2, backorderedQty: 0 },
      { variationId: 'v2', quantity: 5, backorderedQty: 0 },
    ];
    const { svc, executeRaw } = makeService({ ...baseOrder, items });
    await svc.cancel('u1', 'TUBU1');
    expect(executeRaw).toHaveBeenCalledTimes(2);
    // Tham số câu UPDATE hoàn kho: (số lượng, số lượng, variationId).
    expect(executeRaw.mock.calls[0]!.slice(1)).toEqual([2, 2, 'v1']);
    expect(executeRaw.mock.calls[1]!.slice(1)).toEqual([5, 5, 'v2']);
  });

  it('cancel THUA race (count=0) → KHÔNG restock', async () => {
    const items = [{ variationId: 'v1', quantity: 2, backorderedQty: 0 }];
    const { svc, executeRaw } = makeService(
      { ...baseOrder, items },
      { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    );
    await svc.cancel('u1', 'TUBU1');
    expect(executeRaw).not.toHaveBeenCalled();
  });
});

describe('OrdersService.cancel — flash sale quota restore', () => {
  beforeEach(() => jest.clearAllMocks());

  it('cancel THẮNG → gọi flash.restore(tx, itemId, userId, qty) cho item có flashSaleItemId', async () => {
    const items = [
      { variationId: 'v1', quantity: 2, flashSaleItemId: 'fi1', backorderedQty: 0 },
      { variationId: 'v2', quantity: 5, flashSaleItemId: null, backorderedQty: 0 },
    ];
    const { svc } = makeService({ ...baseOrder, items });
    await svc.cancel('u1', 'TUBU1');
    expect(flash.restore).toHaveBeenCalledTimes(1);
    expect(flash.restore).toHaveBeenCalledWith(expect.anything(), 'fi1', 'u1', 2, []);
  });

  it('cancel THUA race (count=0) → KHÔNG gọi flash.restore', async () => {
    const items = [{ variationId: 'v1', quantity: 2, flashSaleItemId: 'fi1', backorderedQty: 0 }];
    const { svc } = makeService(
      { ...baseOrder, items },
      { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    );
    await svc.cancel('u1', 'TUBU1');
    expect(flash.restore).not.toHaveBeenCalled();
  });
});

describe('OrdersService.cancel — đơn thu gom tái chế (Gomdon)', () => {
  beforeEach(() => jest.clearAllMocks());
  const queue = () => ({ getJob: jest.fn().mockResolvedValue(undefined), add: jest.fn().mockResolvedValue({}) });

  it('khách huỷ đơn thu gom đã có vận đơn → enqueue job huỷ vận đơn Gomdon', async () => {
    const q = queue();
    const { svc } = makeService({ ...baseOrder, hasRecyclingPickup: true, gomdonOrderId: '77', gomdonStatus: '1' }, { gomdonQueue: q });
    await svc.cancel('u1', 'TUBU1');
    expect(q.add).toHaveBeenCalledWith('cancel', { orderId: 'o1' }, expect.objectContaining({ jobId: 'cancel-o1' }));
  });

  it('bưu tá Gomdon đã lấy hàng (webhook SHIPPING tới trễ) → KHÔNG cho khách tự huỷ', async () => {
    const q = queue();
    const { svc, updateMany } = makeService({ ...baseOrder, hasRecyclingPickup: true, gomdonOrderId: '77', gomdonStatus: '3' }, { gomdonQueue: q });
    await expect(svc.cancel('u1', 'TUBU1')).rejects.toThrow('bưu tá lấy hàng');
    expect(updateMany).not.toHaveBeenCalled();
    expect(q.add).not.toHaveBeenCalled();
  });

  it('đơn thường → không enqueue huỷ Gomdon; thua race (count=0) → không enqueue', async () => {
    const q = queue();
    const a = makeService({ ...baseOrder }, { gomdonQueue: q });
    await a.svc.cancel('u1', 'TUBU1');
    expect(q.add).not.toHaveBeenCalled();
    const q2 = queue();
    const b = makeService(
      { ...baseOrder, hasRecyclingPickup: true, gomdonOrderId: '77' },
      { gomdonQueue: q2, updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    );
    await b.svc.cancel('u1', 'TUBU1').catch(() => undefined);
    expect(q2.add).not.toHaveBeenCalled();
  });
});

describe('OrdersService.list / activeCount — nhóm trạng thái (tab Đơn hàng)', () => {
  function makeListService() {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = {
      order: { findMany, count },
      variation: { findMany: jest.fn().mockResolvedValue([]) },
      flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
      orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    return { svc: new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal), findMany, count, prisma };
  }

  it('trang đơn và tổng đếm chạy song song, không gói $transaction (bớt BEGIN/COMMIT và xếp hàng một kết nối)', async () => {
    const { svc, findMany, count, prisma } = makeListService();
    await svc.list('u1', {}, 1, 20);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(1);
  });

  it('group=processing → CONFIRMED + PACKED', async () => {
    const { svc, findMany, count } = makeListService();
    await svc.list('u1', { group: 'processing' }, 1, 20);
    const where = { userId: 'u1', status: { in: ['CONFIRMED', 'PACKED'] } };
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(count).toHaveBeenCalledWith({ where });
  });

  it('group=closed → CANCELLED + RETURNED (trước đây RETURNED chỉ thấy ở "Tất cả" — A2-47)', async () => {
    const { svc, findMany } = makeListService();
    await svc.list('u1', { group: 'closed' }, 1, 20);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'u1', status: { in: ['CANCELLED', 'RETURNED'] } } }),
    );
  });

  it('status đơn lẻ thắng group; phân trang giữ nguyên', async () => {
    const { svc, findMany } = makeListService();
    await svc.list('u1', { status: 'SHIPPING', group: 'closed' }, 2, 10);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'u1', status: 'SHIPPING' }, skip: 10, take: 10 }),
    );
  });

  it('không lọc → chỉ theo userId', async () => {
    const { svc, findMany } = makeListService();
    await svc.list('u1', {}, 1, 20);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1' } }));
  });

  describe('cursor keyset (L4-05)', () => {
    const T0 = Date.UTC(2026, 10, 5);
    const mkRow = (n: number, createdMs = T0 + Math.floor(n / 2) * 1000) => ({
      id: `o${String(n).padStart(3, '0')}`, userId: 'u1', status: 'DELIVERED', code: `TUBU${n}`, createdAt: new Date(createdMs), items: [],
    });
    function makeKeysetService(rows: ReturnType<typeof mkRow>[]) {
      const table = fakeKeysetTable(rows);
      const prisma = {
        order: { findMany: table.findMany, count: table.count },
        variation: { findMany: jest.fn().mockResolvedValue([]) },
        flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
        orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
        $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
      } as unknown as PrismaService;
      return { table, svc: new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal) };
    }
    const ids = (r: { data: unknown[] }) => (r.data as { id: string }[]).map((o) => o.id);

    it('trang sau không lặp, không sót khi có đơn mới chen vào đầu giữa hai lần gọi', async () => {
      const { table, svc } = makeKeysetService(Array.from({ length: 25 }, (_, i) => mkRow(i + 1)));
      const p1 = await svc.list('u1', {}, 1, 10);
      expect(p1.meta.nextCursor).toEqual(expect.any(String));
      table.rows.push(mkRow(99, T0 + 60_000));
      const p2 = await svc.list('u1', { cursor: p1.meta.nextCursor as string }, 1, 10);
      const p3 = await svc.list('u1', { cursor: p2.meta.nextCursor as string }, 1, 10);
      const all = [...ids(p1), ...ids(p2), ...ids(p3)];
      expect(new Set(all).size).toBe(25);
      expect(all).not.toContain('o099');
      expect(p3.meta.nextCursor).toBeNull();
    });

    it('cùng createdAt vẫn đủ nhờ id làm khoá phụ; không có cursor giữ offset và trả nextCursor', async () => {
      const { svc } = makeKeysetService(Array.from({ length: 5 }, (_, i) => mkRow(i + 1, T0)));
      const first = await svc.list('u1', {}, 1, 2);
      expect(ids(first)).toEqual(['o005', 'o004']);
      expect(first.meta).toMatchObject({ page: 1, limit: 2, total: 5, nextCursor: expect.any(String) });
      const next = await svc.list('u1', { cursor: first.meta.nextCursor as string }, 1, 2);
      expect(ids(next)).toEqual(['o003', 'o002']);
      const last = await svc.list('u1', { cursor: next.meta.nextCursor as string }, 1, 2);
      expect(ids(last)).toEqual(['o001']);
      expect(last.meta.nextCursor).toBeNull();
    });

    it('cursor hỏng → 400', async () => {
      const { svc } = makeKeysetService([mkRow(1)]);
      await expect(svc.list('u1', { cursor: '@@@' }, 1, 10)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  it('activeCount đếm 4 trạng thái đang xử lý của chính user', async () => {
    const { svc, count } = makeListService();
    count.mockResolvedValue(2);
    await expect(svc.activeCount('u1')).resolves.toEqual({ count: 2 });
    expect(count).toHaveBeenCalledWith({
      where: { userId: 'u1', status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING'] } },
    });
  });
});

describe('OrdersService.list — ô tìm kiếm theo mã đơn / tên sản phẩm (R2-BUYERWEB-8)', () => {
  const order = (id: string, code: string, names: string[]) => ({
    ...baseOrder, id, code, items: names.map((n, i) => ({ ...line(`${id}-${i}`, `v-${id}-${i}`), productName: n })),
  });
  const ORDERS = [
    order('o1', 'TUBU2026101401', ['Dầu gội bưởi', 'Nước rửa chén']),
    order('o2', 'TUBU2026101302', ['Mật ong rừng']),
    order('o3', 'TUBU2026101203', ['Dầu gội bồ kết']),
  ];

  function makeSearchService() {
    const findMany = jest.fn(async (args: { where: Record<string, unknown>; select?: unknown }) => {
      if (args.select) return ORDERS.map(({ id, code, items }) => ({ id, code, createdAt: new Date(0), items: items.map((i) => ({ productName: i.productName })) }));
      const ids = (args.where.id as { in: string[] } | undefined)?.in;
      return ids ? ORDERS.filter((o) => ids.includes(o.id)) : [];
    });
    const count = jest.fn().mockResolvedValue(999);
    const prisma = {
      order: { findMany, count },
      variation: { findMany: jest.fn().mockResolvedValue([]) },
      flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
      orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    return { svc: new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal), findMany, count };
  }

  it('gõ không dấu vẫn khớp tên sản phẩm có dấu, đơn mới nhất trước, tổng = số đơn khớp', async () => {
    const { svc } = makeSearchService();
    const res = await svc.list('u1', { q: 'dau goi' }, 1, 20);
    expect(res.data.map((o) => o.code)).toEqual(['TUBU2026101401', 'TUBU2026101203']);
    expect(res.meta).toEqual({ page: 1, limit: 20, total: 2 });
  });

  it('khớp mã đơn (không phân biệt hoa thường, bỏ dấu # đầu)', async () => {
    const { svc } = makeSearchService();
    const res = await svc.list('u1', { q: '#tubu20261013' }, 1, 20);
    expect(res.data.map((o) => o.code)).toEqual(['TUBU2026101302']);
  });

  it('chỉ quét đơn của chính user và áp luôn bộ lọc trạng thái', async () => {
    const { svc, findMany } = makeSearchService();
    await svc.list('u1', { q: 'mat ong', group: 'closed' }, 1, 20);
    expect(findMany.mock.calls[0]![0].where).toEqual({ userId: 'u1', status: { in: ['CANCELLED', 'RETURNED'] } });
  });

  it('phân trang trên tập đã khớp', async () => {
    const { svc } = makeSearchService();
    const page2 = await svc.list('u1', { q: 'dau goi' }, 2, 1);
    expect(page2.data.map((o) => o.code)).toEqual(['TUBU2026101203']);
    expect(page2.meta.total).toBe(2);
  });

  it('không khớp đơn nào → danh sách rỗng, không truy vấn trang', async () => {
    const { svc, findMany } = makeSearchService();
    const res = await svc.list('u1', { q: 'khong co' }, 1, 20);
    expect(res.data).toEqual([]);
    expect(res.meta.total).toBe(0);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('q rỗng/chỉ khoảng trắng → danh sách thường (đếm bằng count)', async () => {
    const { svc, count } = makeSearchService();
    await svc.list('u1', { q: '   ' }, 1, 20);
    expect(count).toHaveBeenCalled();
  });
});

describe('OrdersService — ảnh + tồn kho từng dòng đơn (join theo variationId, không thêm cột)', () => {
  const v = (id: string, over: Record<string, unknown> = {}, product: Record<string, unknown> = {}) => ({
    id, stock: 5, isActive: true, retailPrice: 60000, salePrice: null, ...over,
    product: { thumbnail: `https://img.test/${id}.jpg`, images: [], isActive: true, approvalStatus: 'APPROVED', ...product },
  });

  function makeMediaService(
    orders: Record<string, unknown>[],
    variations: Record<string, unknown>[],
    products: Record<string, unknown>[] = [],
    flashing: string[] = [],
    flashSale?: { resolveEffective: jest.Mock },
  ) {
    const variationFindMany = jest.fn().mockResolvedValue(variations);
    const productFindMany = jest.fn().mockResolvedValue(products);
    const flashItemFindMany = jest.fn().mockResolvedValue(flashing.map((variationId) => ({ variationId })));
    const prisma = {
      order: {
        findMany: jest.fn().mockResolvedValue(orders),
        count: jest.fn().mockResolvedValue(orders.length),
        findUnique: jest.fn().mockResolvedValue(orders[0] ?? null),
      },
      variation: { findMany: variationFindMany },
      product: { findMany: productFindMany },
      flashSaleItem: { findMany: flashItemFindMany },
      orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    const svc = new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal, undefined, undefined, undefined, flashSale as never);
    return { svc, variationFindMany, productFindMany, flashItemFindMany };
  }

  it('list: MỘT truy vấn variation cho cả trang; mỗi dòng có thumbnail/stock/available/currentPrice', async () => {
    const orders = [
      { ...baseOrder, id: 'o1', code: 'A', items: [line('i1', 'v1'), line('i2', 'v2')] },
      { ...baseOrder, id: 'o2', code: 'B', items: [line('i3', 'v1')] },
    ];
    const { svc, variationFindMany } = makeMediaService(orders, [v('v1', { salePrice: 55000 }), v('v2', { stock: 0 })]);
    const res = await svc.list('u1', {}, 1, 20);
    expect(variationFindMany).toHaveBeenCalledTimes(1);
    expect(variationFindMany.mock.calls[0]![0].where).toEqual({ id: { in: ['v1', 'v2'] } });
    expect(res.data[0]!.items[0]).toMatchObject({ id: 'i1', thumbnail: 'https://img.test/v1.jpg', stock: 5, available: true, currentPrice: 55000 });
    expect(res.data[0]!.items[1]).toMatchObject({ id: 'i2', stock: 0, available: false, currentPrice: 60000 });
    expect(res.data[1]!.items[0]).toMatchObject({ id: 'i3', available: true });
  });

  it('ảnh bìa dòng đơn: tồn ảo 99.999.988 bị kẹp ở 100.000, tồn thật trên 20 là 99, vẫn còn hàng (W31)', async () => {
    const orders = [{ ...baseOrder, id: 'o1', code: 'A', items: [line('i1', 'v1'), line('i2', 'v2'), line('i3', 'v3')] }];
    const { svc } = makeMediaService(orders, [v('v1', { stock: 99_999_988 }), v('v2', { stock: 37 }), v('v3', { stock: 12 })]);
    const res = await svc.list('u1', {}, 1, 20);
    expect(res.data[0]!.items.map((i) => [i.id, i.stock, i.available])).toEqual([['i1', 100_000, true], ['i2', 99, true], ['i3', 12, true]]);
  });

  it('D11: danh sách đơn của khách select riêng, không kéo shippingHistory/invoiceRequest; chi tiết đơn vẫn đọc đủ cột', async () => {
    const orders = [{ ...baseOrder, id: 'o1', items: [line('i1', 'v1')], shippingHistory: [{ at: 'x' }], invoiceRequest: { taxCode: '1' } }];
    const { svc } = makeMediaService(orders, [v('v1')]);
    const prisma = (svc as unknown as { prisma: { order: { findMany: jest.Mock; findUnique: jest.Mock } } }).prisma;
    await svc.list('u1', {}, 1, 20);
    const args = prisma.order.findMany.mock.calls[0]![0];
    expect(args.include).toBeUndefined();
    expect(args.select).toMatchObject({ id: true, code: true, status: true, total: true, shippingStatus: true, shippingAddress: true, items: true });
    expect(args.select).not.toHaveProperty('shippingHistory');
    expect(args.select).not.toHaveProperty('invoiceRequest');
    await svc.detailView('u1', 'TUBU1').catch(() => undefined);
    expect(prisma.order.findUnique.mock.calls[0]![0].include).toEqual({ items: true });
  });

  it('D11: tìm trong đơn cũng dùng select của danh sách khi nạp trang', async () => {
    const orders = [{ ...baseOrder, id: 'o1', code: 'TUBU1', items: [{ ...line('i1', 'v1'), productName: 'Nến thơm' }] }];
    const { svc } = makeMediaService(orders, [v('v1')]);
    const prisma = (svc as unknown as { prisma: { order: { findMany: jest.Mock } } }).prisma;
    await svc.list('u1', { q: 'nen' }, 1, 20);
    const pageQuery = prisma.order.findMany.mock.calls[1]![0];
    expect(pageQuery.include).toBeUndefined();
    expect(pageQuery.select).not.toHaveProperty('shippingHistory');
  });

  it('D3: không đọc cột images của sản phẩm; chỉ sản phẩm không có thumbnail mới tốn một câu images[1]', async () => {
    const orders = [{ ...baseOrder, id: 'o1', items: [line('i1', 'v1'), line('i2', 'v2')] }];
    const bare = (id: string, thumbnail: string | null) => {
      const { images: _i, ...product } = v(id).product as Record<string, unknown>;
      return { ...v(id), product: { ...product, id: `p-${id}`, thumbnail } };
    };
    const { svc, variationFindMany } = makeMediaService(orders, [bare('v1', 'https://img.test/v1.jpg'), bare('v2', null)]);
    const prisma = (svc as unknown as { prisma: { $queryRaw?: jest.Mock } }).prisma;
    prisma.$queryRaw = jest.fn().mockResolvedValue([{ id: 'p-v2', cover: 'https://res.cloudinary.com/x/first.jpg' }]);
    const res = await svc.list('u1', {}, 1, 20);
    expect(variationFindMany.mock.calls[0]![0].select.product.select).not.toHaveProperty('images');
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(res.data[0]!.items.map((i) => i.thumbnail)).toEqual(['https://img.test/v1.jpg', 'https://res.cloudinary.com/x/first.jpg']);
  });

  it.each([
    ['variation tắt', { isActive: false }, {}],
    ['sản phẩm tắt', {}, { isActive: false }],
    ['sản phẩm chưa duyệt', {}, { approvalStatus: 'PENDING_REVIEW' }],
    ['sản phẩm bị từ chối', {}, { approvalStatus: 'REJECTED' }],
  ])('available=false khi %s', async (_label, vOver, pOver) => {
    const { svc } = makeMediaService([{ ...baseOrder, items: [line('i1', 'v1')] }], [v('v1', vOver, pOver)]);
    const res = await svc.list('u1', {}, 1, 20);
    expect(res.data[0]!.items[0]!.available).toBe(false);
  });

  it.each([
    ['sản phẩm đang bán', {}, {}, true],
    ['chỉ variation tắt (trang sản phẩm vẫn mở được)', { isActive: false }, {}, true],
    ['sản phẩm tắt', {}, { isActive: false }, false],
    ['sản phẩm chưa duyệt', {}, { approvalStatus: 'PENDING_REVIEW' }, false],
    ['sản phẩm bị từ chối', {}, { approvalStatus: 'REJECTED' }, false],
  ])('productPublic theo trang sản phẩm công khai: %s', async (_label, vOver, pOver, expected) => {
    const { svc } = makeMediaService([{ ...baseOrder, items: [line('i1', 'v1')] }], [v('v1', vOver, pOver)]);
    const res = await svc.list('u1', {}, 1, 20);
    expect(res.data[0]!.items[0]!.productPublic).toBe(expected);
  });

  it.each([
    ['đang bán', {}, {}, false],
    ['hết tồn nhưng còn bán (Tạm hết hàng)', { stock: 0 }, {}, false],
    ['variation tắt', { isActive: false }, {}, true],
    ['sản phẩm tắt', {}, { isActive: false }, true],
    ['sản phẩm chưa duyệt', {}, { approvalStatus: 'PENDING_REVIEW' }, true],
  ])('discontinued (Mua lại ghi "Ngừng bán" thay vì "Tạm hết hàng"): %s', async (_label, vOver, pOver, expected) => {
    const { svc } = makeMediaService([{ ...baseOrder, items: [line('i1', 'v1')] }], [v('v1', vOver, pOver)]);
    const res = await svc.list('u1', {}, 1, 20);
    expect(res.data[0]!.items[0]!.discontinued).toBe(expected);
  });

  it('flashActive: biến thể có đợt Giờ vàng đang chạy (một truy vấn cho cả trang, lọc đợt bật và trong khung giờ)', async () => {
    const orders = [{ ...baseOrder, items: [line('i1', 'v1'), line('i2', 'v2')] }];
    const { svc, flashItemFindMany } = makeMediaService(orders, [v('v1'), v('v2')], [], ['v2']);
    const res = await svc.list('u1', {}, 1, 20);
    expect(flashItemFindMany).toHaveBeenCalledTimes(1);
    const where = flashItemFindMany.mock.calls[0]![0].where;
    expect(where.variationId).toEqual({ in: ['v1', 'v2'] });
    expect(where.flashSale).toMatchObject({ isActive: true, startAt: { lte: expect.any(Date) }, endAt: { gt: expect.any(Date) } });
    expect(res.data[0]!.items.map((it) => it.flashActive)).toEqual([false, true]);
  });

  // Sheet Mua lại phải hiện đúng giá giỏ sẽ tính: giá Giờ vàng còn suất của chính khách này (cùng nguồn với giỏ), không phải giá thường.
  describe('giá Giờ vàng giỏ sẽ tính (flashPrice, flashAllowance)', () => {
    const offer = (over: Record<string, unknown> = {}) => ({ flashPrice: 40000, itemId: 'fi1', endAt: new Date(), soldCount: 1, quota: 10, quotaLeft: 9, perUserLeft: 3, allowance: 3, ...over });
    const resolver = (entries: Record<string, unknown>) => ({ resolveEffective: jest.fn().mockResolvedValue(new Map(Object.entries(entries))) });

    it('tra một lần cho cả trang theo khách đang xem; biến thể có suất mở mang giá và số suất, biến thể khác null', async () => {
      const flashSale = resolver({ v2: offer() });
      const { svc } = makeMediaService([{ ...baseOrder, items: [line('i1', 'v1'), line('i2', 'v2')] }], [v('v1'), v('v2')], [], [], flashSale);
      const res = await svc.list('u1', {}, 1, 20);
      expect(flashSale.resolveEffective).toHaveBeenCalledTimes(1);
      expect(flashSale.resolveEffective).toHaveBeenCalledWith(['v1', 'v2'], expect.any(Date), 'u1');
      expect(res.data[0]!.items.map((it) => [it.flashPrice, it.flashAllowance])).toEqual([[null, null], [40000, 3]]);
    });

    it('giá Giờ vàng cao hơn giá đang bán thì lấy giá đang bán (giỏ lấy giá thấp hơn)', async () => {
      const flashSale = resolver({ v1: offer({ flashPrice: 70000 }) });
      const { svc } = makeMediaService([{ ...baseOrder, items: [line('i1', 'v1')] }], [v('v1', { salePrice: 55000 })], [], [], flashSale);
      const res = await svc.list('u1', {}, 1, 20);
      expect(res.data[0]!.items[0]).toMatchObject({ currentPrice: 55000, flashPrice: 55000 });
    });

    it('khách đã dùng hết suất: vẫn trả giá và allowance 0 để sheet tính giá thường', async () => {
      const flashSale = resolver({ v1: offer({ perUserLeft: 0, allowance: 0 }) });
      const { svc } = makeMediaService([{ ...baseOrder, items: [line('i1', 'v1')] }], [v('v1')], [], [], flashSale);
      const res = await svc.list('u1', {}, 1, 20);
      expect(res.data[0]!.items[0]).toMatchObject({ flashPrice: 40000, flashAllowance: 0 });
    });

    it('không có suất nào mở, hay chưa có bộ tra Giờ vàng (call site cũ): cả hai null, trường vẫn có mặt để client biết API mới', async () => {
      const none = makeMediaService([{ ...baseOrder, items: [line('i1', 'v1')] }], [v('v1')], [], [], resolver({}));
      expect((await none.svc.list('u1', {}, 1, 20)).data[0]!.items[0]).toMatchObject({ flashPrice: null, flashAllowance: null });
      const bare = makeMediaService([{ ...baseOrder, items: [line('i1', 'v1')] }], [v('v1')]);
      expect((await bare.svc.list('u1', {}, 1, 20)).data[0]!.items[0]).toMatchObject({ flashPrice: null, flashAllowance: null });
    });

    it('dòng đã mất biến thể: không có giá Giờ vàng', async () => {
      const flashSale = resolver({});
      const { svc } = makeMediaService([{ ...baseOrder, items: [line('i1', 'gone')] }], [], [], [], flashSale);
      const res = await svc.list('u1', {}, 1, 20);
      expect(res.data[0]!.items[0]).toMatchObject({ flashPrice: null, flashAllowance: null });
    });
  });

  it('variation đã bị xoá → discontinued true dù sản phẩm còn bán', async () => {
    const { svc } = makeMediaService(
      [{ ...baseOrder, items: [{ ...line('i1', 'gone'), productSlug: 'tra-xanh' }] }],
      [],
      [{ slug: 'tra-xanh', isActive: true, approvalStatus: 'APPROVED' }],
    );
    const res = await svc.list('u1', {}, 1, 20);
    expect(res.data[0]!.items[0]).toMatchObject({ available: false, productPublic: true, discontinued: true });
  });

  describe('variation đã bị xoá (gắn mã Pancake xoá biến thể tạm của sản phẩm đối tác): productPublic tra theo slug đã lưu trong dòng đơn', () => {
    const goneLine = (slug: string | null) => ({ ...line('i1', 'gone'), productSlug: slug });

    it('sản phẩm vẫn đang bán → productPublic true, khách vẫn viết đánh giá và mở trang sản phẩm được', async () => {
      const { svc, productFindMany } = makeMediaService(
        [{ ...baseOrder, items: [goneLine('tra-xanh')] }],
        [],
        [{ slug: 'tra-xanh', isActive: true, approvalStatus: 'APPROVED' }],
      );
      const res = await svc.list('u1', {}, 1, 20);
      expect(res.data[0]!.items[0]!.productPublic).toBe(true);
      expect(productFindMany.mock.calls[0]![0].where).toEqual({ slug: { in: ['tra-xanh'] } });
    });

    it.each([
      ['sản phẩm đã tắt', [{ slug: 'tra-xanh', isActive: false, approvalStatus: 'APPROVED' }]],
      ['sản phẩm bị rút duyệt', [{ slug: 'tra-xanh', isActive: true, approvalStatus: 'PENDING_REVIEW' }]],
      ['sản phẩm đã bị xoá hẳn', []],
    ])('%s → productPublic false (không dẫn khách tới trang 404)', async (_label, products) => {
      const { svc } = makeMediaService([{ ...baseOrder, items: [goneLine('tra-xanh')] }], [], products);
      const res = await svc.list('u1', {}, 1, 20);
      expect(res.data[0]!.items[0]!.productPublic).toBe(false);
    });

    it('đơn cũ không lưu slug → productPublic false, không truy vấn sản phẩm', async () => {
      const { svc, productFindMany } = makeMediaService([{ ...baseOrder, items: [goneLine(null)] }], []);
      const res = await svc.list('u1', {}, 1, 20);
      expect(res.data[0]!.items[0]!.productPublic).toBe(false);
      expect(productFindMany).not.toHaveBeenCalled();
    });

    it('mọi biến thể còn → không truy vấn sản phẩm thêm', async () => {
      const { svc, productFindMany } = makeMediaService([{ ...baseOrder, items: [line('i1', 'v1')] }], [v('v1')]);
      await svc.list('u1', {}, 1, 20);
      expect(productFindMany).not.toHaveBeenCalled();
    });
  });

  it('variation đã bị xoá → thumbnail null, stock 0, available false, currentPrice null', async () => {
    const { svc } = makeMediaService([{ ...baseOrder, items: [line('i1', 'gone')] }], []);
    const res = await svc.list('u1', {}, 1, 20);
    expect(res.data[0]!.items[0]).toMatchObject({ thumbnail: null, stock: 0, available: false, currentPrice: null });
  });

  it('thumbnail rơi về images[0] khi product.thumbnail null', async () => {
    const { svc } = makeMediaService(
      [{ ...baseOrder, items: [line('i1', 'v1')] }],
      [v('v1', {}, { thumbnail: null, images: ['https://img.test/first.jpg'] })],
    );
    const res = await svc.list('u1', {}, 1, 20);
    expect(res.data[0]!.items[0]!.thumbnail).toBe('https://img.test/first.jpg');
  });

  it('detailView: gắn media cho đơn của chính user; đơn không có dòng nào → không truy vấn variation', async () => {
    const withItems = makeMediaService([{ ...baseOrder, items: [line('i1', 'v1')] }], [v('v1')]);
    const view = await withItems.svc.detailView('u1', 'TUBU1');
    expect(view.items[0]).toMatchObject({ id: 'i1', available: true, stock: 5 });

    const empty = makeMediaService([{ ...baseOrder, items: [] }], []);
    await empty.svc.detailView('u1', 'TUBU1');
    expect(empty.variationFindMany).not.toHaveBeenCalled();
  });

  it('detailView: statusTimes chỉ gồm trạng thái + giờ lần đầu chạm (bỏ dòng chuyển về chính nó), chỉ đọc sổ của đúng đơn, không lộ ghi chú/người thao tác', async () => {
    const order = { ...baseOrder, items: [] };
    const history = jest.fn().mockResolvedValue([
      { fromStatus: 'PENDING_PAYMENT', toStatus: 'CONFIRMED', createdAt: new Date('2026-10-01T03:00:00Z') },
      { fromStatus: 'CONFIRMED', toStatus: 'PACKED', createdAt: new Date('2026-10-01T05:00:00Z') },
      { fromStatus: 'PACKED', toStatus: 'PACKED', createdAt: new Date('2026-10-01T06:00:00Z') },
      { fromStatus: 'PACKED', toStatus: 'SHIPPING', createdAt: new Date('2026-10-02T01:00:00Z') },
    ]);
    const prisma = {
      order: { findUnique: jest.fn().mockResolvedValue(order), findMany: jest.fn().mockResolvedValue([]) },
      variation: { findMany: jest.fn() },
      flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
      orderStatusHistory: { findMany: history },
    } as unknown as PrismaService;
    const view = await new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal).detailView('u1', 'TUBU1');
    expect(view.statusTimes).toEqual({
      CONFIRMED: '2026-10-01T03:00:00.000Z',
      PACKED: '2026-10-01T05:00:00.000Z',
      SHIPPING: '2026-10-02T01:00:00.000Z',
    });
    const q = history.mock.calls[0][0];
    expect(q.where).toEqual({ orderId: 'o1' });
    expect(Object.keys(q.select).sort()).toEqual(['createdAt', 'fromStatus', 'toStatus']);
    // Đọc mọi dòng theo giờ rồi lọc ở bộ nhớ: không cắt theo số dòng (lịch sử dài không làm rớt trạng thái mới nhất), không `distinct` theo
    // trạng thái (dòng tự sửa cùng trạng thái đứng đầu sẽ che lần vào thật về sau).
    expect(q).not.toHaveProperty('distinct');
    expect(q.orderBy).toEqual({ createdAt: 'asc' });
    expect(q).not.toHaveProperty('take');
  });

  it('detailView: dòng khách tự sửa (CONFIRMED → CONFIRMED) đứng đầu không che lần vào CONFIRMED thật về sau (kho lùi PACKED → CONFIRMED)', async () => {
    const order = { ...baseOrder, items: [] };
    const history = jest.fn().mockResolvedValue([
      { fromStatus: 'CONFIRMED', toStatus: 'CONFIRMED', createdAt: new Date('2026-10-01T02:00:00Z') },
      { fromStatus: 'CONFIRMED', toStatus: 'PACKED', createdAt: new Date('2026-10-01T03:00:00Z') },
      { fromStatus: 'PACKED', toStatus: 'CONFIRMED', createdAt: new Date('2026-10-01T04:00:00Z') },
      { fromStatus: 'CONFIRMED', toStatus: 'CONFIRMED', createdAt: new Date('2026-10-01T05:00:00Z') },
    ]);
    const prisma = {
      order: { findUnique: jest.fn().mockResolvedValue(order), findMany: jest.fn().mockResolvedValue([]) },
      variation: { findMany: jest.fn() },
      flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
      orderStatusHistory: { findMany: history },
    } as unknown as PrismaService;
    const view = await new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal).detailView('u1', 'TUBU1');
    expect(view.statusTimes).toEqual({ PACKED: '2026-10-01T03:00:00.000Z', CONFIRMED: '2026-10-01T04:00:00.000Z' });
  });

  it('detailView: đơn định kỳ trả phần ghi chú của khách (dấu hệ thống ở lại cho kho); đơn khác trả nguyên ghi chú', async () => {
    const build = (over: Record<string, unknown>) => {
      const order = { ...baseOrder, items: [], ...over };
      const prisma = {
        order: { findUnique: jest.fn().mockResolvedValue(order), findMany: jest.fn().mockResolvedValue([]) },
        variation: { findMany: jest.fn() },
        flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
        orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService;
      return new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal).detailView('u1', 'TUBU1');
    };
    expect((await build({ source: 'subscription', note: `${SUBSCRIPTION_ORDER_NOTE}${SUBSCRIPTION_NOTE_SEP}Giao giờ HC` })).note).toBe('Giao giờ HC');
    expect((await build({ source: 'subscription', note: SUBSCRIPTION_ORDER_NOTE })).note).toBe(SUBSCRIPTION_ORDER_NOTE);
    expect((await build({ source: 'checkout', note: 'Gọi trước' })).note).toBe('Gọi trước');
  });

  describe('detailView: cancelReason', () => {
    const build = (status: string, historyRows: unknown[]) => {
      const history = jest.fn().mockImplementation((args: { select?: Record<string, boolean> }) =>
        Promise.resolve(args.select && 'actorType' in args.select ? historyRows : []),
      );
      const prisma = {
        order: { findUnique: jest.fn().mockResolvedValue({ ...baseOrder, status, items: [] }), findMany: jest.fn().mockResolvedValue([]) },
        variation: { findMany: jest.fn() },
        flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
        orderStatusHistory: { findMany: history },
      } as unknown as PrismaService;
      return { history, svc: new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal) };
    };

    it('đơn đã huỷ: trả câu an toàn từ dòng huỷ của sổ lịch sử, đọc đúng đơn và không kèm actorId', async () => {
      const { svc, history } = build('CANCELLED', [
        { fromStatus: 'CONFIRMED', toStatus: 'CANCELLED', actorType: 'PANCAKE', note: 'Pancake: giao không thành, hàng đã hoàn về kho', createdAt: new Date('2026-11-05T03:00:00Z') },
      ]);
      const view = await svc.detailView('u1', 'TUBU1');
      expect(view.cancelReason).toBe('Tubu Tree đã huỷ đơn này. Cần biết thêm, bạn liên hệ CSKH.');
      expect(JSON.stringify(view)).not.toContain('hàng đã hoàn về kho');
      const q = history.mock.calls.map((c) => c[0]).find((a) => a.select && 'actorType' in a.select);
      expect(q.where).toEqual({ orderId: 'o1', toStatus: 'CANCELLED' });
      expect(Object.keys(q.select).sort()).toEqual(['actorType', 'createdAt', 'fromStatus', 'note', 'toStatus']);
    });

    it('khách tự huỷ có lý do: "Bạn đã huỷ: <nhãn>"', async () => {
      const { svc } = build('CANCELLED', [
        { fromStatus: 'CONFIRMED', toStatus: 'CANCELLED', actorType: 'CUSTOMER', note: 'Khách huỷ: Đổi ý, không muốn mua nữa', createdAt: new Date('2026-11-05T03:00:00Z') },
      ]);
      expect((await svc.detailView('u1', 'TUBU1')).cancelReason).toBe('Bạn đã huỷ: Đổi ý, không muốn mua nữa');
    });

    it('đơn đã huỷ nhưng sổ không có dòng huỷ (đơn cũ): null', async () => {
      const { svc } = build('CANCELLED', []);
      expect((await svc.detailView('u1', 'TUBU1')).cancelReason).toBeNull();
    });

    it('đơn chưa huỷ: null và không đọc ghi chú của sổ lịch sử', async () => {
      const { svc, history } = build('CONFIRMED', [
        { fromStatus: 'CONFIRMED', toStatus: 'CANCELLED', actorType: 'ADMIN', note: 'Admin: bí mật', createdAt: new Date() },
      ]);
      const view = await svc.detailView('u1', 'TUBU1');
      expect(view.cancelReason).toBeNull();
      expect(history.mock.calls.every((c) => !(c[0].select && 'actorType' in c[0].select))).toBe(true);
    });
  });

  it('D4: đơn đối tác tự giao → chi tiết đơn nêu gian hàng giao + hotline, và các đơn cùng lần đặt', async () => {
    const order = { ...baseOrder, code: 'TUBU2', items: [], fulfiller: 'MERCHANT', fulfillerStorefrontId: 'sf-a', checkoutGroup: 'TUBU1' };
    const siblings = [{ code: 'TUBU1', status: 'CONFIRMED', total: 120_000, fulfiller: 'TUBU', fulfillerStorefront: null }];
    const prisma = {
      order: { findUnique: jest.fn().mockResolvedValue(order), findMany: jest.fn().mockResolvedValue(siblings) },
      storefront: { findUnique: jest.fn().mockResolvedValue({ title: 'Xanh Shop', warehousePhone: '0909000111' }) },
      variation: { findMany: jest.fn() },
      flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
      orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const view = await new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal).detailView('u1', 'TUBU2');
    expect(view.fulfilment).toEqual({ kind: 'MERCHANT', name: 'Xanh Shop', phone: '0909000111' });
    expect(view.siblings).toEqual([{ code: 'TUBU1', status: 'CONFIRMED', total: 120_000, fulfillerName: 'Tubu Tree', parcel: { kind: 'tubu', deliveryDate: null, slot: null } }]);
    expect((prisma.order.findMany as jest.Mock).mock.calls[0][0].where).toEqual({
      checkoutGroup: 'TUBU1',
      userId: 'u1',
      code: { not: 'TUBU2' },
    });
  });

  it('đơn tách kiện: chi tiết đơn trả loại kiện + lịch giao của đơn này và của từng đơn cùng lần đặt (Thực phẩm D+1, Hoa khung giờ)', async () => {
    const order = { ...baseOrder, code: 'TUBU3', items: [], fulfiller: 'TUBU', checkoutGroup: 'TUBU3', shippingAddress: { ward: 'P1', food: { date: '2026-12-17', cutoff: '21:00', afterCutoff: false } } };
    const siblings = [
      { code: 'TUBU4', status: 'CONFIRMED', total: 90_000, fulfiller: 'MERCHANT', fulfillerStorefront: { title: 'La Vie Est Belle' }, shippingAddress: { flower: { delivery: { date: '2026-12-16', slot: '10:00-12:00' } } } },
      { code: 'TUBU5', status: 'CONFIRMED', total: 50_000, fulfiller: 'TUBU', fulfillerStorefront: null, shippingAddress: { ward: 'P1' } },
    ];
    const prisma = {
      order: { findUnique: jest.fn().mockResolvedValue(order), findMany: jest.fn().mockResolvedValue(siblings) },
      storefront: { findUnique: jest.fn() },
      variation: { findMany: jest.fn() },
      flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
      orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const view = await new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal).detailView('u1', 'TUBU3');
    expect(view.parcel).toEqual({ kind: 'food', deliveryDate: '2026-12-17', slot: null });
    expect(view.siblings!.map((sb) => sb.parcel)).toEqual([
      { kind: 'flower', deliveryDate: '2026-12-16', slot: '10:00-12:00' },
      { kind: 'tubu', deliveryDate: null, slot: null },
    ]);
    expect((prisma.order.findMany as jest.Mock).mock.calls[0][0].select.shippingAddress).toBe(true);
  });

  describe('R4-BUYER-6: đơn tách của gian hàng đối tác nêu mã giảm giá của lần đặt', () => {
    const detailWith = async (order: Record<string, unknown>, siblings: Record<string, unknown>[]) => {
      const prisma = {
        order: { findUnique: jest.fn().mockResolvedValue(order), findMany: jest.fn().mockResolvedValue(siblings) },
        storefront: { findUnique: jest.fn().mockResolvedValue({ title: 'Xanh Shop', warehousePhone: null }) },
        variation: { findMany: jest.fn() },
        flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
        orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService;
      return new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal).detailView('u1', String(order.code));
    };
    const sibling = (over: Record<string, unknown> = {}) => ({
      code: 'TUBU1', status: 'CONFIRMED', total: 120_000, fulfiller: 'TUBU', fulfillerStorefront: null, couponCode: null, ...over,
    });

    it('đơn đối tác không giữ lượt dùng mã (couponCode null) mà đơn đầu của nhóm giữ → trả groupCouponCode để màn khách ghi đúng mã', async () => {
      const order = { ...baseOrder, code: 'TUBU2', items: [], fulfiller: 'MERCHANT', fulfillerStorefrontId: 'sf-a', checkoutGroup: 'TUBU1', couponCode: null };
      const view = await detailWith(order, [sibling({ couponCode: 'XANH10' })]);
      expect(view.groupCouponCode).toBe('XANH10');
      expect(view.couponCode).toBeNull();
    });

    it('đơn giữ mã thì không cần groupCouponCode; nhóm không có mã thì null', async () => {
      const holder = { ...baseOrder, code: 'TUBU1', items: [], fulfiller: 'TUBU', checkoutGroup: 'TUBU1', couponCode: 'XANH10' };
      expect((await detailWith(holder, [sibling({ code: 'TUBU2', couponCode: null })])).groupCouponCode).toBeNull();
      const none = { ...baseOrder, code: 'TUBU2', items: [], fulfiller: 'MERCHANT', fulfillerStorefrontId: 'sf-a', checkoutGroup: 'TUBU1', couponCode: null };
      expect((await detailWith(none, [sibling()])).groupCouponCode).toBeNull();
    });

    it('chỉ đọc thêm cột couponCode của đơn cùng nhóm, đơn không tách không truy vấn nhóm', async () => {
      const order = { ...baseOrder, code: 'TUBU2', items: [], fulfiller: 'MERCHANT', fulfillerStorefrontId: 'sf-a', checkoutGroup: 'TUBU1', couponCode: null };
      const prisma = {
        order: { findUnique: jest.fn().mockResolvedValue(order), findMany: jest.fn().mockResolvedValue([sibling()]) },
        storefront: { findUnique: jest.fn().mockResolvedValue({ title: 'Xanh Shop', warehousePhone: null }) },
        variation: { findMany: jest.fn() },
        flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
        orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService;
      await new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal).detailView('u1', 'TUBU2');
      expect((prisma.order.findMany as jest.Mock).mock.calls[0][0].select).toMatchObject({ couponCode: true });
      const solo = makeMediaService([{ ...baseOrder, items: [] }], []);
      expect((await solo.svc.detailView('u1', 'TUBU1')).groupCouponCode).toBeNull();
    });
  });

  it('R2-MERCHANT-14, R3-MERCHANT-1: đơn trả cho khách không kèm phí sàn đối tác, hoa hồng CTV, mã đơn Pancake, khoá chống đặt trùng hay cột vận hành nội bộ', async () => {
    const internal = {
      merchantCommissionPct: '0.1500',
      commission: 12_000,
      endCustomerKey: '0909',
      pancakeSyncError: 'lỗi',
      pancakePushStatus: 'FAILED',
      pancakePushAttempts: 3,
      pancakeAttention: 'X',
      merchantSlaNotifiedAt: new Date(),
      gomdonAttempt: 1,
      pancakeOrderId: 'pk-1',
      idempotencyKey: 'idem-1',
      reviewInvitedAt: new Date(),
      autoCancelBlockedAt: new Date(),
      recipientSearch: 'nguyen van a 12 le loi',
    };
    const { svc } = makeMediaService([{ ...baseOrder, ...internal, items: [] }], []);
    const view = (await svc.detailView('u1', 'TUBU1')) as unknown as Record<string, unknown>;
    const page = (await svc.list('u1', {}, 1, 20)).data[0] as unknown as Record<string, unknown>;
    for (const k of Object.keys(internal)) {
      expect(view).not.toHaveProperty(k);
      expect(page).not.toHaveProperty(k);
    }
    expect(view).toMatchObject({ code: baseOrder.code, total: baseOrder.total });
  });

  describe('canCancel — nút "Hủy đơn" theo đúng luật huỷ của khách, gồm mốc bàn giao vận chuyển (R3-CANCEL-2)', () => {
    it.each([
      ['Đang đóng gói, chưa đặt hãng', { status: 'PACKED' }, true],
      ['Đang đóng gói, kho đã đặt hãng (Pancake gắn mã GHN)', { status: 'PACKED', shippingCode: 'GHN1933', shippingPartner: 'GHN' }, false],
      ['Đã xác nhận, gian hàng đã gửi hàng', { status: 'CONFIRMED', shippedAt: new Date() }, false],
      ['Đang đóng gói, mã vận đơn là của Gomdon (bưu tá chưa tới)', { status: 'PACKED', hasRecyclingPickup: true, gomdonPartnerCode: 'BE1', shippingCode: 'BE1', gomdonStatus: '1' }, true],
      ['Bưu tá Gomdon đã lấy hàng', { status: 'CONFIRMED', hasRecyclingPickup: true, gomdonPartnerCode: 'BE1', gomdonStatus: '3' }, false],
      ['Đang giao', { status: 'SHIPPING' }, false],
      ['Đơn đại lý đang đóng gói', { status: 'PACKED', type: 'DEALER' }, false],
      ['CTV xem đơn lên hộ khách đã trả', { status: 'CONFIRMED', placedForCustomer: true, paymentStatus: 'PAID', referrerUserId: 'u1' }, false],
      [
        'Chờ chuyển khoản, hệ thống đã thôi tự huỷ vì Pancake đã gửi hàng (R5-SYNC-1)',
        { status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', autoCancelBlockedAt: new Date() },
        false,
      ],
    ])('%s → canCancel=%s (list + chi tiết)', async (_label, over, expected) => {
      const { svc } = makeMediaService([{ ...baseOrder, ...over, items: [] }], []);
      expect((await svc.detailView('u1', 'TUBU1')).canCancel).toBe(expected);
      expect((await svc.list('u1', {}, 1, 20)).data[0]!.canCancel).toBe(expected);
    });

    it('khớp đúng lần huỷ thật: canCancel=false thì POST huỷ bị từ chối với lời "đã bàn giao"', async () => {
      const shipped = { ...baseOrder, status: 'PACKED', shippingCode: 'GHN1933', shippingPartner: 'GHN' };
      const { svc } = makeMediaService([{ ...shipped, items: [] }], []);
      expect((await svc.detailView('u1', 'TUBU1')).canCancel).toBe(false);
      const { svc: cancelSvc, updateMany } = makeService(shipped);
      await expect(cancelSvc.cancel('u1', 'TUBU1')).rejects.toThrow('Đơn đã bàn giao cho đơn vị vận chuyển');
      expect(updateMany).not.toHaveBeenCalled();
    });
  });

  describe('đơn chờ chuyển khoản mà hàng đã bàn giao vận chuyển — hệ thống thôi tự huỷ (R5-SYNC-1)', () => {
    const created = new Date('2026-10-14T01:20:56.000Z');
    const waiting = { ...baseOrder, type: 'RETAIL', status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', createdAt: created, items: [] };

    it('không còn hạn thanh toán / "quá hạn đơn sẽ tự huỷ", không có nút huỷ, báo app/web hiện câu trung tính (manualHandling)', async () => {
      const { svc } = makeMediaService([{ ...waiting, autoCancelBlockedAt: new Date('2026-10-15T02:30:00Z') }], []);
      const view = await svc.detailView('u1', 'TUBU1');
      expect(view).toMatchObject({ paymentDeadline: null, canCancel: false, manualHandling: true });
      expect(view).not.toHaveProperty('autoCancelBlockedAt');
      expect((await svc.list('u1', {}, 1, 20)).data[0]).toMatchObject({ canCancel: false, manualHandling: true });
    });

    it('đơn chờ chuyển khoản bình thường vẫn có hạn và nút huỷ, manualHandling=false', async () => {
      const { svc } = makeMediaService([{ ...waiting, autoCancelBlockedAt: null }], []);
      const view = await svc.detailView('u1', 'TUBU1');
      expect(view).toMatchObject({ paymentDeadline: '2026-10-15T01:20:56.000Z', canCancel: true, manualHandling: false });
    });

    it('đã nhận tiền sau đó (CONFIRMED) → không còn câu trung tính, vẫn không tự huỷ được (hàng đã ở hãng)', async () => {
      const { svc } = makeMediaService([{ ...waiting, status: 'CONFIRMED', paymentStatus: 'PAID', autoCancelBlockedAt: new Date() }], []);
      expect(await svc.detailView('u1', 'TUBU1')).toMatchObject({ canCancel: false, manualHandling: false, paymentDeadline: null });
    });

    it('POST huỷ bị từ chối với lời rõ ràng, KHÔNG hỏi Pancake (không đồng bộ lại → không quay về "Cần xử lý Pancake"), không lật trạng thái', async () => {
      const orderStatus = { precheckPancakeCancel: jest.fn(), afterPancakeCancel: jest.fn() };
      const { svc, $transaction, row } = makeService({ ...waiting, pancakeOrderId: 'pk-1', autoCancelBlockedAt: new Date() }, { orderStatus });
      const err = await svc.cancel('u1', 'TUBU1').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as Error).message).toBe(
        'Đơn đã bàn giao cho đơn vị vận chuyển và Tubu đang xử lý, bạn không tự huỷ được nữa. Bạn liên hệ hotline hoặc Zalo OA của Tubu nếu cần hỗ trợ nhé.',
      );
      expect(orderStatus.precheckPancakeCancel).not.toHaveBeenCalled();
      expect($transaction).not.toHaveBeenCalled();
      expect(row.status).toBe('PENDING_PAYMENT');
    });
  });

  describe('tubu-w21-02: danh sách đơn kèm số sản phẩm chờ đánh giá (pendingReviewCount)', () => {
    const delivered = { ...baseOrder, status: 'DELIVERED', type: 'RETAIL', placedForCustomer: false };
    const pv = (id: string, productId: string) => ({
      id, stock: 5, isActive: true, retailPrice: 60000, salePrice: null,
      product: { id: productId, thumbnail: null, images: [], isActive: true, approvalStatus: 'APPROVED' },
    });
    const sl = (id: string, variationId: string) => ({ ...line(id, variationId), productSlug: `sp-${variationId}`, isGift: false });
    function listWith(orders: Record<string, unknown>[], reviews: { orderId: string; productId: string; userId: string }[] = []) {
      const reviewFindMany = jest.fn().mockResolvedValue(reviews);
      const returnFindMany = jest.fn().mockResolvedValue([]);
      const prisma = {
        order: { findMany: jest.fn().mockResolvedValue(orders), count: jest.fn().mockResolvedValue(orders.length) },
        variation: { findMany: jest.fn().mockResolvedValue([pv('v1', 'p1'), pv('v2', 'p2')]) },
        product: { findMany: jest.fn().mockResolvedValue([]) },
        flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
        orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
        review: { findMany: reviewFindMany },
        returnRequestItem: { findMany: returnFindMany },
        pointsTransaction: { aggregate: jest.fn().mockResolvedValue({ _sum: { delta: null } }) },
        $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
      } as unknown as PrismaService;
      return { svc: new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal), reviewFindMany, returnFindMany };
    }

    it('đơn đã nhận có số; đơn chưa giao không có trường; cả trang một lượt tra đánh giá', async () => {
      const { svc, reviewFindMany, returnFindMany } = listWith(
        [
          { ...delivered, id: 'o1', items: [sl('i1', 'v1'), sl('i2', 'v2')] },
          { ...delivered, id: 'o2', code: 'TUBU2', items: [sl('i3', 'v1')] },
          { ...baseOrder, id: 'o3', code: 'TUBU3', status: 'SHIPPING', type: 'RETAIL', placedForCustomer: false, items: [sl('i4', 'v2')] },
        ],
        [{ orderId: 'o1', productId: 'p1', userId: 'u1' }],
      );
      const page = await svc.list('u1', {}, 1, 20);
      const byId = new Map((page.data as { id: string; pendingReviewCount?: number }[]).map((o) => [o.id, o]));
      expect(byId.get('o1')?.pendingReviewCount).toBe(1);
      expect(byId.get('o2')?.pendingReviewCount).toBe(1);
      expect(byId.get('o3')).not.toHaveProperty('pendingReviewCount');
      expect(reviewFindMany).toHaveBeenCalledTimes(1);
      expect(returnFindMany).toHaveBeenCalledTimes(1);
    });

    it('NIT 5 w40-02: danh sách trả ghi chú khách thấy, không lộ dấu đơn định kỳ (như chi tiết đơn)', async () => {
      const sub = { ...delivered, source: 'subscription' };
      const { svc } = listWith([
        { ...sub, id: 'o1', note: 'Đơn đặt định kỳ (Subscribe & Save) · Gọi trước 15 phút', items: [sl('i1', 'v1')] },
        { ...sub, id: 'o2', code: 'TUBU2', note: 'Đơn đặt định kỳ (Subscribe & Save)', items: [sl('i2', 'v1')] },
        { ...delivered, id: 'o3', code: 'TUBU3', source: 'checkout', note: 'Đơn đặt định kỳ (Subscribe & Save) · x', items: [sl('i3', 'v1')] },
      ]);
      const page = await svc.list('u1', {}, 1, 20);
      expect((page.data as { id: string; note: string | null }[]).map((o) => [o.id, o.note])).toEqual([
        ['o1', 'Gọi trước 15 phút'],
        ['o2', 'Đơn đặt định kỳ (Subscribe & Save)'],
        ['o3', 'Đơn đặt định kỳ (Subscribe & Save) · x'],
      ]);
    });

    it('chi tiết đơn không tính số này (đã có trạng thái từng dòng): một lượt tra dòng trả của riêng đơn này', async () => {
      const { svc, returnFindMany } = listWith([]);
      const detail = jest.spyOn(svc, 'detail').mockResolvedValue({ ...delivered, items: [sl('i1', 'v1')] } as never);
      const view = await svc.detailView('u1', 'TUBU1');
      expect(view).not.toHaveProperty('pendingReviewCount');
      expect(returnFindMany).toHaveBeenCalledTimes(1);
      expect(returnFindMany).toHaveBeenCalledWith({
        where: { quantity: { gt: 0 }, returnRequest: { orderId: 'o1', status: 'APPROVED' } },
        select: { orderItemId: true, quantity: true, returnRequestId: true },
      });
      detail.mockRestore();
    });
  });

  // Mỗi lần mua một đánh giá: màn chi tiết đơn cần biết từng dòng đã có đánh giá của đơn này chưa để nói "Viết đánh giá"
  // hay "Sửa đánh giá", cùng luật với can-review (chỉ đơn đã nhận mua lẻ cho chính mình).
  describe('trạng thái đánh giá từng dòng ở chi tiết đơn', () => {
    const delivered = { ...baseOrder, status: 'DELIVERED', type: 'RETAIL', placedForCustomer: false };
    function reviewService(
      order: Record<string, unknown>,
      reviews: { id: string; productId: string }[] = [],
      returned: { orderItemId: string; quantity: number; returnRequestId?: string }[] = [],
      doneRefunds: string[] = [],
    ) {
      const variationFindMany = jest.fn(async (args: { select: Record<string, unknown> }) =>
        args.select.productId
          ? [{ id: 'v1', productId: 'p1' }, { id: 'v1b', productId: 'p1' }, { id: 'v2', productId: 'p2' }]
          : [v('v1'), v('v1b'), v('v2')],
      );
      const reviewFindMany = jest.fn().mockResolvedValue(reviews);
      const returnFindMany = jest.fn().mockResolvedValue(returned.map((l) => ({ returnRequestId: 'rr1', ...l })));
      const refundFindMany = jest.fn().mockResolvedValue(doneRefunds.map((refKey) => ({ refKey })));
      const prisma = {
        order: { findUnique: jest.fn().mockResolvedValue(order), findMany: jest.fn().mockResolvedValue([order]), count: jest.fn().mockResolvedValue(1) },
        variation: { findMany: variationFindMany },
        flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
        orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
        review: { findMany: reviewFindMany },
        returnRequestItem: { findMany: returnFindMany },
        orderCustomerRefund: { findMany: refundFindMany },
        pointsTransaction: { aggregate: jest.fn().mockResolvedValue({ _sum: { delta: null } }) },
        $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
      } as unknown as PrismaService;
      return { svc: new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal), reviewFindMany, returnFindMany, refundFindMany };
    }

    it('đơn đã nhận: dòng có đánh giá của đơn này → reviewId, không viết mới; dòng chưa có → viết được; hai biến thể cùng sản phẩm chung một đánh giá', async () => {
      const { svc, reviewFindMany } = reviewService(
        { ...delivered, items: [line('i1', 'v1'), line('i2', 'v2'), line('i3', 'v1b')] },
        [{ id: 'r-p1', productId: 'p1' }],
      );
      const view = await svc.detailView('u1', 'TUBU1');
      expect(view.items.map((it) => [it.id, it.reviewId, it.reviewable])).toEqual([
        ['i1', 'r-p1', false],
        ['i2', null, true],
        ['i3', 'r-p1', false],
      ]);
      expect(reviewFindMany).toHaveBeenCalledWith({
        where: { userId: 'u1', orderId: 'o1', productId: { in: ['p1', 'p2'] } },
        select: { id: true, productId: true },
      });
    });

    it('dòng quà tặng dùng thử 0đ (isGift) → không viết đánh giá (không nhận Điểm Xanh cho quà); dòng mua cùng sản phẩm vẫn viết được', async () => {
      const { svc } = reviewService({ ...delivered, items: [line('i1', 'v2'), { ...line('g1', 'v1'), unitPrice: 0, total: 0, isGift: true }] });
      const view = await svc.detailView('u1', 'TUBU1');
      expect(view.items.map((it) => [it.id, it.reviewable])).toEqual([
        ['i1', true],
        ['g1', false],
      ]);
    });

    it('biến thể đã bị xoá (không biết sản phẩm) → không viết được, không có đánh giá', async () => {
      const { svc } = reviewService({ ...delivered, items: [line('i1', 'gone')] });
      expect((await svc.detailView('u1', 'TUBU1')).items[0]).toMatchObject({ reviewId: null, reviewable: false });
    });

    it.each([
      ['chưa giao xong', { status: 'SHIPPING' }],
      ['đơn CTV lên hộ khách', { placedForCustomer: true }],
      ['đơn đại lý', { type: 'DEALER' }],
    ])('%s → mọi dòng không viết được, không tra đánh giá', async (_n, over) => {
      const { svc, reviewFindMany, returnFindMany } = reviewService({ ...delivered, ...over, items: [line('i1', 'v1')] }, [{ id: 'r-p1', productId: 'p1' }]);
      expect((await svc.detailView('u1', 'TUBU1')).items[0]).toMatchObject({ reviewId: null, reviewable: false });
      expect(reviewFindMany).not.toHaveBeenCalled();
      expect(returnFindMany).not.toHaveBeenCalled();
    });

    // tubu-w25-02 (PO A5): cùng luật với "Đánh giá (n SP)" ở thẻ đơn (pendingReviewCounts) — sản phẩm đã có dòng trả được duyệt
    // trên đơn không còn lối "Viết đánh giá" ở chi tiết đơn; dòng đã trả mang số đã trả và cờ tiền đã về để app ghi đúng trạng thái.
    describe('tubu-w25-02: dòng đã trả', () => {
      it('dòng trả được duyệt (cộng mọi lần) → không viết mới, kèm returnedQty; biến thể khác cùng sản phẩm chưa trả vẫn viết được (PO A2.1); sản phẩm khác vẫn viết được', async () => {
        const { svc } = reviewService(
          { ...delivered, items: [line('i1', 'v1'), line('i2', 'v2'), line('i3', 'v1b')] },
          [],
          [{ orderItemId: 'i1', quantity: 1, returnRequestId: 'rr1' }, { orderItemId: 'i1', quantity: 1, returnRequestId: 'rr2' }],
          ['rr1', 'rr2'],
        );
        const view = await svc.detailView('u1', 'TUBU1');
        expect(view.items.map((it) => [it.id, it.reviewId, it.reviewable, it.returnedQty, it.refundDone])).toEqual([
          ['i1', null, false, 2, true],
          ['i2', null, true, undefined, undefined],
          ['i3', null, true, undefined, undefined],
        ]);
        expect(view.items[1]).not.toHaveProperty('returnedQty');
        expect(view.items[1]).not.toHaveProperty('refundDone');
        expect(view.items[2]).not.toHaveProperty('returnedQty');
      });

      it('PO A2.1: hai biến thể cùng sản phẩm đều đã trả → cả hai không viết mới, mỗi dòng mang số đã trả của chính nó', async () => {
        const { svc } = reviewService(
          { ...delivered, items: [line('i1', 'v1'), line('i3', 'v1b')] },
          [],
          [{ orderItemId: 'i1', quantity: 1, returnRequestId: 'rr1' }, { orderItemId: 'i3', quantity: 1, returnRequestId: 'rr1' }],
          ['rr1'],
        );
        const view = await svc.detailView('u1', 'TUBU1');
        expect(view.items.map((it) => [it.id, it.reviewable, it.returnedQty])).toEqual([
          ['i1', false, 1],
          ['i3', false, 1],
        ]);
      });

      it('khoản hoàn: chỉ tra khoản RETURN đã xong của đúng các yêu cầu trả của đơn; một lần trả chưa xong (chuyển khoản chờ, 0đ) → refundDone false', async () => {
        const { svc, refundFindMany } = reviewService(
          { ...delivered, items: [line('i1', 'v1'), line('i2', 'v2')] },
          [],
          [{ orderItemId: 'i1', quantity: 1, returnRequestId: 'rr1' }, { orderItemId: 'i1', quantity: 1, returnRequestId: 'rr2' }, { orderItemId: 'i2', quantity: 1, returnRequestId: 'rr2' }],
          ['rr1'],
        );
        const view = await svc.detailView('u1', 'TUBU1');
        expect(view.items.map((it) => [it.id, it.returnedQty, it.refundDone])).toEqual([
          ['i1', 2, false],
          ['i2', 1, false],
        ]);
        expect(refundFindMany).toHaveBeenCalledWith({
          where: { orderId: 'o1', kind: 'RETURN', refKey: { in: ['rr1', 'rr2'] }, status: 'COMPLETED' },
          select: { refKey: true },
        });
      });

      it('đơn không có dòng trả → không tra khoản hoàn', async () => {
        const { svc, refundFindMany } = reviewService({ ...delivered, items: [line('i1', 'v1')] });
        expect((await svc.detailView('u1', 'TUBU1')).items[0]).toMatchObject({ reviewable: true });
        expect(refundFindMany).not.toHaveBeenCalled();
      });

      it('đã đánh giá trước lần trả → vẫn sửa được (reviewId giữ nguyên), kèm returnedQty', async () => {
        const { svc } = reviewService({ ...delivered, items: [line('i1', 'v1')] }, [{ id: 'r-p1', productId: 'p1' }], [{ orderItemId: 'i1', quantity: 1 }], ['rr1']);
        expect((await svc.detailView('u1', 'TUBU1')).items[0]).toMatchObject({ reviewId: 'r-p1', reviewable: false, returnedQty: 1, refundDone: true });
      });

      it('dòng quà tặng bị trả → không có returnedQty (quà 0đ không có tiền hoàn), vẫn không viết được', async () => {
        const { svc } = reviewService({ ...delivered, items: [line('i1', 'v2'), { ...line('g1', 'v1'), unitPrice: 0, total: 0, isGift: true }] }, [], [{ orderItemId: 'g1', quantity: 1 }]);
        const view = await svc.detailView('u1', 'TUBU1');
        expect(view.items.map((it) => [it.id, it.reviewable, it.returnedQty])).toEqual([
          ['i1', true, undefined],
          ['g1', false, undefined],
        ]);
      });

      it('biến thể đã bị xoá mà dòng đã trả → không viết được, vẫn kèm returnedQty', async () => {
        const { svc } = reviewService({ ...delivered, items: [line('i1', 'gone')] }, [], [{ orderItemId: 'i1', quantity: 3 }], ['rr1']);
        expect((await svc.detailView('u1', 'TUBU1')).items[0]).toEqual(expect.objectContaining({ reviewId: null, reviewable: false, returnedQty: 3, refundDone: true }));
      });
    });
  });

  it('D4: đơn Tubu không tách → nơi giao Tubu Tree, không truy vấn đơn cùng lần đặt', async () => {
    const withItems = makeMediaService([{ ...baseOrder, items: [] }], []);
    const view = await withItems.svc.detailView('u1', 'TUBU1');
    expect(view.fulfilment).toEqual({ kind: 'TUBU', name: 'Tubu Tree', phone: null });
    expect(view.siblings).toEqual([]);
  });
});

describe('OrdersService.list — hạn thanh toán trên thẻ đơn (D7-2)', () => {
  const created = new Date('2026-10-14T01:20:56.000Z');
  const waiting = {
    ...baseOrder, type: 'RETAIL', status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID',
    createdAt: created, autoCancelBlockedAt: null, items: [],
  };

  function listService(orders: Record<string, unknown>[], ttl: Record<string, unknown> = {}) {
    const get = jest.fn(async (key: string, fb?: unknown) => (key in ttl ? ttl[key] : fb));
    const prisma = {
      order: { findMany: jest.fn().mockResolvedValue(orders), count: jest.fn().mockResolvedValue(orders.length) },
      variation: { findMany: jest.fn().mockResolvedValue([]) },
      flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
      orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    const cfg = { get } as unknown as SystemConfigService;
    return { svc: new OrdersService(prisma, loyalty, cart, notifications, cfg, affiliate, reversal), get };
  }

  it('đơn chuyển khoản chờ tiền có paymentDeadline = lúc đặt + TTL (mặc định 24 giờ), đơn COD chờ xác nhận trong Zalo cũng vậy; đơn khác để null', async () => {
    const { svc } = listService([
      { ...waiting, id: 'o1', code: 'A' },
      { ...waiting, id: 'o5', code: 'E', paymentMethod: 'COD' },
      { ...waiting, id: 'o2', code: 'B', paymentMethod: 'COD', status: 'CONFIRMED' },
      { ...waiting, id: 'o3', code: 'C', status: 'CONFIRMED', paymentStatus: 'PAID' },
      { ...waiting, id: 'o4', code: 'D', autoCancelBlockedAt: new Date('2026-10-15T02:30:00Z') },
    ]);
    const res = await svc.list('u1', {}, 1, 20);
    expect(res.data.map((o) => o.paymentDeadline)).toEqual(['2026-10-15T01:20:56.000Z', '2026-10-15T01:20:56.000Z', null, null, null]);
  });

  it('đọc TTL MỘT lần cho cả trang dù nhiều đơn chờ tiền; đơn đại lý dùng TTL riêng', async () => {
    const { svc, get } = listService(
      [
        { ...waiting, id: 'o1', code: 'A' },
        { ...waiting, id: 'o2', code: 'B' },
        { ...waiting, id: 'o3', code: 'C', type: 'DEALER' },
      ],
      { 'orders.pending_payment_ttl_hours': 12, 'orders.dealer_pending_payment_ttl_hours': 48 },
    );
    const res = await svc.list('u1', {}, 1, 20);
    expect(res.data.map((o) => o.paymentDeadline)).toEqual(['2026-10-14T13:20:56.000Z', '2026-10-14T13:20:56.000Z', '2026-10-16T01:20:56.000Z']);
    expect(get.mock.calls.filter(([k]) => k === 'orders.pending_payment_ttl_hours')).toHaveLength(1);
  });

  it('trang không có đơn chờ tiền thì không đọc cấu hình TTL', async () => {
    const { svc, get } = listService([{ ...baseOrder, items: [] }]);
    await svc.list('u1', {}, 1, 20);
    expect(get).not.toHaveBeenCalled();
  });
});

describe('OrdersService.repurchase v2 — mỗi dòng xử lý độc lập (A2-05)', () => {
  const CART = { items: [{ id: 'ci1', fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' } }], couponCode: null, subtotal: 150000, discount: 0, freeship: false, freeshipThreshold: 200000, itemCount: 3 };
  const variation = (id: string, stock: number, over: { isActive?: boolean; productActive?: boolean; approval?: string; retailPrice?: number; salePrice?: number | null } = {}) => ({
    id, stock, retailPrice: over.retailPrice, salePrice: over.salePrice, isActive: over.isActive ?? true,
    product: { isActive: over.productActive ?? true, approvalStatus: over.approval ?? 'APPROVED' },
  });

  function makeRepurchaseService(opts: {
    items: ReturnType<typeof line>[];
    variations: ReturnType<typeof variation>[];
    inCart?: { variationId: string; quantity: number }[];
    addItem?: jest.Mock;
    addItems?: jest.Mock;
  }) {
    const addItem = opts.addItem ?? jest.fn().mockResolvedValue(CART);
    const addItems = opts.addItems ?? jest.fn().mockImplementation(async (_u: string, ls: unknown[]) => ls.map(() => ({ ok: true })));
    const getCart = jest.fn().mockResolvedValue(CART);
    const prisma = {
      order: { findUnique: jest.fn().mockResolvedValue({ ...baseOrder, status: 'DELIVERED', items: opts.items }) },
      variation: { findMany: jest.fn().mockResolvedValue(opts.variations) },
      flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) },
      orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      cart: { findUnique: jest.fn().mockResolvedValue(opts.inCart ? { items: opts.inCart } : null) },
    } as unknown as PrismaService;
    const cartSvc = { addItem, addItems, getCart } as unknown as CartService;
    return { svc: new OrdersService(prisma, loyalty, cartSvc, notifications, config, affiliate, reversal), addItem, addItems, getCart };
  }

  it('D9-05: đơn 8 dòng → thêm cả loạt một lần và dựng giỏ đúng một lần, không gọi addItem từng dòng', async () => {
    const ids = Array.from({ length: 8 }, (_, i) => i + 1);
    const { svc, addItem, addItems, getCart } = makeRepurchaseService({
      items: ids.map((i) => line(`i${i}`, `v${i}`, i)),
      variations: ids.map((i) => variation(`v${i}`, 50)),
    });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(addItem).not.toHaveBeenCalled();
    expect(addItems).toHaveBeenCalledTimes(1);
    expect(addItems.mock.calls[0][1]).toHaveLength(8);
    expect(getCart).toHaveBeenCalledTimes(1);
    expect(res.results).toHaveLength(8);
  });

  it('không body (client cũ): thêm mọi dòng, addSource=repurchase; response VẪN là giỏ ở top-level + cart + results', async () => {
    const { svc, addItems } = makeRepurchaseService({
      items: [line('i1', 'v1', 2), line('i2', 'v2', 1)],
      variations: [variation('v1', 10), variation('v2', 10)],
    });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(addItems).toHaveBeenCalledWith('u1', [
      { variationId: 'v1', quantity: 2, addSource: 'repurchase' },
      { variationId: 'v2', quantity: 1, addSource: 'repurchase' },
    ], { topUp: expect.any(Function) });
    expect(res).toMatchObject({ items: CART.items, subtotal: 150000, itemCount: 3 });
    expect(res.cart).toEqual(CART);
    expect(res.results).toEqual([
      { orderItemId: 'i1', status: 'added', addedQuantity: 2 },
      { orderItemId: 'i2', status: 'added', addedQuantity: 1 },
    ]);
  });

  it('R2-MERCHANT-14: giỏ trả về sau khi mua lại không kèm ID chủ gian hàng ở nơi giao từng dòng', async () => {
    const fulfiller = { kind: 'MERCHANT', storefrontId: 'sf1', name: 'Shop Xanh', ownerUserId: 'owner-9' };
    const withOwner = { ...CART, items: [{ id: 'ci1', fulfiller }] };
    const { svc } = makeRepurchaseService({ items: [line('i1', 'v1', 1)], variations: [variation('v1', 10)], addItem: jest.fn().mockResolvedValue(withOwner) });
    (svc as unknown as { cart: { getCart: jest.Mock } }).cart.getCart.mockResolvedValue(withOwner);
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(JSON.stringify(res)).not.toContain('owner-9');
    expect(res.items[0]).toMatchObject({ id: 'ci1', fulfiller: { kind: 'MERCHANT', storefrontId: 'sf1', name: 'Shop Xanh' } });
    expect(res.cart.items[0]).toEqual(res.items[0]);
  });

  it('items: chỉ các dòng được chọn, số lượng theo client', async () => {
    const { svc, addItems } = makeRepurchaseService({
      items: [line('i1', 'v1', 2), line('i2', 'v2', 1)],
      variations: [variation('v2', 10)],
    });
    const res = await svc.repurchase('u1', 'TUBU1', { items: [{ orderItemId: 'i2', quantity: 4 }] });
    expect(addItems).toHaveBeenCalledTimes(1);
    expect(addItems).toHaveBeenCalledWith('u1', [{ variationId: 'v2', quantity: 4, addSource: 'repurchase' }], { topUp: expect.any(Function) });
    expect(res.results).toEqual([{ orderItemId: 'i2', status: 'added', addedQuantity: 4 }]);
  });

  it('dòng quà tặng dùng thử 0đ không mua lại: không body bỏ dòng quà; app gửi id dòng quà thì bỏ qua, không 400', async () => {
    const gift = { ...line('g1', 'vg', 1), unitPrice: 0, total: 0, isGift: true };
    const { svc, addItems } = makeRepurchaseService({ items: [line('i1', 'v1', 2), gift], variations: [variation('v1', 10), variation('vg', 10)] });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(addItems.mock.calls[0][1]).toEqual([{ variationId: 'v1', quantity: 2, addSource: 'repurchase' }]);
    expect(res.results).toEqual([{ orderItemId: 'i1', status: 'added', addedQuantity: 2 }]);
    const picked = await svc.repurchase('u1', 'TUBU1', { items: [{ orderItemId: 'i1', quantity: 1 }, { orderItemId: 'g1', quantity: 1 }] });
    expect(addItems.mock.calls[1][1]).toEqual([{ variationId: 'v1', quantity: 1, addSource: 'repurchase' }]);
    expect(picked.results).toEqual([{ orderItemId: 'i1', status: 'added', addedQuantity: 1 }]);
  });

  it('giá hiện tại khác giá đơn cũ → dòng đã thêm kèm priceChange {from,to}; cùng giá hoặc hết hàng thì không có', async () => {
    const { svc } = makeRepurchaseService({
      items: [line('i1', 'v1', 1), line('i2', 'v2', 1), line('i3', 'v3', 1), line('i4', 'v4', 1)],
      variations: [
        variation('v1', 10, { retailPrice: 60000 }),
        variation('v2', 10, { retailPrice: 70000, salePrice: 50000 }),
        variation('v3', 10, { retailPrice: 70000, salePrice: 45000 }),
        variation('v4', 0, { retailPrice: 99000 }),
      ],
    });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(res.results).toEqual([
      { orderItemId: 'i1', status: 'added', addedQuantity: 1, priceChange: { from: 50000, to: 60000 } },
      { orderItemId: 'i2', status: 'added', addedQuantity: 1 },
      { orderItemId: 'i3', status: 'added', addedQuantity: 1, priceChange: { from: 50000, to: 45000 } },
      { orderItemId: 'i4', status: 'skipped', reason: 'OUT_OF_STOCK', addedQuantity: 0 },
    ]);
  });

  it('Giờ vàng: so giá với giá giỏ tính (unitPrice trong giỏ), không với giá niêm yết', async () => {
    const { svc, getCart } = makeRepurchaseService({
      items: [line('i1', 'v1', 1), line('i2', 'v2', 1)],
      variations: [variation('v1', 10, { retailPrice: 150000 }), variation('v2', 10, { retailPrice: 150000 })],
    });
    getCart.mockResolvedValue({ ...CART, items: [{ ...CART.items[0], variationId: 'v1', unitPrice: 50000 }, { ...CART.items[0], variationId: 'v2', unitPrice: 40000 }] });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(res.results).toEqual([
      { orderItemId: 'i1', status: 'added', addedQuantity: 1 },
      { orderItemId: 'i2', status: 'added', addedQuantity: 1, priceChange: { from: 50000, to: 40000 } },
    ]);
  });

  it('đơn của người khác → 404, không đọc tồn, không ghi giỏ', async () => {
    const { svc, addItems } = makeRepurchaseService({ items: [line('i1', 'v1', 1)], variations: [variation('v1', 10)] });
    await expect(svc.repurchase('u-khac', 'TUBU1')).rejects.toBeInstanceOf(NotFoundException);
    expect(addItems).not.toHaveBeenCalled();
  });

  it('orderItemId không thuộc đơn → 400 TRƯỚC mọi lần ghi', async () => {
    const { svc, addItems } = makeRepurchaseService({ items: [line('i1', 'v1', 1)], variations: [variation('v1', 10)] });
    await expect(svc.repurchase('u1', 'TUBU1', { items: [{ orderItemId: 'khac', quantity: 1 }] })).rejects.toBeInstanceOf(BadRequestException);
    expect(addItems).not.toHaveBeenCalled();
  });

  it.each([
    ['variation tắt', variation('v1', 10, { isActive: false }), 'INACTIVE'],
    ['sản phẩm tắt', variation('v1', 10, { productActive: false }), 'INACTIVE'],
    ['sản phẩm chưa duyệt (trước đây thiếu kiểm này)', variation('v1', 10, { approval: 'REJECTED' }), 'NOT_APPROVED'],
    ['hết hàng', variation('v1', 0), 'OUT_OF_STOCK'],
  ])('%s → skipped, không ghi giỏ', async (_l, v, reason) => {
    const { svc, addItems } = makeRepurchaseService({ items: [line('i1', 'v1', 1)], variations: [v] });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(addItems).not.toHaveBeenCalled();
    expect(res.results).toEqual([{ orderItemId: 'i1', status: 'skipped', reason, addedQuantity: 0 }]);
  });

  it('variation đã bị xoá → skipped INACTIVE', async () => {
    const { svc } = makeRepurchaseService({ items: [line('i1', 'gone', 1)], variations: [] });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(res.results[0]).toMatchObject({ status: 'skipped', reason: 'INACTIVE' });
  });

  it('giỏ đã giữ hết tồn → EXCEEDS_STOCK; dòng sau vẫn được thêm', async () => {
    const { svc, addItems } = makeRepurchaseService({
      items: [line('i1', 'v1', 1), line('i2', 'v2', 1)],
      variations: [variation('v1', 3), variation('v2', 5)],
      inCart: [{ variationId: 'v1', quantity: 3 }],
    });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(res.results).toEqual([
      { orderItemId: 'i1', status: 'skipped', reason: 'EXCEEDS_STOCK', addedQuantity: 0 },
      { orderItemId: 'i2', status: 'added', addedQuantity: 1 },
    ]);
    expect(addItems).toHaveBeenCalledWith('u1', [{ variationId: 'v2', quantity: 1, addSource: 'repurchase' }], { topUp: expect.any(Function) });
  });

  it('muốn 5, còn chỗ 2 → partial, kẹp đúng 2', async () => {
    const { svc, addItems } = makeRepurchaseService({
      items: [line('i1', 'v1', 5)],
      variations: [variation('v1', 3)],
      inCart: [{ variationId: 'v1', quantity: 1 }],
    });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(addItems).toHaveBeenCalledWith('u1', [{ variationId: 'v1', quantity: 2, addSource: 'repurchase' }], { topUp: expect.any(Function) });
    expect(res.results).toEqual([{ orderItemId: 'i1', status: 'partial', reason: 'EXCEEDS_STOCK', addedQuantity: 2 }]);
  });

  it('tồn trên 20 mà thiếu: kẹp tổng trong giỏ về 20, không kẹp sát tồn (số trong giỏ và câu "chỉ thêm được n" sẽ in tồn thật)', async () => {
    const { svc, addItems } = makeRepurchaseService({
      items: [line('i1', 'v1', 30)],
      variations: [variation('v1', 25)],
      inCart: [{ variationId: 'v1', quantity: 4 }],
    });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(addItems).toHaveBeenCalledWith('u1', [{ variationId: 'v1', quantity: 16, addSource: 'repurchase' }], { topUp: expect.any(Function) });
    expect(res.results).toEqual([{ orderItemId: 'i1', status: 'partial', reason: 'EXCEEDS_STOCK', addedQuantity: 16 }]);
  });

  it('tồn trên 20, đủ hàng: thêm đủ số muốn dù tổng vượt 20', async () => {
    const { svc, addItems } = makeRepurchaseService({ items: [line('i1', 'v1', 24)], variations: [variation('v1', 25)] });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(addItems).toHaveBeenCalledWith('u1', [{ variationId: 'v1', quantity: 24, addSource: 'repurchase' }], { topUp: expect.any(Function) });
    expect(res.results).toEqual([{ orderItemId: 'i1', status: 'added', addedQuantity: 24 }]);
  });

  it('tồn trên 20, thiếu, giỏ đã có từ 20 trở lên: bỏ dòng (EXCEEDS_STOCK) thay vì thêm tới sát tồn', async () => {
    const { svc, addItems } = makeRepurchaseService({
      items: [line('i1', 'v1', 10)],
      variations: [variation('v1', 25)],
      inCart: [{ variationId: 'v1', quantity: 22 }],
    });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(addItems).not.toHaveBeenCalled();
    expect(res.results).toEqual([{ orderItemId: 'i1', status: 'skipped', reason: 'EXCEEDS_STOCK', addedQuantity: 0 }]);
  });

  it('2 dòng cùng variation: dòng sau tính cả phần dòng trước vừa thêm', async () => {
    const { svc } = makeRepurchaseService({
      items: [line('i1', 'v1', 2), line('i2', 'v1', 2)],
      variations: [variation('v1', 3)],
    });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(res.results).toEqual([
      { orderItemId: 'i1', status: 'added', addedQuantity: 2 },
      { orderItemId: 'i2', status: 'partial', reason: 'EXCEEDS_STOCK', addedQuantity: 1 },
    ]);
  });

  it('addItems báo lỗi nghiệp vụ cho 1 dòng (race tồn kho / SP vừa bị ẩn) → dòng đó skipped, dòng khác vẫn được thêm', async () => {
    const addItems = jest.fn().mockResolvedValue([{ ok: false, error: 'STOCK' }, { ok: false, error: 'UNAVAILABLE' }, { ok: true }]);
    const { svc } = makeRepurchaseService({
      items: [line('i1', 'v1', 1), line('i2', 'v2', 1), line('i3', 'v3', 1)],
      variations: [variation('v1', 5), variation('v2', 5), variation('v3', 5)],
      addItems,
    });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(res.results.map((r) => [r.orderItemId, r.status, r.reason])).toEqual([
      ['i1', 'skipped', 'EXCEEDS_STOCK'],
      ['i2', 'skipped', 'INACTIVE'],
      ['i3', 'added', undefined],
    ]);
  });

  // Thêm bù là lần ghi thứ hai nếu đi addItems riêng: lỗi hạ tầng ở lần hai để giỏ nửa vời và add_to_cart ghi đôi. Nên bù chạy trong CÙNG lần
  // addItems, qua callback nhận kết quả vòng đầu.
  it('dòng đứng trước bị từ chối → phần chỗ nó giữ chỗ được trả cho dòng sau cùng variation, bù trong CÙNG một lần addItems (không có lần hai)', async () => {
    let planned: unknown;
    const addItems = jest.fn(async (_u: string, _ls: unknown[], opts?: { topUp?: (o: unknown[]) => unknown }) => {
      const first = [{ ok: false, error: 'STOCK' }, { ok: true }];
      planned = opts?.topUp?.(first);
      return [first[0], { ok: true, toppedUp: 1 }];
    });
    const { svc } = makeRepurchaseService({
      items: [line('i1', 'v1', 2), line('i2', 'v1', 2)],
      variations: [variation('v1', 3)],
      addItems,
    });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(addItems).toHaveBeenCalledTimes(1);
    expect(addItems.mock.calls[0]![1]).toEqual([
      { variationId: 'v1', quantity: 2, addSource: 'repurchase' },
      { variationId: 'v1', quantity: 1, addSource: 'repurchase' },
    ]);
    expect(planned).toEqual([{ index: 1, quantity: 1 }]);
    expect(res.results).toEqual([
      { orderItemId: 'i1', status: 'skipped', reason: 'EXCEEDS_STOCK', addedQuantity: 0 },
      { orderItemId: 'i2', status: 'added', addedQuantity: 2 },
    ]);
  });

  it('lượt bù không được nhận (outcome không có toppedUp) thì dòng sau giữ kết quả partial; không dòng nào bị từ chối thì callback không yêu cầu bù', async () => {
    let planned: unknown;
    const addItems = jest.fn(async (_u: string, _ls: unknown[], opts?: { topUp?: (o: unknown[]) => unknown }) => {
      const first = [{ ok: false, error: 'STOCK' }, { ok: true }];
      planned = opts?.topUp?.(first);
      return first;
    });
    const { svc } = makeRepurchaseService({ items: [line('i1', 'v1', 2), line('i2', 'v1', 2)], variations: [variation('v1', 3)], addItems });
    const res = await svc.repurchase('u1', 'TUBU1');
    expect(planned).toEqual([{ index: 1, quantity: 1 }]);
    expect(res.results[1]).toEqual({ orderItemId: 'i2', status: 'partial', reason: 'EXCEEDS_STOCK', addedQuantity: 1 });

    let none: unknown = 'chưa gọi';
    const plain = makeRepurchaseService({
      items: [line('i1', 'v1', 2), line('i2', 'v2', 2)],
      variations: [variation('v1', 3), variation('v2', 3)],
      addItems: jest.fn(async (_u: string, ls: unknown[], opts?: { topUp?: (o: unknown[]) => unknown }) => {
        const first = ls.map(() => ({ ok: true }));
        none = opts?.topUp?.(first);
        return first;
      }),
    });
    await plain.svc.repurchase('u1', 'TUBU1');
    expect(plain.addItems).toHaveBeenCalledTimes(1);
    expect(none).toEqual([]);
  });

  it('lỗi hạ tầng (không phải lỗi nghiệp vụ) → ném ra, không nuốt', async () => {
    const addItems = jest.fn().mockRejectedValue(new Error('connection reset'));
    const { svc } = makeRepurchaseService({ items: [line('i1', 'v1', 1)], variations: [variation('v1', 5)], addItems });
    await expect(svc.repurchase('u1', 'TUBU1')).rejects.toThrow('connection reset');
  });

  it('addSource=reorder_notification được chuyển tới add_to_cart', async () => {
    const { svc, addItems } = makeRepurchaseService({ items: [line('i1', 'v1', 1)], variations: [variation('v1', 5)] });
    await svc.repurchase('u1', 'TUBU1', { addSource: 'reorder_notification' });
    expect(addItems).toHaveBeenCalledWith('u1', [{ variationId: 'v1', quantity: 1, addSource: 'reorder_notification' }], { topUp: expect.any(Function) });
  });
});

describe('OrdersService.cancel — hook thu kèm rác (§12.2 bước 3, §17.3)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('khách tự huỷ thắng → onOrderCancelled(o1) trong cùng lần gọi, sau khi tx huỷ đã xong (spec 10.1), trước hoàn điểm thường', async () => {
    const seen: string[] = [];
    const wastePickupHooks = { onOrderCancelled: jest.fn(async () => { seen.push('onOrderCancelled'); }) };
    const { svc, $transaction } = makeService({ ...baseOrder, status: 'CONFIRMED' }, { wastePickupHooks });
    const run = $transaction.getMockImplementation()!;
    $transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      const r = await run(cb);
      seen.push('tx end');
      return r;
    });
    await svc.cancel('u1', 'TUBU1');
    expect(wastePickupHooks.onOrderCancelled).toHaveBeenCalledWith('o1');
    expect(seen.indexOf('tx end')).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf('tx end')).toBeLessThan(seen.indexOf('onOrderCancelled'));
    expect(wastePickupHooks.onOrderCancelled.mock.invocationCallOrder[0]!).toBeLessThan((loyalty.reverseOrderPoints as jest.Mock).mock.invocationCallOrder[0]!);
  });

  it('thua đua (đơn đã bị huỷ bởi request khác) → không gọi hook', async () => {
    const wastePickupHooks = { onOrderCancelled: jest.fn().mockResolvedValue(undefined) };
    const { svc } = makeService({ ...baseOrder, status: 'CONFIRMED' }, { wastePickupHooks, updateMany: jest.fn().mockResolvedValue({ count: 0 }) });
    await svc.cancel('u1', 'TUBU1');
    expect(wastePickupHooks.onOrderCancelled).not.toHaveBeenCalled();
  });

  it('hook lỗi → huỷ vẫn xong và khách vẫn nhận ORDER_CANCELLED', async () => {
    const wastePickupHooks = { onOrderCancelled: jest.fn().mockRejectedValue(new Error('hook')) };
    const { svc } = makeService({ ...baseOrder, status: 'CONFIRMED' }, { wastePickupHooks });
    await expect(svc.cancel('u1', 'TUBU1')).resolves.toBeDefined();
    expect(notifications.notify as jest.Mock).toHaveBeenCalledWith('u1', 'ORDER_CANCELLED', expect.anything(), undefined, 'order=TUBU1');
  });
});

describe('ORDER_LIST_SELECT', () => {
  it('đủ mọi cột của đơn trừ shippingHistory và invoiceRequest, kèm items: cột mới thêm vào schema phải vào danh sách (hoặc bị loại có chủ ý)', () => {
    // Các cột sự kiện MSS (số thứ tự, lựa chọn nhận tin Zalo của đơn và nguồn của lựa chọn) chỉ bộ ghi sự kiện và chi tiết đơn đọc.
    // Cột đơn khách vãng lai trên web (SĐT chưa xác minh, băm khoá theo dõi, băm IP) chỉ luồng checkout/guest và chi tiết đơn admin đọc.
    // Số tin MSS đã nhắc chuyển khoản và lúc nhắc gần nhất là số liệu vận hành của admin, danh sách đơn của khách không đọc.
    // Mã link CTV của đơn chỉ phần ghi số đơn/doanh số theo link (affiliate-link-stats) đọc: không trả cho khách mã link của CTV.
    // Nguồn chạm đầu (firstTouch*) là số liệu kênh bán của admin.
    const notListed = new Set(['shippingHistory', 'invoiceRequest', 'mssEventSeq', 'orderZaloConsent', 'orderZaloConsentAt', 'orderZaloConsentSource', 'notifyRecipientZalo', 'guestPhone', 'guestTokenHash', 'guestIpHash', 'placedIpHash', 'flashLimitKeys', 'paymentRemindersSent', 'paymentLastRemindedAt', 'affiliateLinkCode', 'contentSourceType', 'contentSourceId', 'firstTouchSource', 'firstTouchCampaign', 'firstTouchAt', 'deletedAt', 'deletedById', 'pancakeDeleteStatus', 'pancakeDeleteError']);
    const expected = Object.keys(Prisma.OrderScalarFieldEnum).filter((k) => !notListed.has(k));
    expect(Object.keys(ORDER_LIST_SELECT).sort()).toEqual([...expected, 'items'].sort());
  });
});
