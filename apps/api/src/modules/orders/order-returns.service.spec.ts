import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OrderReturnsService, refundNote } from './order-returns.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { OrderReversalService } from './order-reversal.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { AffiliateService } from '../affiliate/affiliate.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { ATTENTION_CUSTOMER_EDIT_MONEY_CHECK, ATTENTION_TOTAL_MISMATCH, STICKY_ATTENTION_PREFIXES } from '../integrations/pancake/pancake-attention';

const DAY = 864e5;
const notifyMock = jest.fn().mockResolvedValue(true);
// Service gửi tin qua notifySafe (lỗi gửi không làm hỏng thao tác); hai tên dùng chung một mock để kiểm theo mã tin.
const notifications = { notify: notifyMock, notifySafe: notifyMock } as unknown as NotificationsService;

const line = (id: string, quantity: number, total: number) => ({
  id,
  orderId: 'o1',
  variationId: `v-${id}`,
  productName: `SP ${id}`,
  variationName: 'Mặc định',
  unitPrice: total / quantity,
  quantity,
  total,
  flashSaleItemId: null,
  backorderedQty: 0,
});

const deliveredOrder = (over: Record<string, unknown> = {}) => ({
  id: 'o1',
  code: 'TUBU1',
  userId: 'u1',
  type: 'RETAIL',
  status: 'DELIVERED',
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  placedForCustomer: false,
  total: 300_000,
  shippingFee: 0,
  deliveredAt: new Date(Date.now() - 2 * DAY),
  updatedAt: new Date(),
  createdAt: new Date(Date.now() - 5 * DAY),
  items: [line('a', 3, 270_000), line('b', 1, 30_000)],
  ...over,
});

function makeService(
  order: Record<string, unknown> | null,
  over: {
    create?: jest.Mock;
    findFirst?: jest.Mock;
    approved?: unknown[];
    history?: { createdAt: Date } | null;
    windowDays?: number;
  } = {},
) {
  const create = over.create ?? jest.fn(async ({ data }: { data: unknown }) => ({ id: 'r1', ...(data as object), items: [] }));
  const prisma = {
    order: { findUnique: jest.fn().mockResolvedValue(order) },
    orderStatusHistory: { findFirst: jest.fn().mockResolvedValue(over.history ?? null) },
    returnRequest: {
      findFirst: over.findFirst ?? jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue(over.approved ?? []),
      create,
    },
  } as unknown as PrismaService;
  // `request` chạy trong một transaction có khoá hàng đơn: giao dịch giả dùng lại chính đối tượng prisma giả.
  Object.assign(prisma, {
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'o1' }]),
  });
  const config = {
    get: async <T>(k: string, fb?: T): Promise<T> => (k === 'returns.window_days' ? ((over.windowDays ?? 7) as T) : (fb as T)),
  } as unknown as SystemConfigService;
  const svc = new OrderReturnsService(
    prisma,
    config,
    {} as OrderReversalService,
    {} as LoyaltyService,
    {} as AffiliateService,
    notifications,
  );
  return { svc, create, prisma };
}

describe('OrderReturnsService.request — chọn dòng/số lượng (BUYERMINI-11, MONEY-7)', () => {
  it('lưu đúng dòng + số lượng khách chọn, lý do chọn sẵn và nơi nhận Ví mặc định', async () => {
    const { svc, create } = makeService(deliveredOrder());
    await svc.request('u1', 'TUBU1', { reasonCode: 'DEFECTIVE', items: [{ orderItemId: 'a', quantity: 1 }] });
    const data = create.mock.calls[0][0].data;
    expect(data.items.create).toEqual([{ orderItemId: 'a', quantity: 1 }]);
    expect(data.reasonCode).toBe('DEFECTIVE');
    expect(data.reason).toBe('Sản phẩm lỗi, hỏng');
    expect(data.refundMethod).toBe('WALLET');
  });

  it('R2-MERCHANT-11: đơn gian hàng tự giao → báo chủ gian hàng ngay khi khách gửi yêu cầu (dòng, số lượng, lý do)', async () => {
    const order = deliveredOrder({ fulfiller: 'MERCHANT', fulfillerStorefront: { ownerUserId: 'shop-owner' } });
    const { svc } = makeService(order);
    (notifications.notify as jest.Mock).mockClear();
    await svc.request('u1', 'TUBU1', { reasonCode: 'DEFECTIVE', items: [{ orderItemId: 'a', quantity: 2 }] });
    expect(notifications.notify).toHaveBeenCalledWith('shop-owner', 'MERCHANT_RETURN_REQUESTED', {
      order_code: 'TUBU1',
      items: 'SP a ×2',
      reason: 'Sản phẩm lỗi, hỏng',
    });
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'RETURN_REQUESTED', { order_code: 'TUBU1' }, undefined, 'order=TUBU1');
  });

  it('đơn kho Tubu → không báo gian hàng nào', async () => {
    const { svc } = makeService(deliveredOrder({ fulfiller: 'TUBU', fulfillerStorefront: null }));
    (notifications.notify as jest.Mock).mockClear();
    await svc.request('u1', 'TUBU1', { reasonCode: 'DEFECTIVE', items: [{ orderItemId: 'a', quantity: 1 }] });
    expect((notifications.notify as jest.Mock).mock.calls.map((c) => c[1])).toEqual(['RETURN_REQUESTED']);
  });

  it('app bản cũ không gửi dòng → trả mọi phần còn lại (trừ phần đã duyệt trả trước đó)', async () => {
    const { svc, create } = makeService(deliveredOrder(), {
      approved: [{ refundAmount: 0, shippingRefund: 0, pointsRefunded: 0, convertedPointsRefunded: 0, pointsReversed: 0, commissionReversed: 0, receivedAt: null, items: [{ orderItemId: 'a', quantity: 2 }] }],
    });
    await svc.request('u1', 'TUBU1', { reason: 'hàng lỗi cả đơn' });
    expect(create.mock.calls[0][0].data.items.create).toEqual([
      { orderItemId: 'a', quantity: 1 },
      { orderItemId: 'b', quantity: 1 },
    ]);
  });

  it('số lượng vượt phần còn lại hoặc dòng lạ → 400, không tạo', async () => {
    const { svc, create } = makeService(deliveredOrder());
    await expect(svc.request('u1', 'TUBU1', { reasonCode: 'DEFECTIVE', items: [{ orderItemId: 'a', quantity: 4 }] })).rejects.toThrow(
      'vượt số còn lại',
    );
    await expect(svc.request('u1', 'TUBU1', { reasonCode: 'DEFECTIVE', items: [{ orderItemId: 'zz', quantity: 1 }] })).rejects.toThrow(
      'không thuộc đơn',
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('không chọn lý do sẵn hoặc chọn "Lý do khác" thì phải mô tả ≥ 5 ký tự', async () => {
    const { svc } = makeService(deliveredOrder());
    await expect(svc.request('u1', 'TUBU1', { reasonCode: 'OTHER', reason: 'abc' })).rejects.toThrow('ít nhất 5 ký tự');
    await expect(svc.request('u1', 'TUBU1', {})).rejects.toThrow('ít nhất 5 ký tự');
  });

  it('chọn nhận về ngân hàng: chuẩn hoá số tài khoản, tên chủ tài khoản viết hoa', async () => {
    const { svc, create } = makeService(deliveredOrder({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' }));
    await svc.request('u1', 'TUBU1', {
      reasonCode: 'WRONG_ITEM',
      items: [{ orderItemId: 'b', quantity: 1 }],
      refundMethod: 'BANK',
      bankName: 'Techcombank',
      accountNumber: '1903 1234 5678',
      accountName: 'Nguyen Van A',
    });
    expect(create.mock.calls[0][0].data).toMatchObject({
      refundMethod: 'BANK',
      bankName: 'Techcombank',
      bankAccountNo: '190312345678',
      bankAccountName: 'NGUYEN VAN A',
    });
  });

  it('đơn trả bằng Ví chọn ngân hàng → 400 (Ví hoàn về Ví)', async () => {
    const { svc } = makeService(deliveredOrder({ paymentMethod: 'WALLET', paymentStatus: 'PAID' }));
    await expect(
      svc.request('u1', 'TUBU1', { reasonCode: 'DEFECTIVE', refundMethod: 'BANK', bankName: 'VCB', accountNumber: '123456789', accountName: 'A B' }),
    ).rejects.toThrow('Ví Tubu');
  });

  it('đơn đại lý chỉ trả cả đơn', async () => {
    const { svc } = makeService(deliveredOrder({ type: 'DEALER', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' }));
    await expect(svc.request('u1', 'TUBU1', { reasonCode: 'DEFECTIVE', items: [{ orderItemId: 'b', quantity: 1 }] })).rejects.toThrow(
      'Đơn đại lý chỉ trả được cả đơn',
    );
  });

  it('race: 2 request song song — create() đụng unique index partial (orderId, REQUESTED) → 400, không tạo 2 dòng', async () => {
    const create = jest.fn().mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }));
    const { svc } = makeService(deliveredOrder(), { create });
    await expect(svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' })).rejects.toThrow('Đơn đang có yêu cầu đổi/trả chờ xử lý.');
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('OrderReturnsService.estimate — khách thấy số tiền dự kiến hoàn trước khi gửi (R2-BUYERMINI-7)', () => {
  const order = () =>
    deliveredOrder({ total: 320_000, shippingFee: 20_000, pointsUsed: 0, pointsUsedConverted: 0, pointsEarned: 30 });

  it('trả một phần, lý do không phải lỗi shop: hoàn phần tiền hàng theo tỉ lệ, không hoàn phí ship', async () => {
    const { svc, create } = makeService(order());
    const r = await svc.estimate('u1', 'TUBU1', { reasonCode: 'OTHER', items: [{ orderItemId: 'a', quantity: 1 }] });
    expect(r).toMatchObject({ goods: 90_000, shipping: 0, refund: 90_000, isFull: false, moneyRefundable: true });
    expect(r.lines).toEqual([{ orderItemId: 'a', quantity: 1, refundAmount: 90_000 }]);
    expect(create).not.toHaveBeenCalled();
  });

  it('lỗi do shop: hoàn cả phí ship; chưa chọn lý do: chưa tính phí ship', async () => {
    const { svc } = makeService(order());
    await expect(svc.estimate('u1', 'TUBU1', { reasonCode: 'DEFECTIVE', items: [{ orderItemId: 'a', quantity: 1 }] })).resolves.toMatchObject({
      shipping: 20_000,
      refund: 110_000,
    });
    await expect(svc.estimate('u1', 'TUBU1', { items: [{ orderItemId: 'a', quantity: 1 }] })).resolves.toMatchObject({ refund: 90_000 });
  });

  it('trừ phần đã duyệt trả trước đó; trả nốt toàn bộ thì hoàn cả phí ship', async () => {
    const { svc } = makeService(order(), {
      approved: [{ refundAmount: 0, shippingRefund: 0, pointsRefunded: 0, convertedPointsRefunded: 0, pointsReversed: 0, commissionReversed: 0, receivedAt: null, items: [{ orderItemId: 'a', quantity: 2 }] }],
    });
    const r = await svc.estimate('u1', 'TUBU1', { reasonCode: 'OTHER', items: [{ orderItemId: 'a', quantity: 1 }, { orderItemId: 'b', quantity: 1 }] });
    expect(r).toMatchObject({ isFull: true, goods: 120_000, shipping: 20_000, refund: 140_000 });
  });

  it('đơn của người khác → 404; vượt số còn lại → 400', async () => {
    const { svc } = makeService(order());
    await expect(svc.estimate('u2', 'TUBU1', { items: [{ orderItemId: 'a', quantity: 1 }] })).rejects.toThrow('Không tìm thấy đơn hàng.');
    await expect(svc.estimate('u1', 'TUBU1', { items: [{ orderItemId: 'a', quantity: 4 }] })).rejects.toThrow('vượt số còn lại');
  });

  it('đơn không thu tiền (Xu) → không có tiền hoàn', async () => {
    const { svc } = makeService(deliveredOrder({ total: 320_000, shippingFee: 20_000, pointsUsed: 0, pointsUsedConverted: 0, pointsEarned: 0, paymentMethod: 'XU' }));
    await expect(svc.estimate('u1', 'TUBU1', { items: [{ orderItemId: 'a', quantity: 1 }] })).resolves.toMatchObject({
      moneyRefundable: false,
      refund: 0,
    });
  });
});

describe('OrderReturnsService — dòng quà tặng dùng thử 0đ (isGift) khách giữ', () => {
  const gift = { ...line('g', 1, 0), unitPrice: 0, isGift: true };
  const order = () =>
    deliveredOrder({ total: 320_000, shippingFee: 20_000, pointsUsed: 0, pointsUsedConverted: 0, pointsEarned: 30, items: [line('a', 3, 270_000), line('b', 1, 30_000), gift] });

  it('trả hết các dòng đã mua là trả cả đơn (hoàn phí giao) dù không trả quà; dòng quà không vào phần hoàn', async () => {
    const { svc } = makeService(order());
    const r = await svc.estimate('u1', 'TUBU1', { reasonCode: 'OTHER', items: [{ orderItemId: 'a', quantity: 3 }, { orderItemId: 'b', quantity: 1 }] });
    expect(r).toMatchObject({ isFull: true, goods: 300_000, shipping: 20_000, refund: 320_000 });
    expect(r.lines.map((l) => l.orderItemId)).toEqual(['a', 'b']);
  });

  it('app cũ không gửi dòng: trả mọi dòng đã mua, bỏ dòng quà; app gửi kèm id dòng quà: bỏ qua dòng quà, không 400', async () => {
    const { svc, create } = makeService(order());
    await svc.request('u1', 'TUBU1', { reason: 'hàng lỗi cả đơn' });
    expect(create.mock.calls[0][0].data.items.create).toEqual([
      { orderItemId: 'a', quantity: 3 },
      { orderItemId: 'b', quantity: 1 },
    ]);
    await svc.request('u1', 'TUBU1', { reasonCode: 'DEFECTIVE', items: [{ orderItemId: 'a', quantity: 1 }, { orderItemId: 'g', quantity: 1 }] });
    expect(create.mock.calls[1][0].data.items.create).toEqual([{ orderItemId: 'a', quantity: 1 }]);
  });

  it('chỉ gửi dòng quà → 400 không còn sản phẩm nào có thể trả, không tạo', async () => {
    const { svc, create } = makeService(order());
    await expect(svc.request('u1', 'TUBU1', { reasonCode: 'DEFECTIVE', items: [{ orderItemId: 'g', quantity: 1 }] })).rejects.toThrow(
      'không còn sản phẩm nào',
    );
    expect(create).not.toHaveBeenCalled();
  });
});

describe('OrderReturnsService.request — hạn đổi/trả tính từ mốc giao THẬT (deliveredAt), không phải updatedAt', () => {
  it('giao 10 ngày trước, webhook vừa ghi đơn (updatedAt = hôm nay) → QUÁ HẠN 7 ngày', async () => {
    const { svc, create } = makeService(deliveredOrder({ deliveredAt: new Date(Date.now() - 10 * DAY) }));
    await expect(svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' })).rejects.toThrow('Quá hạn đổi/trả');
    expect(create).not.toHaveBeenCalled();
  });

  it('đơn cũ chưa có deliveredAt → lấy lần lật DELIVERED trong order_status_history', async () => {
    const { svc, create } = makeService(deliveredOrder({ deliveredAt: null }), { history: { createdAt: new Date(Date.now() - 9 * DAY) } });
    await expect(svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' })).rejects.toThrow('Quá hạn đổi/trả');
    expect(create).not.toHaveBeenCalled();
  });

  it('đọc sổ trạng thái lỗi (đơn cũ chưa có deliveredAt): ném lỗi, KHÔNG tính hạn từ updatedAt và KHÔNG tạo yêu cầu (T-SILENT-CATCH-FIX 1)', async () => {
    // updatedAt = hôm nay nên nếu lỗi bị nuốt, hạn tính từ updatedAt sẽ "còn hạn" và yêu cầu quá hạn thật vẫn được tạo.
    const { svc, create } = makeService(deliveredOrder({ deliveredAt: null }));
    (svc as unknown as { prisma: { orderStatusHistory: { findFirst: jest.Mock } } }).prisma.orderStatusHistory.findFirst.mockRejectedValue(new Error('db chết'));
    await expect(svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' })).rejects.toThrow('db chết');
    expect(create).not.toHaveBeenCalled();
  });

  it('dòng ghi chú DELIVERED→DELIVERED mới hơn không làm lệch mốc giao: vẫn tính từ lần lật thật (9 ngày → quá hạn)', async () => {
    const rows = [
      { fromStatus: 'SHIPPING', toStatus: 'DELIVERED', createdAt: new Date(Date.now() - 9 * DAY) },
      { fromStatus: 'DELIVERED', toStatus: 'DELIVERED', createdAt: new Date(Date.now() - 1 * DAY) },
    ];
    const { svc, create } = makeService(deliveredOrder({ deliveredAt: null }));
    (svc as unknown as { prisma: { orderStatusHistory: { findFirst: jest.Mock } } }).prisma.orderStatusHistory.findFirst.mockImplementation(
      async (a: { where: { toStatus: string; fromStatus?: { not: string } } }) =>
        rows.filter((r) => r.toStatus === a.where.toStatus && (!a.where.fromStatus || r.fromStatus !== a.where.fromStatus.not)).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0] ?? null,
    );
    await expect(svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' })).rejects.toThrow('Quá hạn đổi/trả');
    expect(create).not.toHaveBeenCalled();
  });

  it('đọc sổ lịch sử lỗi → yêu cầu thất bại (không rơi xuống updatedAt/createdAt để tính hạn sai im lặng), không tạo phiếu (P-T-414)', async () => {
    const { svc, create } = makeService(deliveredOrder({ deliveredAt: null }));
    (svc as unknown as { prisma: { orderStatusHistory: { findFirst: jest.Mock } } }).prisma.orderStatusHistory.findFirst.mockRejectedValue(new Error('connection reset'));
    await expect(svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' })).rejects.toThrow('connection reset');
    expect(create).not.toHaveBeenCalled();
  });

  it('không có mốc giao thật (không deliveredAt, sổ lịch sử rỗng): vẫn tính theo updatedAt nhưng GHI CẢNH BÁO có mã đơn (P-T-414)', async () => {
    const { svc } = makeService(deliveredOrder({ deliveredAt: null }));
    const warn = jest.spyOn((svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
    await svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' });
    expect(warn.mock.calls.map((c) => String(c[0])).some((m) => m.includes('TUBU1') && m.includes('không có mốc giao thật') && m.includes('updatedAt'))).toBe(true);
  });

  it('không có mốc giao thật: hạn tính theo updatedAt trước (updatedAt 10 ngày trước, createdAt 5 ngày → quá hạn); thiếu cả updatedAt thì createdAt (P-T-414)', async () => {
    const old = makeService(deliveredOrder({ deliveredAt: null, updatedAt: new Date(Date.now() - 10 * DAY), createdAt: new Date(Date.now() - 5 * DAY) }));
    jest.spyOn((old.svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
    await expect(old.svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' })).rejects.toThrow('Quá hạn đổi/trả');
    const noUpdated = makeService(deliveredOrder({ deliveredAt: null, updatedAt: null, createdAt: new Date(Date.now() - 10 * DAY) }));
    const warn = jest.spyOn((noUpdated.svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
    await expect(noUpdated.svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' })).rejects.toThrow('Quá hạn đổi/trả');
    expect(warn.mock.calls.map((c) => String(c[0])).some((m) => m.includes('createdAt'))).toBe(true);
  });

  it('có deliveredAt hoặc dòng lịch sử: không cảnh báo mốc thay thế (P-T-414)', async () => {
    const a = makeService(deliveredOrder());
    const warnA = jest.spyOn((a.svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
    await a.svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' });
    const b = makeService(deliveredOrder({ deliveredAt: null }), { history: { createdAt: new Date(Date.now() - 1 * DAY) } });
    const warnB = jest.spyOn((b.svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
    await b.svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' });
    for (const w of [warnA, warnB]) expect(w.mock.calls.map((c) => String(c[0])).some((m) => m.includes('không có mốc giao thật'))).toBe(false);
  });

  it('đơn chưa giao → 400; đơn của người khác → 404', async () => {
    await expect(makeService(deliveredOrder({ status: 'SHIPPING' })).svc.request('u1', 'TUBU1', { reason: 'lỗi sản phẩm' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(makeService(deliveredOrder()).svc.request('u2', 'TUBU1', { reason: 'lỗi sản phẩm' })).rejects.toThrow('Không tìm thấy');
  });
});

describe('OrderReturnsService.review — từ chối', () => {
  it('bắt buộc ghi lý do từ chối để báo khách (ADMINOPS-6)', async () => {
    const prisma = {
      returnRequest: { findUnique: jest.fn().mockResolvedValue({ id: 'r1', orderId: 'o1', userId: 'u1', items: [] }), updateMany: jest.fn() },
    } as unknown as PrismaService;
    const svc = new OrderReturnsService(prisma, {} as never, {} as never, {} as never, {} as never, notifications);
    await expect(svc.review('a1', 'r1', { approve: false })).rejects.toThrow('lý do từ chối');
    expect((prisma.returnRequest.updateMany as jest.Mock)).not.toHaveBeenCalled();
  });

  it('AUTHZ-1: người gửi yêu cầu không tự duyệt/từ chối yêu cầu của chính mình (mọi vai trò), không ghi gì', async () => {
    const transaction = jest.fn();
    const prisma = {
      returnRequest: { findUnique: jest.fn().mockResolvedValue({ id: 'r1', orderId: 'o1', userId: 'staff1', items: [] }), updateMany: jest.fn() },
      $transaction: transaction,
    } as unknown as PrismaService;
    const svc = new OrderReturnsService(prisma, {} as never, {} as never, {} as never, {} as never, notifications);
    (notifications.notify as jest.Mock).mockClear();
    const approve = svc.review('staff1', 'r1', { approve: true, shopFault: true });
    await expect(approve).rejects.toBeInstanceOf(ForbiddenException);
    await expect(approve).rejects.toThrow('chính mình');
    await expect(svc.review('staff1', 'r1', { approve: false, note: 'không hợp lệ' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(transaction).not.toHaveBeenCalled();
    expect(prisma.returnRequest.updateMany as jest.Mock).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

describe('OrderReturnsService.review — RB-02: nhân viên không duyệt trả đơn của chính mình', () => {
  function setup(staffPhone: string | null) {
    const transaction = jest.fn().mockRejectedValue(new Error('đã vào giao dịch duyệt'));
    const reversal = { reverseFinancials: jest.fn(), reversePartialReturn: jest.fn() };
    const prisma = {
      returnRequest: { findUnique: jest.fn().mockResolvedValue({ id: 'r1', orderId: 'o1', userId: 'ctv1', items: [] }), updateMany: jest.fn() },
      order: {
        findUnique: jest.fn().mockResolvedValue({ id: 'o1', userId: 'ctv1', endCustomerKey: '0901000000', shippingAddress: { phone: '0901000000' } }),
      },
      user: { findUnique: jest.fn().mockResolvedValue({ phone: staffPhone }) },
      $transaction: transaction,
    } as unknown as PrismaService;
    const loyalty = { pointsExpiresAt: jest.fn().mockResolvedValue(new Date()) };
    const svc = new OrderReturnsService(prisma, {} as never, reversal as never, loyalty as never, {} as never, notifications);
    return { svc, transaction, reversal, prisma };
  }

  it('đơn CTV đặt hộ có SĐT người nhận = SĐT nhân viên đang duyệt → 403, không vào giao dịch, không đảo tiền', async () => {
    const { svc, transaction, reversal, prisma } = setup('+84901000000');
    const run = svc.review('staff1', 'r1', { approve: true, shopFault: true }, { byStaff: true });
    await expect(run).rejects.toBeInstanceOf(ForbiddenException);
    await expect(run).rejects.toThrow('đơn của chính mình');
    expect(transaction).not.toHaveBeenCalled();
    expect(reversal.reverseFinancials).not.toHaveBeenCalled();
    expect(prisma.returnRequest.updateMany as jest.Mock).not.toHaveBeenCalled();
  });

  it('nhân viên duyệt đơn không liên quan → được đi tiếp vào giao dịch duyệt', async () => {
    const { svc, transaction } = setup('0988888888');
    await expect(svc.review('staff1', 'r1', { approve: true, shopFault: true }, { byStaff: true })).rejects.toThrow('đã vào giao dịch duyệt');
    expect(transaction).toHaveBeenCalled();
  });

  it('quản trị viên không bị chặn theo SĐT', async () => {
    const { svc, transaction } = setup('+84901000000');
    await expect(svc.review('admin1', 'r1', { approve: true, shopFault: true })).rejects.toThrow('đã vào giao dịch duyệt');
    expect(transaction).toHaveBeenCalled();
  });
});

describe('OrderReturnsService.review — duyệt trả cả đơn, lỗi đảo điểm/hoa hồng sau commit', () => {
  // Giao dịch duyệt đã commit (yêu cầu APPROVED, đơn RETURNED) nên gọi lại báo "đã xử lý": mọi việc sau commit phải chạy hết rồi mới ném.
  function setupFullApprove(over: { points?: Error; commissions?: Error } = {}) {
    const order = deliveredOrder({ pancakeOrderId: 'pk1', fulfiller: 'TUBU', fulfillerStorefront: null });
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      returnRequest: {
        findUnique: jest.fn().mockResolvedValue({ id: 'r1', orderId: 'o1', userId: 'u1', status: 'REQUESTED', refundMethod: 'BANK', bankName: 'TCB', bankAccountNo: '1234567890', items: [] }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'r1', items: [] }),
      },
      order: { findUnique: jest.fn().mockResolvedValue(null), updateMany },
      $transaction: jest.fn().mockResolvedValue({
        order,
        shares: { isFull: true, lines: [] },
        money: { to: 'BANK', amount: 300_000 },
        pointsBack: 0,
        referralNotices: [],
        commissionCutBy: [],
      }),
    } as unknown as PrismaService;
    const loyalty = {
      pointsExpiresAt: jest.fn().mockResolvedValue(new Date('2027-10-20T00:00:00Z')),
      reverseOrderPoints: over.points ? jest.fn().mockRejectedValue(over.points) : jest.fn().mockResolvedValue(0),
    };
    const affiliate = { reverseCommissionsForOrder: over.commissions ? jest.fn().mockRejectedValue(over.commissions) : jest.fn().mockResolvedValue(undefined) };
    const svc = new OrderReturnsService(prisma, {} as never, {} as never, loyalty as never, affiliate as never, notifications);
    const flag = jest.fn().mockResolvedValue(undefined);
    (svc as unknown as { flagPancakeReturn: unknown }).flagPancakeReturn = flag;
    (svc as unknown as { withContext: unknown }).withContext = jest.fn().mockResolvedValue({ id: 'r1' });
    const markerWrites = () => updateMany.mock.calls.filter(([a]) => 'reversalEffectsAt' in ((a as { data: Record<string, unknown> }).data ?? {}));
    return { svc, loyalty, affiliate, flag, markerWrites };
  }
  const events = () => (notifications.notify as jest.Mock).mock.calls.map((c) => c[1]);

  beforeEach(() => (notifications.notify as jest.Mock).mockClear());

  it('reverseOrderPoints reject thì thu hồi hoa hồng, nhắc phiếu trả Pancake, báo khách vẫn chạy đúng một lần; lỗi ném sau cùng', async () => {
    const { svc, affiliate, flag } = setupFullApprove({ points: new Error('P2024') });
    await expect(svc.review('a1', 'r1', { approve: true, shopFault: true })).rejects.toThrow('P2024');
    expect(affiliate.reverseCommissionsForOrder).toHaveBeenCalledTimes(1);
    expect(flag).toHaveBeenCalledTimes(1);
    expect(events().filter((e) => e === 'RETURN_APPROVED_DETAIL')).toHaveLength(1);
  });

  it('reverseCommissionsForOrder reject thì đảo điểm đã chạy và các bước sau vẫn chạy', async () => {
    const { svc, loyalty, flag } = setupFullApprove({ commissions: new Error('P1001') });
    await expect(svc.review('a1', 'r1', { approve: true, shopFault: true })).rejects.toThrow('P1001');
    expect(loyalty.reverseOrderPoints).toHaveBeenCalledTimes(1);
    expect(flag).toHaveBeenCalledTimes(1);
    expect(events().filter((e) => e === 'RETURN_APPROVED_DETAIL')).toHaveLength(1);
  });

  it('cả hai cùng lỗi: ném lỗi đầu tiên; không lỗi thì trả kết quả như cũ', async () => {
    const both = setupFullApprove({ points: new Error('P2024'), commissions: new Error('P1001') });
    await expect(both.svc.review('a1', 'r1', { approve: true, shopFault: true })).rejects.toThrow('P2024');
    const ok = setupFullApprove();
    await expect(ok.svc.review('a1', 'r1', { approve: true, shopFault: true })).resolves.toBeDefined();
  });

  it('Q19: trả cả đơn xong trọn vẹn ghi mốc reversalEffectsAt; đảo điểm hoặc hoa hồng lỗi thì KHÔNG ghi (cron chạy lại)', async () => {
    const ok = setupFullApprove();
    await ok.svc.review('a1', 'r1', { approve: true, shopFault: true });
    expect(ok.markerWrites()).toHaveLength(1);

    const points = setupFullApprove({ points: new Error('P2024') });
    await expect(points.svc.review('a1', 'r1', { approve: true, shopFault: true })).rejects.toThrow('P2024');
    expect(points.markerWrites()).toHaveLength(0);

    const commissions = setupFullApprove({ commissions: new Error('P1001') });
    await expect(commissions.svc.review('a1', 'r1', { approve: true, shopFault: true })).rejects.toThrow('P1001');
    expect(commissions.markerWrites()).toHaveLength(0);
  });
});

describe('OrderReturnsService.review — trả một phần cắt hoa hồng thì báo CTV', () => {
  function setupPartialApprove(
    commissionCutBy: { affiliateUserId: string; amount: number }[],
    extra: { commissionDebited?: unknown[]; commissionManual?: unknown[] } = {},
  ) {
    const order = deliveredOrder({ pancakeOrderId: 'pk1', fulfiller: 'TUBU', fulfillerStorefront: null });
    const prisma = {
      returnRequest: {
        findUnique: jest.fn().mockResolvedValue({ id: 'r1', orderId: 'o1', userId: 'u1', status: 'REQUESTED', refundMethod: 'WALLET', items: [] }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'r1', items: [] }),
      },
      order: { findUnique: jest.fn().mockResolvedValue(null), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      $transaction: jest.fn().mockResolvedValue({
        order,
        shares: { isFull: false, lines: [] },
        money: { to: 'WALLET', amount: 90_000 },
        pointsBack: 0,
        referralNotices: [],
        commissionCutBy,
        commissionDebited: extra.commissionDebited ?? [],
        commissionManual: extra.commissionManual ?? [],
      }),
    } as unknown as PrismaService;
    const loyalty = { pointsExpiresAt: jest.fn().mockResolvedValue(null), reverseOrderPoints: jest.fn() };
    const affiliate = { reverseCommissionsForOrder: jest.fn(), alertPaidCommissionOfReversedOrder: jest.fn().mockResolvedValue(undefined) };
    const svc = new OrderReturnsService(prisma, {} as never, {} as never, loyalty as never, affiliate as never, notifications);
    (svc as unknown as { flagPancakeReturn: unknown }).flagPancakeReturn = jest.fn().mockResolvedValue(undefined);
    (svc as unknown as { withContext: unknown }).withContext = jest.fn().mockResolvedValue({ id: 'r1' });
    return { svc, affiliate, order, prisma };
  }
  const reversedNotices = () => (notifications.notify as jest.Mock).mock.calls.filter((c) => c[1] === 'COMMISSION_REVERSED');

  beforeEach(() => (notifications.notify as jest.Mock).mockClear());

  it('có hoa hồng bị cắt → đúng một tin COMMISSION_REVERSED cho CTV với số đã cắt', async () => {
    const { svc, affiliate } = setupPartialApprove([{ affiliateUserId: 'ctv1', amount: 3_333 }]);
    await svc.review('a1', 'r1', { approve: true, shopFault: true });
    expect(reversedNotices()).toHaveLength(1);
    expect(reversedNotices()[0]!.slice(0, 3)).toEqual(['ctv1', 'COMMISSION_REVERSED', { amount: '3.333đ' }]);
    expect(affiliate.reverseCommissionsForOrder).not.toHaveBeenCalled();
  });

  it('không có hoa hồng bị cắt → không gửi tin COMMISSION_REVERSED', async () => {
    const { svc } = setupPartialApprove([]);
    await svc.review('a1', 'r1', { approve: true, shopFault: true });
    expect(reversedNotices()).toHaveLength(0);
  });

  it('trả một phần: đưa phần đã trừ Ví và phần không tự trừ được sang cảnh báo kế toán, mỗi yêu cầu trả một lần', async () => {
    const debited = [{ affiliateUserId: 'ctv1', amount: 3_333, balanceAfter: -1_000 }];
    const manual = [{ affiliateUserId: 'ctv1', amount: 2_000, reason: 'LEGACY_PAYOUT' }];
    const { svc, affiliate, order } = setupPartialApprove([{ affiliateUserId: 'ctv1', amount: 3_333 }], { commissionDebited: debited, commissionManual: manual });
    await svc.review('a1', 'r1', { approve: true, shopFault: true });
    expect(affiliate.alertPaidCommissionOfReversedOrder).toHaveBeenCalledTimes(1);
    expect(affiliate.alertPaidCommissionOfReversedOrder).toHaveBeenCalledWith(order.id, order.code, { returnRequestId: 'r1', debited, manual });
  });

  it('tx duyệt bị Postgres chọn làm nạn nhân deadlock (40P01): chạy lại cả tx một lần, các bước sau commit chạy đúng một lần', async () => {
    const { svc, prisma } = setupPartialApprove([{ affiliateUserId: 'ctv1', amount: 3_333 }]);
    const tx = prisma.$transaction as unknown as jest.Mock;
    const ok = await tx();
    tx.mockReset();
    tx.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Raw query failed. Code: `40P01`. Message: `deadlock detected`', { code: 'P2010', clientVersion: 'x' }));
    tx.mockResolvedValueOnce(ok);
    await expect(svc.review('a1', 'r1', { approve: true, shopFault: true })).resolves.toBeDefined();
    expect(tx).toHaveBeenCalledTimes(2);
    expect(reversedNotices()).toHaveLength(1);
  });

  it('deadlock lần hai, hoặc lỗi khác deadlock: không chạy lại thêm, ném lỗi ra', async () => {
    const deadlock = () => new Prisma.PrismaClientKnownRequestError('Transaction failed due to a write conflict or a deadlock', { code: 'P2034', clientVersion: 'x' });
    const twice = setupPartialApprove([]);
    const tx2 = twice.prisma.$transaction as unknown as jest.Mock;
    tx2.mockReset();
    tx2.mockRejectedValueOnce(deadlock()).mockRejectedValueOnce(deadlock());
    await expect(twice.svc.review('a1', 'r1', { approve: true, shopFault: true })).rejects.toThrow('deadlock');
    expect(tx2).toHaveBeenCalledTimes(2);

    const other = setupPartialApprove([]);
    const tx1 = other.prisma.$transaction as unknown as jest.Mock;
    tx1.mockReset();
    tx1.mockRejectedValueOnce(new Error('Đơn không ở trạng thái có thể trả'));
    await expect(other.svc.review('a1', 'r1', { approve: true, shopFault: true })).rejects.toThrow('Đơn không ở trạng thái');
    expect(tx1).toHaveBeenCalledTimes(1);
  });
});

describe('OrderReturnsService.listForAdmin — kèm đơn, khách, tên dòng trả', () => {
  it('ghép order + user + tên sản phẩm của từng dòng trả, chỉ 2 truy vấn phụ cho cả trang', async () => {
    const orderFindMany = jest.fn().mockResolvedValue([
      { id: 'o1', code: 'TUBU1', total: 250_000, items: [{ id: 'a', productName: 'Nước giặt', variationName: '1L', quantity: 3 }] },
    ]);
    const userFindMany = jest.fn().mockResolvedValue([{ id: 'u1', fullName: 'Lã Hoàng Long', phone: '0900000240' }]);
    const prisma = {
      returnRequest: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'r1', orderId: 'o1', userId: 'u1', reasonCode: 'DEFECTIVE', items: [{ orderItemId: 'a', quantity: 1 }] },
          { id: 'r2', orderId: 'o1', userId: 'u1', reasonCode: null, items: [] },
        ]),
        count: jest.fn().mockResolvedValue(2),
      },
      order: { findMany: orderFindMany },
      user: { findMany: userFindMany },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((arr: Promise<unknown>[]) => Promise.all(arr)),
    } as unknown as PrismaService;
    const svc = new OrderReturnsService(prisma, {} as never, {} as never, {} as never, {} as never, notifications);
    const res = (await svc.listForAdmin('REQUESTED', 1, 20, 'asc')) as {
      data: { order: { code: string } | null; user: { phone: string } | null; reasonLabel: string | null; items: { productName: string | null; orderedQuantity: number | null }[] }[];
      meta: { total: number };
    };
    expect(res.meta.total).toBe(2);
    expect(res.data[0]).toMatchObject({ order: { code: 'TUBU1' }, user: { phone: '0900000240' }, reasonLabel: 'Sản phẩm lỗi, hỏng' });
    expect(res.data[0]!.items[0]).toMatchObject({ productName: 'Nước giặt', orderedQuantity: 3 });
    expect(res.data[1]!.reasonLabel).toBeNull();
    expect(orderFindMany).toHaveBeenCalledTimes(1);
    expect(orderFindMany.mock.calls[0][0].where.id.in).toEqual(['o1']);
    expect((prisma.returnRequest.findMany as jest.Mock).mock.calls[0][0].orderBy).toEqual({ createdAt: 'asc' });
  });
});

describe('OrderReturnsService.listForAdmin — khoản hoàn thật của từng yêu cầu (R2-LIFECYCLE-6)', () => {
  it('kèm khoản RETURN theo refKey = id yêu cầu (khách có thể đã đổi sang Ví, admin có thể chưa chuyển)', async () => {
    const refundFindMany = jest.fn().mockResolvedValue([
      { refKey: 'r1', method: 'WALLET', status: 'COMPLETED', amount: 19_500, bankName: 'MB', bankAccountNo: '123456', completedAt: null },
    ]);
    const prisma = {
      returnRequest: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'r1', orderId: 'o1', userId: 'u1', reasonCode: null, items: [] },
          { id: 'r2', orderId: 'o1', userId: 'u1', reasonCode: null, items: [] },
        ]),
        count: jest.fn().mockResolvedValue(2),
      },
      order: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      orderCustomerRefund: { findMany: refundFindMany },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((arr: Promise<unknown>[]) => Promise.all(arr)),
    } as unknown as PrismaService;
    const svc = new OrderReturnsService(prisma, {} as never, {} as never, {} as never, {} as never, notifications);
    const res = (await svc.listForAdmin(undefined, 1, 20)) as { data: { refund: { method: string } | null }[] };
    expect(refundFindMany.mock.calls[0][0].where).toEqual({ kind: 'RETURN', refKey: { in: ['r1', 'r2'] } });
    expect(res.data[0]!.refund).toMatchObject({ method: 'WALLET', status: 'COMPLETED' });
    expect(res.data[1]!.refund).toBeNull();
  });
});

describe('OrderReturnsService.listForAdmin TO_RECEIVE — đúng tập thẻ "Hàng trả chờ nhận về kho" (R2-ADMINOPS-4)', () => {
  it('lọc APPROVED chưa nhận, bỏ đơn gian hàng tự giao, giữ thứ tự id của SQL', async () => {
    const queryRaw = jest
      .fn()
      .mockResolvedValue([])
      .mockResolvedValueOnce([{ id: 'r2' }, { id: 'r1' }])
      .mockResolvedValueOnce([{ n: 2 }]);
    const findMany = jest.fn().mockResolvedValue([
      { id: 'r1', orderId: 'o1', userId: 'u1', items: [] },
      { id: 'r2', orderId: 'o1', userId: 'u1', items: [] },
    ]);
    const prisma = {
      returnRequest: { findMany },
      order: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      orderCustomerRefund: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: queryRaw,
      $transaction: jest.fn((arr: Promise<unknown>[]) => Promise.all(arr)),
    } as unknown as PrismaService;
    const svc = new OrderReturnsService(prisma, {} as never, {} as never, {} as never, {} as never, notifications);
    const res = (await svc.listForAdmin('TO_RECEIVE', 1, 20)) as { data: { id: string }[]; meta: { total: number } };
    const [strings, ...values] = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    const query = Prisma.sql(strings, ...(values as Prisma.Sql[]));
    const sql = query.sql.replace(/\s+/g, ' ');
    expect(sql).toContain(`rr."status" = 'APPROVED' AND rr."receivedAt" IS NULL`);
    // Yêu cầu cũ trước P5 (đã cộng kho lúc duyệt) không có dòng hàng: không có gì để nhận về.
    expect(sql).toContain(`EXISTS (SELECT 1 FROM "return_request_items" i WHERE i."returnRequestId" = rr."id")`);
    expect(sql).toContain(`NOT EXISTS (SELECT 1 FROM "orders" o WHERE o."id" = rr."orderId" AND o."fulfiller" = 'MERCHANT')`);
    expect(sql).toContain(`ORDER BY rr."createdAt" ASC, rr."id" ASC OFFSET ? LIMIT ?`);
    expect(query.values).toEqual([0, 20]);
    expect(findMany.mock.calls[0][0].where).toEqual({ id: { in: ['r2', 'r1'] } });
    expect(res.data.map((r) => r.id)).toEqual(['r2', 'r1']);
    expect(res.meta.total).toBe(2);
  });
});

describe('refundNote — khách được báo số tiền và nơi nhận (D2)', () => {
  it('Ví, ngân hàng (che số tài khoản), điểm, không có tiền', () => {
    expect(refundNote({ amount: 114_000, to: 'WALLET' }, null)).toBe(' Đã hoàn 114.000đ vào Ví Tubu.');
    expect(refundNote({ amount: 60_000, to: 'BANK' }, { bankName: 'Techcombank', bankAccountNo: '190312345678' })).toBe(
      ' Tubu Tree sẽ chuyển khoản 60.000đ về Techcombank ••• 5678 trong 7 ngày làm việc, không mất phí.',
    );
    expect(refundNote({ amount: 60_000, to: 'BANK' }, null, 0, true)).toBe(
      ' Tubu Tree sẽ chuyển khoản 60.000đ về tài khoản của bạn trong 7 ngày làm việc kể từ khi nhận lại và kiểm tra hàng, không mất phí.',
    );
    expect(refundNote(null, null, 18)).toBe(' Đã hoàn 18 Điểm Xanh.');
    expect(refundNote(null, null, 7000)).toBe(' Đã hoàn 7.000 Điểm Xanh.');
    expect(refundNote(null, null)).toBe('');
  });
});

describe('OrderReturnsService — hàng trả của đơn gian hàng tự giao về gian hàng, không về kho Tubu (D3 × D4)', () => {
  const approved = { id: 'r1', orderId: 'o1', userId: 'u1', status: 'APPROVED', receivedAt: null, items: [{ orderItemId: 'a', quantity: 1 }] };
  function receiveHarness(order: Record<string, unknown>) {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const restockReturnedItems = jest.fn().mockResolvedValue(1);
    const tx = {
      returnRequest: { updateMany, findMany: jest.fn().mockResolvedValue([]) },
      returnRequestItem: { findMany: jest.fn().mockResolvedValue(approved.items) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      order: { findUniqueOrThrow: jest.fn().mockResolvedValue(deliveredOrder()) },
    };
    const prisma = {
      returnRequest: {
        findUnique: jest.fn().mockResolvedValue(approved),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ ...approved, receivedAt: new Date() }),
        findMany: jest.fn().mockResolvedValue([
          {
            ...approved,
            receivedAt: new Date(),
            createdAt: new Date(),
            reviewedAt: new Date(),
            reasonCode: 'DEFECTIVE',
            reason: 'Hỏng',
            fullReturn: false,
            shopFault: true,
            bankName: 'VCB',
            bankAccountNo: '0123456789',
            bankAccountName: 'NGUYEN VAN A',
          },
        ]),
      },
      order: {
        findUnique: jest.fn().mockResolvedValue(order),
        findMany: jest.fn().mockResolvedValue([{ id: 'o1', code: 'TUBU1', items: [{ id: 'a', productName: 'Bưởi', variationName: '1kg', quantity: 3 }] }]),
      },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
    const svc = new OrderReturnsService(
      prisma,
      {} as never,
      { restockReturnedItems } as unknown as OrderReversalService,
      {} as never,
      {} as never,
      notifications,
    );
    jest.spyOn(svc as unknown as { withContext: (r: unknown) => unknown }, 'withContext').mockImplementation(async (r) => r);
    return { svc, prisma, updateMany, restockReturnedItems };
  }
  const merchantOrder = {
    code: 'TUBU1',
    fulfiller: 'MERCHANT',
    fulfillerStorefront: { ownerUserId: 'shop-owner', type: 'MERCHANT', title: 'Vườn Bà Năm' },
  };

  it('admin bấm "đã nhận hàng" cho đơn gian hàng → 400 chỉ đường về Cổng người bán, không lật, không cộng kho Tubu', async () => {
    const h = receiveHarness(merchantOrder);
    await expect(h.svc.markReceived('admin1', 'r1')).rejects.toThrow('gian hàng Vườn Bà Năm');
    expect(h.updateMany).not.toHaveBeenCalled();
    expect(h.restockReturnedItems).not.toHaveBeenCalled();
  });

  it('AUTHZ-1: người gửi yêu cầu không tự bấm "đã nhận hàng" cho yêu cầu của mình, không lật, không cộng kho', async () => {
    const h = receiveHarness({ code: 'TUBU1', fulfiller: 'TUBU', fulfillerStorefront: null });
    await expect(h.svc.markReceived('u1', 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.updateMany).not.toHaveBeenCalled();
    expect(h.restockReturnedItems).not.toHaveBeenCalled();
  });

  it('chủ gian hàng tự mua hàng của gian hàng mình vẫn xác nhận được nhận hàng trả (tiền đã do người khác duyệt, kho là của họ)', async () => {
    const own = { ...merchantOrder, fulfillerStorefront: { ...(merchantOrder.fulfillerStorefront as object), ownerUserId: 'u1' } };
    const h = receiveHarness(own);
    await h.svc.markReceivedByMerchant('u1', 'r1');
    expect(h.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ receivedBy: 'u1' }) }));
    expect(h.restockReturnedItems).toHaveBeenCalledTimes(1);
  });

  it('chủ gian hàng xác nhận nhận hàng → lật receivedBy = chủ gian hàng và cộng kho sản phẩm của gian hàng', async () => {
    const h = receiveHarness(merchantOrder);
    await h.svc.markReceivedByMerchant('shop-owner', 'r1');
    expect(h.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'r1', status: 'APPROVED', receivedAt: null }, data: expect.objectContaining({ receivedBy: 'shop-owner' }) }),
    );
    expect(h.restockReturnedItems).toHaveBeenCalledTimes(1);
  });

  it('R5-PARTNER-6: phản hồi "đã nhận hàng" của gian hàng là dòng hàng trả về, không mang tài khoản người mua hay tài khoản nhận hoàn', async () => {
    const h = receiveHarness(merchantOrder);
    const res = await h.svc.markReceivedByMerchant('shop-owner', 'r1');
    expect(res).toMatchObject({ id: 'r1', orderCode: 'TUBU1', lines: [{ productName: 'Bưởi', quantity: 1 }] });
    expect(res.receivedAt).toBeInstanceOf(Date);
    const json = JSON.stringify(res);
    for (const leaked of ['0123456789', 'NGUYEN VAN A', 'VCB', 'u1']) expect(json).not.toContain(`"${leaked}"`);
    expect(res).not.toHaveProperty('userId');
    expect(res).not.toHaveProperty('user');
    expect(res).not.toHaveProperty('bankAccountNo');
  });

  it('gian hàng khác, hoặc đơn kho Tubu → 404, không lật', async () => {
    const other = receiveHarness(merchantOrder);
    await expect(other.svc.markReceivedByMerchant('stranger', 'r1')).rejects.toThrow('gian hàng bạn');
    expect(other.updateMany).not.toHaveBeenCalled();
    const tubu = receiveHarness({ code: 'TUBU1', fulfiller: 'TUBU', fulfillerStorefront: null });
    await expect(tubu.svc.markReceivedByMerchant('shop-owner', 'r1')).rejects.toThrow('gian hàng bạn');
    expect(tubu.updateMany).not.toHaveBeenCalled();
  });

  it('đơn kho Tubu: admin vẫn nhận hàng về kho như cũ', async () => {
    const h = receiveHarness({ code: 'TUBU1', fulfiller: 'TUBU', fulfillerStorefront: null });
    await h.svc.markReceived('admin1', 'r1');
    expect(h.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ receivedBy: 'admin1' }) }));
    expect(h.restockReturnedItems).toHaveBeenCalledTimes(1);
  });

  it('nhận hàng về xong → gỡ việc "Pancake đã nhận phiếu hoàn một phần" khi không còn yêu cầu nào chờ nhận (R3-MONEY-2)', async () => {
    const h = receiveHarness({ code: 'TUBU1', fulfiller: 'TUBU', fulfillerStorefront: null });
    await h.svc.markReceived('admin1', 'r1');
    const raw = (h.prisma.$executeRaw as unknown as jest.Mock).mock.calls;
    expect(raw).toHaveLength(1);
    const [strings, ...parts] = raw[0] as [TemplateStringsArray, ...unknown[]];
    const q = Prisma.sql(strings, ...(parts as Prisma.Sql[]));
    expect(q.sql).toMatch(/SET "pancakeAttention" = NULLIF\(array_to_string\(ARRAY\([\s\S]*starts_with\(part, s\.p\)[\s\S]*NOT EXISTS[\s\S]*"receivedAt" IS NULL/);
    expect(q.values).toContain('Pancake đã nhận phiếu hoàn một phần — đã hoàn trên Tubu');
    // W44: phần kiểm tiền sau khi khách sửa địa chỉ, dòng chờ Kế toán và lời nhắc lệch tiền ở lại (câu chỉ giữ các phần mang tiền tố đó).
    expect(q.values).toContainEqual([...STICKY_ATTENTION_PREFIXES, ATTENTION_TOTAL_MISMATCH]);
    expect(STICKY_ATTENTION_PREFIXES).toContain(ATTENTION_CUSTOMER_EDIT_MONEY_CHECK);
  });

  it('listForMerchant: chỉ đơn của gian hàng mình, không lộ tài khoản ngân hàng nhận hoàn của khách', async () => {
    const prisma = {
      storefront: { findFirst: jest.fn().mockResolvedValue({ id: 'sf1', type: 'MERCHANT', isPartner: false }) },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'r1' }])
        .mockResolvedValueOnce([{ id: 'r1', idx: 0, hash: null, url: 'https://cdn.test/r1-a.jpg' }]),
      returnRequest: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'r1',
            orderId: 'o1',
            status: 'APPROVED',
            createdAt: new Date(),
            reviewedAt: new Date(),
            receivedAt: null,
            reasonCode: 'DEFECTIVE',
            reason: 'Hỏng',
            fullReturn: false,
            shopFault: true,
            bankName: 'VCB',
            bankAccountNo: '0123456789',
            bankAccountName: 'NGUYEN VAN A',
            items: [{ orderItemId: 'a', quantity: 2 }],
          },
        ]),
      },
      order: { findMany: jest.fn().mockResolvedValue([{ id: 'o1', code: 'TUBU1', items: [{ id: 'a', productName: 'Bưởi', variationName: '1kg', quantity: 3 }] }]) },
    } as unknown as PrismaService;
    const svc = new OrderReturnsService(prisma, {} as never, {} as never, {} as never, {} as never, notifications);
    const rows = await svc.listForMerchant('shop-owner');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      orderCode: 'TUBU1',
      reasonLabel: 'Sản phẩm lỗi, hỏng',
      lines: [{ productName: 'Bưởi', quantity: 2 }],
      images: ['https://cdn.test/r1-a.jpg'],
    });
    expect(JSON.stringify(rows)).not.toContain('0123456789');
    expect(JSON.stringify(rows)).not.toContain('NGUYEN VAN A');
    expect((prisma.$queryRaw as jest.Mock).mock.calls[0].slice(1)).toContain('sf1');
  });

  it('listForMerchant: gian hàng đã tắt cờ chưa từng có phiếu → 403; đối tác hiện hành không hỏi bảng phiếu', async () => {
    const off = { storefront: { findFirst: jest.fn().mockResolvedValue({ id: 'sf1', type: 'CTV', isPartner: false }) }, merchantPayout: { count: jest.fn().mockResolvedValue(0) } } as unknown as PrismaService;
    await expect(new OrderReturnsService(off, {} as never, {} as never, {} as never, {} as never, notifications).listForMerchant('u1')).rejects.toThrow('gian hàng đối tác');
    const on = {
      storefront: { findFirst: jest.fn().mockResolvedValue({ id: 'sf1', type: 'CTV', isPartner: true }) },
      merchantPayout: { count: jest.fn() },
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    await new OrderReturnsService(on, {} as never, {} as never, {} as never, {} as never, notifications).listForMerchant('u1');
    expect((on as unknown as { merchantPayout: { count: jest.Mock } }).merchantPayout.count).not.toHaveBeenCalled();
  });

  it('listForMerchant: gian hàng đã tắt cờ có phiếu (kể cả chỉ hàng giao hộ, không dòng SALE) → [] thay vì 403, lọc theo dòng SALE', async () => {
    const off = {
      storefront: { findFirst: jest.fn().mockResolvedValue({ id: 'sf1', type: 'CTV', isPartner: false }) },
      merchantPayout: { count: jest.fn().mockResolvedValue(1) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    await expect(new OrderReturnsService(off, {} as never, {} as never, {} as never, {} as never, notifications).listForMerchant('u1')).resolves.toEqual([]);
    expect(JSON.stringify((off.$queryRaw as jest.Mock).mock.calls[0])).toContain("'SALE'");
  });

  it('listForMerchant: tài khoản không có gian hàng tự giao → 403', async () => {
    const prisma = { storefront: { findFirst: jest.fn().mockResolvedValue(null) } } as unknown as PrismaService;
    const svc = new OrderReturnsService(prisma, {} as never, {} as never, {} as never, {} as never, notifications);
    await expect(svc.listForMerchant('u1')).rejects.toThrow('gian hàng đối tác');
  });
});
