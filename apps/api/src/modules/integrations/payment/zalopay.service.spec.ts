import { createHmac } from 'node:crypto';
import axios from 'axios';

// createPayment gọi ZaloPay thật qua axios — mock ở mức module để test không đụng mạng.
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));
const axiosPost = (axios as unknown as { post: jest.Mock }).post;
import { BadRequestException } from '@nestjs/common';
import { ZalopayService } from './zalopay.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import type { ConfigService } from '@nestjs/config';

const KEY2 = 'test-key2';

function makeConfig(configured = true): ConfigService {
  const map: Record<string, string> = configured
    ? {
        ZALOPAY_APP_ID: '2553',
        ZALOPAY_KEY1: 'k1',
        ZALOPAY_KEY2: KEY2,
        ZALOPAY_ENDPOINT: 'https://sb-openapi.zalopay.vn/v2',
      }
    : { ZALOPAY_APP_ID: '', ZALOPAY_KEY1: '', ZALOPAY_KEY2: '', ZALOPAY_ENDPOINT: '' };
  return { get: (k: string) => map[k] ?? '' } as unknown as ConfigService;
}

function sign(rawData: string): string {
  return createHmac('sha256', KEY2).update(rawData).digest('hex');
}

/**
 * handleCallback bọc updateMany trong `$transaction` (Task 5, docs analytics-foundation) — gắn
 * `$transaction` lên mock prisma sao cho `tx` trả về CHÍNH object này, để `tx.order.updateMany`
 * vẫn là đúng jest.fn() mà các test đã assert ở top-level (không tạo mock tx tách biệt).
 */
function withTx<T extends object>(prismaLike: T): T {
  const p = prismaLike as unknown as Record<string, unknown> & { orderCustomerRefund?: Record<string, unknown> };
  p.$transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(prismaLike));
  p.$queryRaw ??= jest.fn().mockResolvedValue([{ status: 'PENDING_PAYMENT' }]);
  p.orderStatusHistory ??= { create: jest.fn().mockResolvedValue({}) };
  if (p.orderCustomerRefund) p.orderCustomerRefund.findFirst ??= jest.fn().mockResolvedValue(null);
  return prismaLike;
}

describe('ZalopayService.handleCallback (verify MAC §10.1)', () => {
  const order = { id: 'o1', code: 'TUBU1', userId: 'u1', paymentStatus: 'UNPAID', status: 'PENDING_PAYMENT', total: 250000 };

  function setup(over: Record<string, unknown> = {}) {
    // update() dùng bởi createPayment (paymentTxnId); updateMany() dùng bởi handleCallback
    // (guard atomic paymentStatus:'UNPAID' — mặc định count:1 mô phỏng update thành công).
    const update = jest.fn().mockResolvedValue({});
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const findFirst = jest.fn().mockResolvedValue(order);
    const attemptFindUnique = jest.fn().mockResolvedValue(null);
    const statusHistoryCreate = jest.fn().mockResolvedValue({});
    const prisma = withTx({
      order: { findFirst, update, updateMany },
      paymentAttempt: { findUnique: attemptFindUnique, create: jest.fn().mockResolvedValue({}) },
      orderStatusHistory: { create: statusHistoryCreate },
    }) as unknown as PrismaService;
    const notify = jest.fn().mockResolvedValue(undefined);
    const notifications = { notify, notifySafe: notify, notifyWithRetry: (u: string, c: string, d: unknown) => notify(u, c, d) } as unknown as NotificationsService;
    // record() mock — Task 5 review finding: không test nào từng truyền analytics nên
    // if(this.analytics) luôn no-op; giờ wiring thật để có assert flip⇒event có xảy ra.
    const analytics = { record: jest.fn().mockResolvedValue(undefined) };
    const svc = new ZalopayService(prisma, notifications, makeConfig(true) as never, undefined, analytics as never);
    return { svc, update, updateMany, findFirst, notify, attemptFindUnique, prisma, analytics, statusHistoryCreate, ...over };
  }

  it('chưa cấu hình → return_code 2, không xử lý', async () => {
    const prisma = { order: { findFirst: jest.fn(), update: jest.fn() } } as unknown as PrismaService;
    const svc = new ZalopayService(prisma, { notify: jest.fn() } as unknown as NotificationsService, makeConfig(false) as never);
    const r = await svc.handleCallback('{}', 'whatever');
    expect(r.return_code).toBe(2);
  });

  it('MAC sai → return_code -1, KHÔNG cập nhật đơn', async () => {
    const { svc, updateMany } = setup();
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    const r = await svc.handleCallback(raw, 'mac-gia-mao');
    expect(r.return_code).toBe(-1);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('MAC đúng → set PAID + CONFIRMED + notify + ghi order_paid ATOMIC (đúng tx)', async () => {
    const { svc, updateMany, notify, analytics } = setup();
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    const r = await svc.handleCallback(raw, sign(raw));
    expect(r.return_code).toBe(1);
    expect(updateMany).toHaveBeenCalledTimes(1);
    const call = (updateMany as jest.Mock).mock.calls[0][0];
    expect(call.where).toEqual(expect.objectContaining({ id: 'o1', paymentStatus: 'UNPAID' }));
    expect(call.data.paymentStatus).toBe('PAID');
    expect(call.data.status).toBe('CONFIRMED');
    expect(call.data.paidAt).toBeInstanceOf(Date);
    expect(notify).toHaveBeenCalledWith('u1', 'ORDER_CONFIRMED', { order_code: 'TUBU1', payment_note: ' Tubu Tree đã nhận đủ thanh toán.' });
    // flip count>0 ⇒ order_paid PHẢI được ghi, đúng 1 lần, đúng field.
    expect(analytics.record).toHaveBeenCalledTimes(1);
    expect(analytics.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventName: 'order_paid',
        userId: 'u1',
        props: expect.objectContaining({ orderId: 'o1', method: 'ZALOPAY', amount: 250000 }),
      }),
    );
    // occurredAt (event) phải TRÙNG paidAt (DB) — cùng 1 new Date(), không lệch mili-giây.
    const eventArg = (analytics.record as jest.Mock).mock.calls[0][1];
    expect(eventArg.occurredAt).toEqual(call.data.paidAt);
  });

  it('P-T2-516: lật PENDING_PAYMENT → CONFIRMED thì ghi MỘT dòng orderStatusHistory trong cùng transaction (dòng thời gian khách có mốc Đã xác nhận)', async () => {
    const { svc, statusHistoryCreate } = setup();
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    await svc.handleCallback(raw, sign(raw));
    expect(statusHistoryCreate).toHaveBeenCalledTimes(1);
    expect(statusHistoryCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ orderId: 'o1', fromStatus: 'PENDING_PAYMENT', toStatus: 'CONFIRMED', actorType: 'SYSTEM', note: expect.stringContaining('ZaloPay') }),
    });
  });

  it('C-T-ZALOPAY-HIST-2: order đọc cũ là PENDING_PAYMENT nhưng khoá dòng thấy đã CONFIRMED (đường khác vừa xác nhận) → vẫn lật PAID, KHÔNG ghi dòng lịch sử PENDING_PAYMENT → CONFIRMED giả, KHÔNG ép status', async () => {
    const t = setup();
    (t.prisma as unknown as { $queryRaw: jest.Mock }).$queryRaw.mockResolvedValue([{ status: 'CONFIRMED' }]);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    await t.svc.handleCallback(raw, sign(raw));
    const call = (t.updateMany as jest.Mock).mock.calls[0][0];
    expect(call.data.paymentStatus).toBe('PAID');
    expect(call.data).not.toHaveProperty('status');
    expect(t.statusHistoryCreate).not.toHaveBeenCalled();
  });

  it('C-T-ZALOPAY-HIST-2: khoá dòng FOR NO KEY UPDATE đơn trước khi lật, status thật PENDING_PAYMENT → ghi lịch sử với fromStatus thật', async () => {
    const t = setup();
    (t.prisma as unknown as { $queryRaw: jest.Mock }).$queryRaw.mockResolvedValue([{ status: 'PENDING_PAYMENT' }]);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    await t.svc.handleCallback(raw, sign(raw));
    const q = (t.prisma as unknown as { $queryRaw: jest.Mock }).$queryRaw.mock.calls[0];
    expect(String(q[0].join('?'))).toMatch(/FOR NO KEY UPDATE/);
    expect(t.statusHistoryCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ fromStatus: 'PENDING_PAYMENT', toStatus: 'CONFIRMED' }) });
  });

  it('P-T2-516: callback trùng (guard thua, count 0) KHÔNG ghi thêm dòng lịch sử', async () => {
    const t = setup();
    (t.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
    (t.prisma as unknown as { order: Record<string, unknown> }).order.findUnique = jest.fn().mockResolvedValue(null);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    await t.svc.handleCallback(raw, sign(raw));
    expect(t.statusHistoryCreate).not.toHaveBeenCalled();
  });

  it('C-T-ZALOPAY-NOTIFY-RETRY: tin ORDER_CONFIRMED đi qua notifyWithRetry với dedupeKey ORDER_CONFIRMED:<orderId> (không ném, lỗi thì xếp job thử lại), không gọi notify trần', async () => {
    const t = setup();
    const notifyWithRetry = jest.fn().mockResolvedValue('QUEUED');
    const svc = new ZalopayService(t.prisma, { notify: t.notify, notifySafe: t.notify, notifyWithRetry } as unknown as NotificationsService, makeConfig(true) as never, undefined, t.analytics as never);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    const r = await svc.handleCallback(raw, sign(raw));
    expect(r.return_code).toBe(1);
    expect(notifyWithRetry).toHaveBeenCalledTimes(1);
    expect(notifyWithRetry).toHaveBeenCalledWith('u1', 'ORDER_CONFIRMED', expect.objectContaining({ order_code: 'TUBU1' }), { dedupeKey: 'ORDER_CONFIRMED:o1', orderId: 'o1' }, expect.stringContaining('TUBU1'));
    expect(t.notify).not.toHaveBeenCalled();
  });

  it('P-T2-604: lật PAID xong mà đóng lần thử (resolveAttempt) lỗi → callback vẫn gửi tin xác nhận và không ném lỗi (không đợi ZaloPay gọi lại để rồi bị bỏ qua)', async () => {
    const t = setup();
    const attempt = { id: 'a1', orderId: 'o1', appTransId: '250101_TUBU1', amount: 250000, order };
    (t.attemptFindUnique as jest.Mock).mockResolvedValue(attempt);
    const pa = (t.prisma as unknown as { paymentAttempt: Record<string, jest.Mock> }).paymentAttempt;
    pa.update = jest.fn().mockResolvedValue({});
    pa.updateMany = jest.fn().mockRejectedValueOnce(new Error('db blip')).mockResolvedValue({ count: 1 });
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    const r = await t.svc.handleCallback(raw, sign(raw));
    expect(r.return_code).toBe(1);
    expect(t.notify).toHaveBeenCalledWith('u1', 'ORDER_CONFIRMED', expect.anything());
  });

  it('MAC đúng nhưng đơn đã PAID → không xử lý lại (idempotent)', async () => {
    // Guard atomic where:{paymentStatus:'UNPAID'} không khớp đơn đã PAID → updateMany VẪN được
    // gọi (code không tự kiểm tra paymentStatus trước, để DB làm trọng tài) nhưng count:0 →
    // không notify. Mock phải mô phỏng đúng hành vi WHERE-không-khớp của Postgres thật.
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma = withTx({
      order: {
        findFirst: jest.fn().mockResolvedValue({ ...order, paymentStatus: 'PAID' }),
        findUnique: jest.fn().mockResolvedValue({ ...order, paymentStatus: 'PAID' }),
        update: jest.fn(),
        updateMany,
      },
      // Đơn tạo TRƯỚC bản vá PaymentAttempt: không có dòng attempt nào → fallback paymentTxnId.
      paymentAttempt: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) },
    }) as unknown as PrismaService;
    const notify = jest.fn();
    const analytics = { record: jest.fn().mockResolvedValue(undefined) };
    const svc = new ZalopayService(prisma, { notify, notifySafe: notify, notifyWithRetry: (u: string, c: string, d: unknown) => notify(u, c, d) } as unknown as NotificationsService, makeConfig(true) as never, undefined, analytics as never);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    const r = await svc.handleCallback(raw, sign(raw));
    expect(r.return_code).toBe(1);
    expect(updateMany).toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    // count:0 (guard where không khớp — đơn đã PAID) ⇒ KHÔNG được ghi order_paid.
    expect(analytics.record).not.toHaveBeenCalled();
  });

  it('order_paid được ghi bằng ĐÚNG object `tx` của $transaction, không phải this.prisma ở ngoài (chứng minh atomic thật)', async () => {
    // withTx() ở các test khác cố ý cho tx === prisma (để không phải viết lại mock riêng cho
    // từng test) — test này dựng RIÊNG 1 tx khác hẳn con trỏ `prisma`, để chứng minh code thật sự
    // gọi record(tx, ...) bên trong callback $transaction, không phải record(this.prisma, ...)
    // ngoài transaction (thứ mà nếu code xoá $transaction đi vẫn "trông giống" chạy được).
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const txMarker = { $queryRaw: jest.fn().mockResolvedValue([{ status: 'PENDING_PAYMENT' }]), order: { updateMany }, orderStatusHistory: { create: jest.fn().mockResolvedValue({}) } };
    const $transaction = jest.fn((cb: (tx: unknown) => unknown) => cb(txMarker));
    const prisma = {
      order: { findFirst: jest.fn().mockResolvedValue(order), update: jest.fn() },
      paymentAttempt: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) },
      $transaction,
    } as unknown as PrismaService;
    const notify = jest.fn().mockResolvedValue(undefined);
    const analytics = { record: jest.fn().mockResolvedValue(undefined) };
    const svc = new ZalopayService(prisma, { notify, notifySafe: notify, notifyWithRetry: (u: string, c: string, d: unknown) => notify(u, c, d) } as unknown as NotificationsService, makeConfig(true) as never, undefined, analytics as never);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    await svc.handleCallback(raw, sign(raw));
    expect(analytics.record).toHaveBeenCalledTimes(1);
    expect(analytics.record.mock.calls[0][0]).toBe(txMarker);
    expect(analytics.record.mock.calls[0][0]).not.toBe(prisma);
  });

  // P1-3 (docs/2026-09-08-review-progress.md): callback thanh toán tới SAU khi đơn đã hủy/trả
  // trước đây vẫn bị lật PAID êm ru (chỉ check paymentStatus !== 'PAID', không check status) —
  // đơn đứng CANCELLED + PAID, không cơ chế nào tự phát hiện cần hoàn tiền thật cho khách.
  // BUYERMINI-7/MONEY-6 (D2): tiền về muộn tự tạo yêu cầu hoàn trong hàng đợi hoàn tiền, báo khách + admin.
  function lateSetup(status: string, createdCount = 1, paymentStatus = 'UNPAID') {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const notify = jest.fn().mockResolvedValue(undefined);
    const createMany = jest.fn().mockResolvedValue({ count: createdCount });
    const dead = { ...order, status, paymentStatus };
    const prisma = withTx({
      order: {
        findFirst: jest.fn().mockResolvedValue(dead),
        findUnique: jest.fn().mockResolvedValue(dead),
        update: jest.fn(),
        updateMany,
      },
      paymentAttempt: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) },
      orderCustomerRefund: { createMany },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]) },
    }) as unknown as PrismaService;
    const svc = new ZalopayService(prisma, { notify, notifySafe: notify, notifyWithRetry: (u: string, c: string, d: unknown) => notify(u, c, d) } as unknown as NotificationsService, makeConfig(true) as never);
    return { svc, updateMany, notify, createMany, prisma };
  }

  it.each(['CANCELLED', 'RETURNED'])('đơn %s nhận callback thanh toán trễ → KHÔNG lật PAID; tạo yêu cầu hoàn tiền, báo khách và admin', async (status) => {
    const { svc, updateMany, notify, createMany } = lateSetup(status);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    const r = await svc.handleCallback(raw, sign(raw));
    expect(r.return_code).toBe(1);
    expect(updateMany).not.toHaveBeenCalled();
    expect(createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ orderId: 'o1', kind: 'LATE_PAYMENT', refKey: 'ZALOPAY:250101_TUBU1', amount: 250000, userId: 'u1' })],
      skipDuplicates: true,
    });
    expect(notify).toHaveBeenCalledWith('u1', 'REFUND_LATE_PAYMENT', { order_code: 'TUBU1', amount: '250.000đ' }, undefined, 'order=TUBU1');
    expect(notify).toHaveBeenCalledWith('admin1', 'OPS_REFUND_ALERT', expect.objectContaining({ order_code: 'TUBU1' }));
    expect(notify.mock.calls.filter((c) => c[0] === 'u1' && c[1] === 'ORDER_CONFIRMED')).toHaveLength(0);
  });

  // Đơn đã nhận tiền qua callback trước (PAID), sau đó huỷ/trả và đã hoàn (REFUNDED): ZaloPay gửi lại CÙNG
  // app_trans_id (chưa nhận return_code=1) không phải tiền mới — không được tạo khoản hoàn thứ hai.
  it.each([
    ['CANCELLED', 'REFUNDED'],
    ['RETURNED', 'REFUNDED'],
    ['CANCELLED', 'PAID'],
    ['RETURNED', 'PAID'],
  ])('đơn %s đã %s nhận lại callback → không tạo khoản hoàn, không báo, vẫn return_code=1', async (status, paymentStatus) => {
    const { svc, updateMany, notify, createMany } = lateSetup(status, 1, paymentStatus);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    const r = await svc.handleCallback(raw, sign(raw));
    expect(r.return_code).toBe(1);
    expect(updateMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('đọc lần đầu thấy CANCELLED+UNPAID nhưng đọc lại đã REFUNDED → không tạo khoản hoàn', async () => {
    const { svc, createMany, prisma } = lateSetup('CANCELLED');
    (prisma.order.findUnique as jest.Mock).mockResolvedValue({ ...order, status: 'CANCELLED', paymentStatus: 'REFUNDED' });
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    await svc.handleCallback(raw, sign(raw));
    expect(createMany).not.toHaveBeenCalled();
  });

  it('ZaloPay gửi lại callback trễ → không tạo khoản thứ hai, không báo lại', async () => {
    const { svc, notify } = lateSetup('CANCELLED', 0);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    await svc.handleCallback(raw, sign(raw));
    expect(notify).not.toHaveBeenCalled();
  });

  it('RACE: đọc thấy PENDING_PAYMENT nhưng khách vừa huỷ trước khi lật → guard thua, tạo yêu cầu hoàn tiền', async () => {
    const notify = jest.fn().mockResolvedValue(undefined);
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = withTx({
      order: {
        findFirst: jest.fn().mockResolvedValue(order),
        findUnique: jest.fn().mockResolvedValue({ ...order, status: 'CANCELLED' }),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      paymentAttempt: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) },
      orderCustomerRefund: { createMany },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    }) as unknown as PrismaService;
    const svc = new ZalopayService(prisma, { notify, notifySafe: notify, notifyWithRetry: (u: string, c: string, d: unknown) => notify(u, c, d) } as unknown as NotificationsService, makeConfig(true) as never);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    await svc.handleCallback(raw, sign(raw));
    expect(createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ kind: 'LATE_PAYMENT', amount: 250000, refKey: 'ZALOPAY:250101_TUBU1' })],
      skipDuplicates: true,
    });
    expect(notify).toHaveBeenCalledWith('u1', 'REFUND_LATE_PAYMENT', expect.anything(), undefined, 'order=TUBU1');
    expect(notify.mock.calls.filter((c) => c[0] === 'u1' && c[1] === 'ORDER_CONFIRMED')).toHaveLength(0);
  });

  it('guard thua vì đơn đã PAID (callback trùng) → không tạo yêu cầu hoàn', async () => {
    const createMany = jest.fn();
    const prisma = withTx({
      order: {
        findFirst: jest.fn().mockResolvedValue(order),
        findUnique: jest.fn().mockResolvedValue({ ...order, status: 'CONFIRMED', paymentStatus: 'PAID' }),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      paymentAttempt: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) },
      orderCustomerRefund: { createMany },
    }) as unknown as PrismaService;
    const svc = new ZalopayService(prisma, { notify: jest.fn() } as unknown as NotificationsService, makeConfig(true) as never);
    const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 250000 });
    await svc.handleCallback(raw, sign(raw));
    expect(createMany).not.toHaveBeenCalled();
  });

  it('MAC đúng độ dài khác (timingSafeEqual không ném) → -1', async () => {
    const { svc, updateMany } = setup();
    const raw = JSON.stringify({ app_trans_id: 'x' });
    const r = await svc.handleCallback(raw, 'short'); // ngắn hơn hex digest → length khác
    expect(r.return_code).toBe(-1);
    expect(updateMany).not.toHaveBeenCalled();
  });
});


// P2 (docs/2026-09-08-review-progress.md): app_trans_id của ZaloPay có tiền tố NGÀY
// (yymmdd_<order code>) nên mỗi ngày bấm thanh toán lại sinh mã khác, mà trước đây chỉ có
// orders.paymentTxnId lưu mã MỚI NHẤT. Khách bấm hôm nay rồi bỏ dở, mai bấm lại, sau đó hoàn
// tất giao dịch của HÔM QUA → callback mang mã cũ, tra paymentTxnId không khớp đơn nào, handler
// im lặng trả success trong khi TIỀN ĐÃ THU và đơn vẫn UNPAID.
describe('ZalopayService — nhiều lần thử thanh toán (PaymentAttempt)', () => {
  const order = { id: 'o1', code: 'TUBU1', userId: 'u1', paymentStatus: 'UNPAID', status: 'PENDING_PAYMENT', paymentMethod: 'ZALOPAY', total: 250000 };

  function setup(attempt: unknown, orderRow: unknown = order) {
    // update() dùng bởi createPayment (paymentTxnId); updateMany() dùng bởi handleCallback.
    const update = jest.fn().mockResolvedValue({});
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = withTx({
      order: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(orderRow), update, updateMany },
      paymentAttempt: {
        findUnique: jest.fn().mockResolvedValue(attempt),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue([]),
      },
    }) as unknown as PrismaService;
    const notify = jest.fn().mockResolvedValue(undefined);
    const analytics = { record: jest.fn().mockResolvedValue(undefined) };
    const svc = new ZalopayService(prisma, { notify, notifySafe: notify, notifyWithRetry: (u: string, c: string, d: unknown) => notify(u, c, d) } as unknown as NotificationsService, makeConfig(true) as never, undefined, analytics as never);
    return { svc, update, updateMany, prisma, notify, analytics };
  }

  function callbackFor(appTransId: string, amount = 250000) {
    const raw = JSON.stringify({ app_trans_id: appTransId, amount });
    return { raw, mac: sign(raw) };
  }

  it('callback của lần thử CŨ (hôm qua) vẫn khớp đúng đơn qua PaymentAttempt', async () => {
    const { svc, updateMany, analytics } = setup({ appTransId: '260910_TUBU1', orderId: 'o1', amount: 250000, order });
    const { raw, mac } = callbackFor('260910_TUBU1');
    const r = await svc.handleCallback(raw, mac);
    expect(r.return_code).toBe(1);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ paymentStatus: 'PAID' }) }));
    expect(analytics.record).toHaveBeenCalledTimes(1);
    expect(analytics.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventName: 'order_paid',
        props: expect.objectContaining({ orderId: 'o1', method: 'ZALOPAY', amount: 250000 }),
      }),
    );
  });

  it('số tiền callback KHÁC số tiền lúc tạo lệnh → KHÔNG lật PAID (chống sửa amount)', async () => {
    const { svc, updateMany, analytics } = setup({ appTransId: '260910_TUBU1', orderId: 'o1', amount: 250000, order });
    const { raw, mac } = callbackFor('260910_TUBU1', 1000);
    const r = await svc.handleCallback(raw, mac);
    expect(updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ paymentStatus: 'PAID' }) }));
    expect(r.return_code).toBe(1); // vẫn báo đã nhận để ZaloPay không retry vô hạn
    expect(analytics.record).not.toHaveBeenCalled();
  });

  it('không tìm thấy attempt → fallback tra theo orders.paymentTxnId (đơn tạo TRƯỚC bản vá)', async () => {
    const { svc, prisma, updateMany } = setup(null);
    (prisma.order.findFirst as jest.Mock).mockResolvedValue(order);
    const { raw, mac } = callbackFor('260910_TUBU1');
    await svc.handleCallback(raw, mac);
    expect(prisma.order.findFirst).toHaveBeenCalledWith({ where: { paymentTxnId: '260910_TUBU1' } });
    expect(updateMany).toHaveBeenCalled();
  });

  it('createPayment ghi lại từng lần thử vào PaymentAttempt', async () => {
    const { svc, prisma } = setup(null);
    axiosPost.mockResolvedValue({ data: { return_code: 1, order_url: 'x' } });
    await svc.createPayment('u1', 'TUBU1');
    expect(prisma.paymentAttempt.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ orderId: 'o1', provider: 'ZALOPAY', amount: 250000 }) }),
    );
  });
});

describe('ZalopayService — đơn thu gom tái chế: chỉ đặt vận đơn Gomdon SAU khi tiền về', () => {
  function setup(order: Record<string, unknown>, count = 1) {
    const updateMany = jest.fn().mockResolvedValue({ count });
    const prisma = withTx({
      order: { findFirst: jest.fn().mockResolvedValue(order), findUnique: jest.fn().mockResolvedValue({ ...order, paymentStatus: 'PAID' }), update: jest.fn(), updateMany },
      paymentAttempt: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
    }) as unknown as PrismaService;
    const gomdonQueue = { getJob: jest.fn().mockResolvedValue(undefined), add: jest.fn().mockResolvedValue({}) };
    const notify = jest.fn().mockResolvedValue(undefined);
    const analytics = { record: jest.fn().mockResolvedValue(undefined) };
    const svc = new ZalopayService(prisma, { notify, notifySafe: notify, notifyWithRetry: (u: string, c: string, d: unknown) => notify(u, c, d) } as unknown as NotificationsService, makeConfig(true) as never, gomdonQueue as never, analytics as never);
    return { svc, gomdonQueue, notify, analytics };
  }
  const base = { id: 'o1', code: 'TUBU1', userId: 'u1', paymentStatus: 'UNPAID', status: 'PENDING_PAYMENT', total: 100000 };
  const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 100000 });

  it('lật PAID cho đơn thu gom → enqueue job tạo vận đơn Gomdon + ghi order_paid', async () => {
    const { svc, gomdonQueue, analytics } = setup({ ...base, hasRecyclingPickup: true });
    await svc.handleCallback(raw, sign(raw));
    expect(gomdonQueue.add).toHaveBeenCalledWith('push', { orderId: 'o1' }, expect.objectContaining({ jobId: 'o1' }));
    expect(analytics.record).toHaveBeenCalledTimes(1);
    expect(analytics.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventName: 'order_paid', props: expect.objectContaining({ orderId: 'o1', amount: 100000 }) }),
    );
  });

  it('đơn thường / callback lặp (count=0) → không enqueue, callback lặp KHÔNG ghi order_paid lần 2', async () => {
    const a = setup({ ...base, hasRecyclingPickup: false });
    await a.svc.handleCallback(raw, sign(raw));
    expect(a.gomdonQueue.add).not.toHaveBeenCalled();
    expect(a.analytics.record).toHaveBeenCalledTimes(1); // flip vẫn thành công (count mặc định 1)
    const b = setup({ ...base, hasRecyclingPickup: true }, 0);
    await b.svc.handleCallback(raw, sign(raw));
    expect(b.gomdonQueue.add).not.toHaveBeenCalled();
    // count:0 mô phỏng callback lặp (guard where đã không còn khớp) ⇒ KHÔNG ghi order_paid.
    expect(b.analytics.record).not.toHaveBeenCalled();
  });

  it('enqueue lỗi → vẫn return_code=1 (đã lật PAID; cron Gomdon quét AWAITING_PAYMENT+PAID)', async () => {
    const { svc, gomdonQueue, notify } = setup({ ...base, hasRecyclingPickup: true });
    gomdonQueue.add.mockRejectedValueOnce(new Error('redis'));
    const r = await svc.handleCallback(raw, sign(raw));
    expect(r.return_code).toBe(1);
    expect(notify).toHaveBeenCalled();
  });
});

describe('ZalopayService — tiền về thì đơn mới lên kho Pancake (BUYERMINI-3, PANCAKE-1)', () => {
  const unpaid = { id: 'o1', code: 'TUBU1', userId: 'u1', paymentStatus: 'UNPAID', status: 'PENDING_PAYMENT', total: 100000 };
  // Bản đọc lại sau khi lật thua: mặc định là callback lặp của lần đã lật PAID.
  function setup(count = 1, reread: Record<string, unknown> = { ...unpaid, paymentStatus: 'PAID', status: 'CONFIRMED' }) {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = withTx({
      order: {
        findFirst: jest.fn().mockResolvedValue(unpaid),
        findUnique: jest.fn().mockResolvedValue(reread),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count }),
      },
      paymentAttempt: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
      orderCustomerRefund: { createMany },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    }) as unknown as PrismaService;
    const pancakeHooks = { afterPaid: jest.fn().mockResolvedValue(undefined) };
    const svc = new ZalopayService(
      prisma,
      { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true), notifyWithRetry: jest.fn().mockResolvedValue('SENT') } as unknown as NotificationsService,
      makeConfig(true) as never,
      undefined,
      undefined,
      pancakeHooks as never,
    );
    return { svc, pancakeHooks, createMany };
  }
  const raw = JSON.stringify({ app_trans_id: '250101_TUBU1', amount: 100000 });

  it('lật PAID → xếp job Pancake (đẩy đơn đang chờ tiền / báo đã thanh toán)', async () => {
    const { svc, pancakeHooks } = setup();
    await svc.handleCallback(raw, sign(raw));
    expect(pancakeHooks.afterPaid).toHaveBeenCalledWith('o1');
  });

  it('callback lặp (không lật) → không xếp lại', async () => {
    const { svc, pancakeHooks, createMany } = setup(0);
    await svc.handleCallback(raw, sign(raw));
    expect(pancakeHooks.afterPaid).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });

  it('khách huỷ chen giữa lần đọc và lần lật → vào hàng hoàn tiền, KHÔNG báo Pancake đã thanh toán', async () => {
    const { svc, pancakeHooks, createMany } = setup(0, { ...unpaid, status: 'CANCELLED' });
    await svc.handleCallback(raw, sign(raw));
    expect(pancakeHooks.afterPaid).not.toHaveBeenCalled();
    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: [expect.objectContaining({ kind: 'LATE_PAYMENT', orderId: 'o1' })] }),
    );
  });
});

// MONEY-11: lệnh ZaloPay cho đơn đã huỷ/đơn COD khiến khách trả tiền mà luồng hoàn tiền không nhận ra.
describe('ZalopayService.createPayment — chỉ đơn ZaloPay đang chờ thanh toán', () => {
  const base = {
    id: 'o1', code: 'TUBU1', userId: 'u1', paymentStatus: 'UNPAID', status: 'PENDING_PAYMENT', paymentMethod: 'ZALOPAY', total: 250000,
  };
  function setup(orderRow: Record<string, unknown>) {
    const prisma = withTx({
      order: { findUnique: jest.fn().mockResolvedValue(orderRow), update: jest.fn().mockResolvedValue({}) },
      paymentAttempt: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
    }) as unknown as PrismaService;
    const svc = new ZalopayService(prisma, { notify: jest.fn() } as unknown as NotificationsService, makeConfig(true) as never);
    return { svc, prisma };
  }
  beforeEach(() => axiosPost.mockReset());

  it.each([
    ['đơn đã huỷ', { status: 'CANCELLED' }],
    ['đơn đã trả hàng', { status: 'RETURNED' }],
    ['đơn đã xác nhận (không còn chờ thanh toán)', { status: 'CONFIRMED' }],
    ['đơn COD', { paymentMethod: 'COD', status: 'CONFIRMED' }],
    ['đơn chuyển khoản', { paymentMethod: 'BANK_TRANSFER' }],
    ['đơn đã thanh toán', { paymentStatus: 'PAID' }],
    // Mở lệnh mới liên tục sẽ giữ suất Giờ vàng mãi (cron giữ hàng chừa đơn có lệnh cổng đang mở).
    ['đơn Giờ vàng đã quá hạn giữ hàng', { paymentHoldUntil: new Date(Date.now() - 1_000) }],
  ])('%s → 400, không gọi ZaloPay, không ghi lần thử', async (_label, over) => {
    const { svc, prisma } = setup({ ...base, ...over });
    await expect(svc.createPayment('u1', 'TUBU1')).rejects.toThrow(BadRequestException);
    expect(axiosPost).not.toHaveBeenCalled();
    expect(prisma.paymentAttempt.create).not.toHaveBeenCalled();
  });

  it('app_trans_id mang ngày theo giờ Việt Nam (00:30 ngày 14/10 giờ VN = 17:30 UTC ngày 13/10)', async () => {
    jest.useFakeTimers({ now: new Date('2026-10-13T17:30:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const { svc, prisma } = setup(base);
      axiosPost.mockResolvedValue({ data: { return_code: 1, order_url: 'x' } });
      await svc.createPayment('u1', 'TUBU1');
      const params = axiosPost.mock.calls[0][2].params as { app_trans_id: string };
      expect(params.app_trans_id).toMatch(/^261014_TUBU1_[0-9a-f]{6}$/);
      expect(prisma.paymentAttempt.create).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('R3-MONEY-1: lệnh cũ chưa có kết quả mà ZaloPay báo đã trả → ghi nhận lệnh cũ, KHÔNG mở lệnh mới (khách khỏi trả hai lần)', async () => {
    const { svc, prisma } = setup(base);
    const apply = jest.spyOn(svc, 'applyGatewayPayment').mockResolvedValue(undefined);
    (prisma.paymentAttempt.findMany as jest.Mock).mockResolvedValue([{ id: 'a0', appTransId: '261014_TUBU1_old' }]);
    (prisma.order.findUnique as jest.Mock).mockResolvedValueOnce(base).mockResolvedValue({ ...base, paymentStatus: 'PAID', status: 'CONFIRMED' });
    axiosPost.mockResolvedValueOnce({ data: { return_code: 1, amount: 250000 } });
    await expect(svc.createPayment('u1', 'TUBU1')).rejects.toThrow('Đơn đã thanh toán');
    expect(apply).toHaveBeenCalledWith('261014_TUBU1_old', 250000, 'query');
    expect(axiosPost).toHaveBeenCalledTimes(1);
    expect(axiosPost.mock.calls[0][0]).toMatch(/\/query$/);
    expect(prisma.paymentAttempt.create).not.toHaveBeenCalled();
  });

  it('R3-MONEY-1: lệnh cũ còn đang xử lý → bảo khách chờ, không mở lệnh mới', async () => {
    const { svc, prisma } = setup(base);
    (prisma.paymentAttempt.findMany as jest.Mock).mockResolvedValue([{ id: 'a0', appTransId: '261014_TUBU1_old' }]);
    axiosPost.mockResolvedValueOnce({ data: { return_code: 3, is_processing: true } });
    await expect(svc.createPayment('u1', 'TUBU1')).rejects.toThrow('đang được xử lý');
    expect(prisma.paymentAttempt.create).not.toHaveBeenCalled();
  });

  it('không hỏi được ZaloPay về lệnh cũ → vẫn cho mở lệnh mới (tiền trả trùng sau đó thành khoản hoàn)', async () => {
    const { svc, prisma } = setup(base);
    (prisma.paymentAttempt.findMany as jest.Mock).mockResolvedValue([{ id: 'a0', appTransId: '261014_TUBU1_old' }]);
    axiosPost.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ data: { return_code: 1, order_url: 'x' } });
    await svc.createPayment('u1', 'TUBU1');
    expect(prisma.paymentAttempt.create).toHaveBeenCalled();
  });

  it('ZaloPay trả return_code ≠ 1 → báo lỗi, không ghi PaymentAttempt, không đổi paymentTxnId', async () => {
    const { svc, prisma } = setup(base);
    axiosPost.mockResolvedValue({ data: { return_code: 2, return_message: 'Giao dịch thất bại', sub_return_code: -68 } });
    await expect(svc.createPayment('u1', 'TUBU1')).rejects.toThrow('ZaloPay');
    expect(prisma.paymentAttempt.create).not.toHaveBeenCalled();
    expect(prisma.order.update).not.toHaveBeenCalled();
  });
});

// R2-MONEY-4: số tiền là lớp phòng thủ duy nhất ngoài MAC — thiếu hoặc sai kiểu cũng không được lật PAID.
describe('ZalopayService — callback thiếu/sai kiểu số tiền', () => {
  const order = { id: 'o1', code: 'TUBU1', userId: 'u1', paymentStatus: 'UNPAID', status: 'PENDING_PAYMENT', paymentMethod: 'ZALOPAY', total: 285000 };
  const attempt = { id: 'a1', appTransId: '261014_TUBU1_8a9ad2', orderId: 'o1', amount: 285000, order };

  function setup(orderRow: Record<string, unknown> = order) {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const attemptUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = withTx({
      order: { findFirst: jest.fn(), findUnique: jest.fn().mockResolvedValue(orderRow), update: jest.fn(), updateMany },
      paymentAttempt: {
        findUnique: jest.fn().mockResolvedValue({ ...attempt, order: orderRow }),
        updateMany: attemptUpdateMany,
        update: jest.fn().mockResolvedValue({}),
      },
      orderCustomerRefund: { createMany },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin1' }]) },
    }) as unknown as PrismaService;
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = new ZalopayService(prisma, { notify, notifySafe: notify, notifyWithRetry: (u: string, c: string, d: unknown) => notify(u, c, d) } as unknown as NotificationsService, makeConfig(true) as never);
    return { svc, updateMany, createMany, notify, attemptUpdateMany };
  }

  it.each([
    ['chuỗi "1000"', '1000'],
    ['chuỗi đúng số "285000"', '285000'],
    ['thiếu amount', undefined],
    ['số lẻ 285000.5', 285000.5],
  ])('%s → KHÔNG lật PAID, đưa đơn vào hàng cần xử lý + báo admin', async (_label, amount) => {
    const { svc, updateMany, notify, attemptUpdateMany } = setup();
    const raw = JSON.stringify({ app_trans_id: attempt.appTransId, ...(amount === undefined ? {} : { amount }) });
    const r = await svc.handleCallback(raw, sign(raw), 1);
    expect(r.return_code).toBe(1);
    expect(updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ paymentStatus: 'PAID' }) }));
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ pancakeAttention: expect.stringContaining('không khớp 285.000đ') }) }),
    );
    expect(notify).toHaveBeenCalledWith('admin1', 'OPS_PAYMENT_ALERT', expect.objectContaining({ order_code: 'TUBU1' }));
    expect(notify.mock.calls.filter((c) => c[0] === 'u1' && c[1] === 'ORDER_CONFIRMED')).toHaveLength(0);
    expect(attemptUpdateMany).toHaveBeenCalledWith({ where: { id: 'a1', resolvedAt: null }, data: { resolvedAt: expect.any(Date) } });
  });

  it('đơn đã huỷ + số tiền sai kiểu → không tạo khoản hoàn theo số tiền không kiểm được', async () => {
    const { svc, createMany } = setup({ ...order, status: 'CANCELLED' });
    const raw = JSON.stringify({ app_trans_id: attempt.appTransId, amount: '285000' });
    await svc.handleCallback(raw, sign(raw), 1);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('số tiền đúng → lật PAID và đánh dấu lần thử đã có kết quả', async () => {
    const { svc, updateMany, attemptUpdateMany } = setup();
    const raw = JSON.stringify({ app_trans_id: attempt.appTransId, amount: 285000 });
    await svc.handleCallback(raw, sign(raw), 1);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ paymentStatus: 'PAID' }) }));
    expect(attemptUpdateMany).toHaveBeenCalledWith({ where: { id: 'a1', resolvedAt: null }, data: { resolvedAt: expect.any(Date) } });
  });
});

describe('ZalopayService.queryOrderStatus — API tra trạng thái đơn (v2/query)', () => {
  beforeEach(() => axiosPost.mockReset());

  it('POST {endpoint}/query form-urlencoded, mac = HMAC-SHA256(key1, app_id|app_trans_id|key1)', async () => {
    axiosPost.mockResolvedValue({ data: { return_code: 1, amount: 285000, zp_trans_id: 1 } });
    const svc = new ZalopayService({} as PrismaService, { notify: jest.fn() } as unknown as NotificationsService, makeConfig(true) as never);
    const res = await svc.queryOrderStatus('261014_TUBU1_8a9ad2');
    expect(res).toEqual({ return_code: 1, amount: 285000, zp_trans_id: 1 });
    const [url, body, opts] = axiosPost.mock.calls[0] as [string, string, { headers: Record<string, string> }];
    expect(url).toBe('https://sb-openapi.zalopay.vn/v2/query');
    expect(opts.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    const params = new URLSearchParams(body);
    expect(params.get('app_id')).toBe('2553');
    expect(params.get('app_trans_id')).toBe('261014_TUBU1_8a9ad2');
    expect(params.get('mac')).toBe(createHmac('sha256', 'k1').update('2553|261014_TUBU1_8a9ad2|k1').digest('hex'));
  });
});
