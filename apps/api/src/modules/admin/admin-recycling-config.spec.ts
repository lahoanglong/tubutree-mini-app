import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { REDACTED } from './config-redaction';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { AffiliateService } from '../affiliate/affiliate.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { OrderReversalService } from '../orders/order-reversal.service';
import type { OrderStatusService } from '../orders/order-status.service';
import type { RbacService } from '../staff/rbac/rbac.service';
import type { GomdonOrderService } from '../integrations/gomdon/gomdon-order.service';
import type { GomdonClient } from '../integrations/gomdon/gomdon.client';

/**
 * AdminService — phần thu gom tái chế (Gomdon) + cấu hình có che bí mật. Các dependency không liên quan
 * (loyalty/affiliate/orderStatus…) để rỗng: những hàm dưới đây không chạm tới chúng.
 */
function mkAdmin(
  prisma: Record<string, unknown>,
  deps: { gomdonOrder?: Partial<GomdonOrderService>; gomdonClient?: Partial<GomdonClient>; config?: Partial<SystemConfigService> } = {},
) {
  return new AdminService(
    prisma as unknown as PrismaService,
    (deps.config ?? { get: async (_key: string, fallback: unknown) => fallback }) as SystemConfigService,
    {} as LoyaltyService,
    {} as AffiliateService,
    {} as NotificationsService,
    {} as OrderReversalService,
    {} as OrderStatusService,
    {} as RbacService,
    (deps.gomdonOrder ?? {}) as GomdonOrderService,
    (deps.gomdonClient ?? {}) as GomdonClient,
  );
}

function listOrdersPrisma() {
  const findMany = jest.fn().mockResolvedValue([]);
  const count = jest.fn().mockResolvedValue(0);
  const prisma = {
    order: { findMany, count },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn().mockImplementation((arr: Promise<unknown>[]) => Promise.all(arr)),
  };
  return { prisma, findMany, count };
}

describe('AdminService.listOrders — bộ lọc "Cần xử lý thu gom"', () => {
  it('recycling=attention → chỉ đơn có thu gom VÀ (vận đơn lỗi khi đơn còn mở HOẶC huỷ vận đơn lỗi)', async () => {
    const { prisma, findMany, count } = listOrdersPrisma();
    await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, 'attention');
    const where = findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      hasRecyclingPickup: true,
      OR: [
        {
          // Chưa có vận đơn tự động: hết là việc cần làm khi hàng đã rời kho hoặc kho đã giao bằng hãng khác.
          gomdonStatus: { in: ['FAILED', 'NEEDS_MANUAL_CHECK', 'NOT_CONFIGURED'] },
          status: { notIn: ['SHIPPING', 'DELIVERED', 'CANCELLED', 'RETURNED'] },
          OR: [{ shippingCode: null }, { shippingPartner: 'BestExpress' }],
        },
        // Hàng hoàn/mất: vẫn là việc khi đơn đã chốt giao (điểm đã cộng, hoa hồng đã khoá).
        {
          gomdonStatus: { in: ['6', '8', '9', '12'] },
          status: { notIn: ['CANCELLED', 'RETURNED'] },
        },
        {
          gomdonStatus: { in: ['2', '10', '11'] },
          status: { notIn: ['DELIVERED', 'CANCELLED', 'RETURNED'] },
        },
        // Huỷ vận đơn lỗi: luôn giữ — trừ khi admin đã bấm "Đã xử lý tay".
        {
          gomdonCancelStatus: { in: ['FAILED', 'TOO_LATE'] },
          OR: [{ gomdonStatus: null }, { gomdonStatus: { not: 'MANUAL_HANDLED' } }],
        },
        // UAT GOMDON-2: còn báo động Gomdon chưa ai xử lý (giao trùng vận đơn…) dù trạng thái vận đơn trông bình thường.
        { gomdonAlerts: { some: { resolvedAt: null } } },
      ],
    });
    // count dùng CÙNG điều kiện — số trên badge khớp danh sách.
    expect(count).toHaveBeenCalledWith({ where });
  });

  it('recycling=all → mọi đơn có chọn thu gom', async () => {
    const { prisma, findMany } = listOrdersPrisma();
    await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, 'all');
    expect(findMany.mock.calls[0][0].where).toEqual({ hasRecyclingPickup: true });
  });

  it('kết hợp status + search + recycling bằng AND (OR của search không đè OR của bộ lọc)', async () => {
    const { prisma, findMany } = listOrdersPrisma();
    await mkAdmin(prisma).listOrders(1, 20, 'CONFIRMED', 'TB-1', 'attention');
    const where = findMany.mock.calls[0][0].where;
    expect(where.AND).toHaveLength(3);
    expect(where.AND[0]).toEqual({ status: 'CONFIRMED' });
    expect(where.AND[1].OR).toEqual(
      expect.arrayContaining([{ gomdonPartnerCode: { contains: 'TB-1', mode: 'insensitive' } }]),
    );
    expect(where.AND[2].hasRecyclingPickup).toBe(true);
  });

  // Nút "Xác nhận đã nhận chuyển khoản" (POST /admin/dealer-orders/:id/confirm-payment) chỉ dành cho đơn đại
  // lý TRẢ TRƯỚC; đơn "Ghi công nợ" cũng BANK_TRANSFER + UNPAID (+ CONFIRMED) nên FE không tự phân biệt được —
  // BE gắn cờ theo dòng ghi nợ refType=ORDER (đúng điều kiện confirmDealerOrderPayment dùng để từ chối).
  it('đơn DEALER kèm dealerOnCredit theo dòng ghi nợ refType=ORDER; đơn lẻ không bị gắn cờ', async () => {
    const { prisma, findMany } = listOrdersPrisma();
    findMany.mockResolvedValue([
      { id: 'd1', type: 'DEALER', paymentStatus: 'UNPAID' },
      { id: 'd2', type: 'DEALER', paymentStatus: 'UNPAID' },
      { id: 'r1', type: 'RETAIL', paymentStatus: 'UNPAID' },
    ]);
    const ledgerFindMany = jest.fn().mockResolvedValue([{ refId: 'd1' }]);
    const res = await mkAdmin({ ...prisma, dealerCreditLedger: { findMany: ledgerFindMany } }).listOrders(1, 20);
    expect(ledgerFindMany).toHaveBeenCalledWith({
      where: { refType: 'ORDER', refId: { in: ['d1', 'd2'] } },
      select: { refId: true },
    });
    expect(res.data).toMatchObject([
      { id: 'd1', type: 'DEALER', paymentStatus: 'UNPAID', dealerOnCredit: true },
      { id: 'd2', type: 'DEALER', paymentStatus: 'UNPAID', dealerOnCredit: false },
      { id: 'r1', type: 'RETAIL', paymentStatus: 'UNPAID' },
    ]);
    expect(res.data[2]).not.toHaveProperty('dealerOnCredit');
  });

  it('trang không có đơn DEALER → không truy vấn sổ công nợ', async () => {
    const { prisma, findMany } = listOrdersPrisma();
    findMany.mockResolvedValue([{ id: 'r1', type: 'RETAIL' }]);
    const ledgerFindMany = jest.fn();
    await mkAdmin({ ...prisma, dealerCreditLedger: { findMany: ledgerFindMany } }).listOrders(1, 20);
    expect(ledgerFindMany).not.toHaveBeenCalled();
  });

  it('dùng include (không select) → trả đủ cột thu gom (hasRecyclingPickup, gomdonStatus, deliveredAt…)', async () => {
    const { prisma, findMany } = listOrdersPrisma();
    await mkAdmin(prisma).listOrders(1, 20);
    const args = findMany.mock.calls[0][0];
    expect(args.select).toBeUndefined();
    expect(args.include).toEqual(expect.objectContaining({ items: true }));
    expect(args.where).toEqual({});
  });

  it('UAT GOMDON-2: kèm báo động Gomdon đang mở của từng đơn (web admin hiện ở chi tiết đơn)', async () => {
    const { prisma, findMany } = listOrdersPrisma();
    await mkAdmin(prisma).listOrders(1, 20);
    expect(findMany.mock.calls[0][0].include.gomdonAlerts).toEqual({
      where: { resolvedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, message: true, createdAt: true },
    });
  });
});

describe('AdminService.retryGomdonPush / cancelGomdonWaybill — gọi thẳng GomdonOrderService, lỗi đi nguyên văn', () => {
  const order = { id: 'o1', code: 'TB-9', gomdonStatus: 'NEEDS_MANUAL_CHECK', gomdonPartnerCode: null };

  function gomdonDeps() {
    const retryPush = jest.fn().mockResolvedValue({ queued: true, message: 'Đã xếp hàng tạo vận đơn Gomdon.' });
    const cancelWaybill = jest.fn().mockResolvedValue({ result: 'CANCELLED', message: 'Đã huỷ vận đơn X.' });
    return { gomdonOrder: { retryPush, cancelWaybill } as Partial<GomdonOrderService>, retryPush, cancelWaybill };
  }

  it('tìm đơn theo id HOẶC mã, truyền confirmedNoWaybill=true xuống service và trả kết quả của service', async () => {
    const findFirst = jest.fn().mockResolvedValue(order);
    const { gomdonOrder, retryPush } = gomdonDeps();
    const res = await mkAdmin({ order: { findFirst } }, { gomdonOrder }).retryGomdonPush('admin-1', 'TB-9', true);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { OR: [{ id: 'TB-9' }, { code: 'TB-9' }] } }));
    expect(retryPush).toHaveBeenCalledWith('o1', { confirmedNoWaybill: true });
    expect(res).toEqual({ queued: true, message: 'Đã xếp hàng tạo vận đơn Gomdon.' });
  });

  it('không gửi xác nhận → confirmedNoWaybill=false (service tự từ chối NEEDS_MANUAL_CHECK)', async () => {
    const { gomdonOrder, retryPush } = gomdonDeps();
    await mkAdmin({ order: { findFirst: jest.fn().mockResolvedValue(order) } }, { gomdonOrder }).retryGomdonPush('admin-1', 'o1');
    expect(retryPush).toHaveBeenCalledWith('o1', { confirmedNoWaybill: false });
  });

  it('lỗi của service (BadRequest kèm lý do) được ném lại NGUYÊN VẸN', async () => {
    const { gomdonOrder, retryPush } = gomdonDeps();
    const err = new BadRequestException('Chưa rõ Gomdon đã tạo vận đơn chưa — tra Gomdon theo mã đơn TB-9 và xác nhận KHÔNG có vận đơn trước khi tạo lại.');
    retryPush.mockRejectedValueOnce(err);
    await expect(
      mkAdmin({ order: { findFirst: jest.fn().mockResolvedValue(order) } }, { gomdonOrder }).retryGomdonPush('admin-1', 'o1'),
    ).rejects.toBe(err);
  });

  it('đơn không tồn tại → NotFound, KHÔNG gọi Gomdon', async () => {
    const { gomdonOrder, retryPush, cancelWaybill } = gomdonDeps();
    const admin = mkAdmin({ order: { findFirst: jest.fn().mockResolvedValue(null) } }, { gomdonOrder });
    await expect(admin.retryGomdonPush('admin-1', 'x')).rejects.toBeInstanceOf(NotFoundException);
    await expect(admin.cancelGomdonWaybill('admin-1', 'x')).rejects.toBeInstanceOf(NotFoundException);
    expect(retryPush).not.toHaveBeenCalled();
    expect(cancelWaybill).not.toHaveBeenCalled();
  });

  it('cancelGomdonWaybill gọi service theo id thật và trả kết quả; lỗi đi nguyên văn', async () => {
    const { gomdonOrder, cancelWaybill } = gomdonDeps();
    const admin = mkAdmin(
      { order: { findFirst: jest.fn().mockResolvedValue({ ...order, gomdonPartnerCode: 'BE1' }) } },
      { gomdonOrder },
    );
    await expect(admin.cancelGomdonWaybill('admin-1', 'TB-9')).resolves.toEqual({ result: 'CANCELLED', message: 'Đã huỷ vận đơn X.' });
    expect(cancelWaybill).toHaveBeenCalledWith('o1');
    const err = new BadRequestException('Bưu tá đã lấy hàng (Đã lấy hàng) — không huỷ qua API được, liên hệ Gomdon/BestExpress.');
    cancelWaybill.mockRejectedValueOnce(err);
    await expect(admin.cancelGomdonWaybill('admin-1', 'TB-9')).rejects.toBe(err);
  });
});

describe('AdminService.markGomdonHandled — "Đã xử lý tay"', () => {
  const order = { id: 'o1', code: 'TB-9', status: 'CONFIRMED', gomdonStatus: 'FAILED', gomdonPartnerCode: null };
  const ok = { result: 'MANUAL_HANDLED' as const, previousStatus: 'FAILED', message: 'Đã đánh dấu "Đã xử lý tay".' };

  it('ghi một dòng lịch sử đơn cùng trạng thái, kèm trạng thái vận đơn trước và ghi chú của admin', async () => {
    const history = jest.fn().mockResolvedValue({});
    const admin = mkAdmin(
      { order: { findFirst: jest.fn().mockResolvedValue(order) }, orderStatusHistory: { create: history } },
      { gomdonOrder: { markHandled: jest.fn().mockResolvedValue(ok) } as Partial<GomdonOrderService> },
    );
    await admin.markGomdonHandled('admin-1', 'TB-9', '  đã tạo vận đơn GHN tay  ');
    expect(history).toHaveBeenCalledWith({
      data: {
        orderId: 'o1',
        fromStatus: 'CONFIRMED',
        toStatus: 'CONFIRMED',
        actorType: 'ADMIN',
        actorId: 'admin-1',
        note: 'Đã xử lý việc thu gom: FAILED — đã tạo vận đơn GHN tay',
      },
    });
  });

  it('đơn RETURNED chưa có mốc đảo sau huỷ/trả: vẫn đánh dấu đã xử lý và vẫn ghi dòng lịch sử cùng trạng thái (resync không còn nhầm dòng đó là dòng đóng đơn)', async () => {
    const history = jest.fn().mockResolvedValue({});
    const markHandled = jest.fn().mockResolvedValue(ok);
    const admin = mkAdmin(
      { order: { findFirst: jest.fn().mockResolvedValue({ ...order, status: 'RETURNED', reversalEffectsAt: null }) }, orderStatusHistory: { create: history } },
      { gomdonOrder: { markHandled } as Partial<GomdonOrderService> },
    );
    jest.spyOn((admin as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
    await expect(admin.markGomdonHandled('admin-1', 'TB-9')).resolves.toEqual(ok);
    expect(markHandled).toHaveBeenCalled();
    expect(history).toHaveBeenCalledWith({ data: expect.objectContaining({ orderId: 'o1', fromStatus: 'RETURNED', toStatus: 'RETURNED', actorType: 'ADMIN' }) });
  });

  it('service từ chối thì không ghi lịch sử', async () => {
    const history = jest.fn();
    const admin = mkAdmin(
      { order: { findFirst: jest.fn().mockResolvedValue(order) }, orderStatusHistory: { create: history } },
      { gomdonOrder: { markHandled: jest.fn().mockRejectedValue(new BadRequestException('x')) } as Partial<GomdonOrderService> },
    );
    await expect(admin.markGomdonHandled('admin-1', 'TB-9')).rejects.toBeInstanceOf(BadRequestException);
    expect(history).not.toHaveBeenCalled();
  });

  it('tìm đơn theo id HOẶC mã, gọi GomdonOrderService.markHandled theo id thật, ghi vết admin + ghi chú, trả kết quả', async () => {
    const markHandled = jest.fn().mockResolvedValue(ok);
    const findFirst = jest.fn().mockResolvedValue(order);
    const admin = mkAdmin({ order: { findFirst }, orderStatusHistory: { create: jest.fn().mockResolvedValue({}) } }, { gomdonOrder: { markHandled } as Partial<GomdonOrderService> });
    const warn = jest.spyOn((admin as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
    await expect(admin.markGomdonHandled('admin-1', 'TB-9', '  đã tạo vận đơn GHN tay  ')).resolves.toEqual(ok);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { OR: [{ id: 'TB-9' }, { code: 'TB-9' }] } }));
    expect(markHandled).toHaveBeenCalledWith('o1', 'admin-1');
    const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('admin-1');
    expect(logged).toContain('TB-9');
    expect(logged).toContain('đã tạo vận đơn GHN tay');
  });

  it('lỗi của service (vd trạng thái không cho phép) đi NGUYÊN VẸN; đơn không tồn tại → NotFound, không gọi service', async () => {
    const err = new BadRequestException('Vận đơn thu gom đang ở trạng thái "Tạo đơn thành công" — không cần đánh dấu xử lý tay.');
    const markHandled = jest.fn().mockRejectedValueOnce(err);
    const admin = mkAdmin({ order: { findFirst: jest.fn().mockResolvedValue(order) } }, { gomdonOrder: { markHandled } as Partial<GomdonOrderService> });
    await expect(admin.markGomdonHandled('admin-1', 'o1')).rejects.toBe(err);

    const markHandled2 = jest.fn();
    const missing = mkAdmin({ order: { findFirst: jest.fn().mockResolvedValue(null) } }, { gomdonOrder: { markHandled: markHandled2 } as Partial<GomdonOrderService> });
    await expect(missing.markGomdonHandled('admin-1', 'x')).rejects.toBeInstanceOf(NotFoundException);
    expect(markHandled2).not.toHaveBeenCalled();
  });
});

describe('AdminService.gomdonStatus — chỉ trả boolean, không lộ tài khoản', () => {
  it('đủ base URL + tài khoản + công tắc bật → configured/recyclingEnabled true; kết quả không chứa phone/password', async () => {
    const res = await mkAdmin(
      {},
      {
        gomdonClient: {
          getConfig: jest.fn().mockResolvedValue({
            baseUrl: 'https://g',
            phone: '0900111222',
            password: 'pw-secret',
            defaultWarehouse: {},
            defaultWeightFallback: 500,
          }),
          getHealth: jest.fn(),
        },
        gomdonOrder: { isRecyclingEnabled: jest.fn().mockResolvedValue(true) },
        config: { get: jest.fn().mockResolvedValue(true) as SystemConfigService['get'] },
      },
    ).gomdonStatus();
    expect(res).toEqual(
      expect.objectContaining({ baseUrlSet: true, credentialsSet: true, configured: true, recyclingToggle: true, recyclingEnabled: true }),
    );
    expect(JSON.stringify(res)).not.toContain('pw-secret');
    expect(JSON.stringify(res)).not.toContain('0900111222');
  });

  it('công tắc bật nhưng thiếu tài khoản env → recyclingToggle true, configured false', async () => {
    const res = await mkAdmin(
      {},
      {
        gomdonClient: { getConfig: jest.fn().mockResolvedValue({ baseUrl: '', phone: '', password: '' }), getHealth: jest.fn() },
        gomdonOrder: { isRecyclingEnabled: jest.fn().mockResolvedValue(false) },
        config: { get: jest.fn().mockResolvedValue(true) as SystemConfigService['get'] },
      },
    ).gomdonStatus();
    expect(res).toEqual(expect.objectContaining({ configured: false, credentialsSet: false, recyclingToggle: true, recyclingEnabled: false }));
  });
});

describe('AdminService.gomdonStatus — pickupVisible là cổng thật của khách', () => {
  const statusWith = (flags: Record<string, unknown>, gomdonEnabled: boolean) =>
    mkAdmin(
      {},
      {
        gomdonClient: { getConfig: jest.fn().mockResolvedValue({ baseUrl: 'https://g', phone: '0900111222', password: 'pw' }), getHealth: jest.fn() },
        gomdonOrder: { isRecyclingEnabled: jest.fn().mockResolvedValue(gomdonEnabled) },
        config: { get: jest.fn(async (key: string, fallback?: unknown) => (key in flags ? flags[key] : fallback)) as SystemConfigService['get'] },
      },
    ).gomdonStatus();

  it('công tắc Gomdon bật mà waste.enabled và waste.lane_pickup_enabled mặc định tắt: recyclingEnabled true, pickupVisible false', async () => {
    const res = await statusWith({ 'shipping.gomdon.recycling_enabled': true }, true);
    expect(res).toEqual(expect.objectContaining({ recyclingEnabled: true, pickupVisible: false }));
  });

  it('thiếu một trong ba điều kiện thì pickupVisible false', async () => {
    expect((await statusWith({ 'waste.enabled': true, 'waste.lane_pickup_enabled': false }, true)).pickupVisible).toBe(false);
    expect((await statusWith({ 'waste.enabled': false, 'waste.lane_pickup_enabled': true }, true)).pickupVisible).toBe(false);
    expect((await statusWith({ 'waste.enabled': true, 'waste.lane_pickup_enabled': true }, false)).pickupVisible).toBe(false);
  });

  it('chương trình, đường Thu kèm đơn và Gomdon cùng bật: pickupVisible true', async () => {
    expect((await statusWith({ 'waste.enabled': true, 'waste.lane_pickup_enabled': true }, true)).pickupVisible).toBe(true);
  });
});

describe('AdminService.getConfig / setConfig — che bí mật khi đọc, không ghi đè bí mật bằng chuỗi che', () => {
  it('GET không category: che password/secret/token đệ quy trong value và cả khoá bí mật', async () => {
    const prisma = {
      systemConfig: {
        findMany: jest.fn().mockResolvedValue([
          {
            key: 'shipping.gomdon.config',
            value: { phone: '0900', password: 'real-pw', defaultWarehouse: { name: 'Kho', apiToken: 'tok-1' }, defaultWeightFallback: 500 },
            category: 'shipping',
            description: null,
          },
          { key: 'zalo.oa_secret', value: 'shh', category: 'zalo', description: null },
          { key: 'shipping.free_threshold', value: 200000, category: 'shipping', description: null },
        ]),
      },
    };
    const rows = (await mkAdmin(prisma).getConfig()) as { key: string; value: unknown }[];
    const json = JSON.stringify(rows);
    expect(json).not.toContain('real-pw');
    expect(json).not.toContain('tok-1');
    expect(json).not.toContain('shh');
    expect(rows[0]!.value).toEqual({
      phone: '0900',
      password: REDACTED,
      defaultWarehouse: { name: 'Kho', apiToken: REDACTED },
      defaultWeightFallback: 500,
    });
    expect(rows[2]!.value).toBe(200000);
  });

  it('GET không category: gắn deprecated cho khoá chết để tab Cấu hình hiện nhãn "Không dùng" (C-054)', async () => {
    const prisma = {
      systemConfig: {
        findMany: jest.fn().mockResolvedValue([
          { key: 'payment.cod_max_amount', value: 5000000, category: 'payment', description: null },
          { key: 'voucher.welcome_amount', value: 30000, category: 'voucher', description: null },
        ]),
      },
    };
    const rows = (await mkAdmin(prisma).getConfig()) as { key: string; deprecated?: boolean }[];
    expect(rows.map((r) => [r.key, r.deprecated])).toEqual([
      ['payment.cod_max_amount', true],
      ['voucher.welcome_amount', false],
    ]);
  });

  it('GET theo category cũng che', async () => {
    const out = await mkAdmin(
      {},
      { config: { getByCategory: jest.fn().mockResolvedValue({ 'shipping.gomdon.config': { password: 'real-pw' } }) } },
    ).getConfig('shipping');
    expect(out).toEqual({ 'shipping.gomdon.config': { password: REDACTED } });
  });

  it('PUT gửi lại chuỗi che → ghi GIÁ TRỊ THẬT từ DB; phản hồi vẫn che', async () => {
    const set = jest.fn().mockResolvedValue(undefined);
    const prisma = {
      systemConfig: { findUnique: jest.fn().mockResolvedValue({ value: { password: 'real-pw', defaultWeightFallback: 500 } }) },
    };
    const res = await mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'shipping.gomdon.config', {
      password: REDACTED,
      defaultWeightFallback: 800,
    });
    expect(set).toHaveBeenCalledWith('shipping.gomdon.config', { password: 'real-pw', defaultWeightFallback: 800 }, 'admin-1');
    expect(res.value).toEqual({ password: REDACTED, defaultWeightFallback: 800 });
  });

  it('PUT ETA max nhỏ hơn min đang lưu trong DB → 400 nêu khoá min, KHÔNG ghi; max hợp lệ thì ghi', async () => {
    const set = jest.fn().mockResolvedValue(undefined);
    const findUnique = jest.fn(async ({ where }: { where: { key: string } }) =>
      where.key === 'shipping.eta_min_days' ? { value: 3 } : { value: null },
    );
    const prisma = { systemConfig: { findUnique } };
    await expect(mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'shipping.eta_max_days', 2)).rejects.toThrow(/shipping\.eta_min_days/);
    expect(set).not.toHaveBeenCalled();
    await mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'shipping.eta_max_days', 5);
    expect(set).toHaveBeenCalledWith('shipping.eta_max_days', 5, 'admin-1');
  });

  it('PUT cart_abandon_max_hours không lớn hơn cart_recovery_min_hours đang lưu → 400 nêu khoá đó, KHÔNG ghi', async () => {
    const set = jest.fn().mockResolvedValue(undefined);
    const stored: Record<string, number> = { 'remarketing.cart_abandon_min_hours': 2, 'remarketing.cart_recovery_min_hours': 10 };
    const findUnique = jest.fn(async ({ where }: { where: { key: string } }) => (where.key in stored ? { value: stored[where.key] } : null));
    const prisma = { systemConfig: { findUnique } };
    await expect(mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'remarketing.cart_abandon_max_hours', 8)).rejects.toThrow(
      /remarketing\.cart_recovery_min_hours/,
    );
    await expect(mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'remarketing.cart_recovery_min_hours', 80)).rejects.toThrow(
      /remarketing\.cart_abandon_max_hours/,
    );
    expect(set).not.toHaveBeenCalled();
    await mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'remarketing.cart_abandon_max_hours', 11);
    expect(set).toHaveBeenCalledWith('remarketing.cart_abandon_max_hours', 11, 'admin-1');
  });

  it('ADMINOPS-3: PUT khoá chưa có trong DB và không có luật ghi (gõ sai tên) → 400, KHÔNG tạo khoá mới', async () => {
    const set = jest.fn();
    const prisma = { systemConfig: { findUnique: jest.fn().mockResolvedValue(null) } };
    await expect(
      mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'shipping.freeship_threshold_typo', 0),
    ).rejects.toThrow('Không có khoá cấu hình "shipping.freeship_threshold_typo". Kiểm tra lại tên khoá.');
    expect(set).not.toHaveBeenCalled();
  });

  it('ADMINOPS-3: khoá chưa có dòng nhưng hệ thống biết (có luật ghi: form Tích điểm, Gomdon…) → vẫn ghi được', async () => {
    const set = jest.fn().mockResolvedValue(undefined);
    const prisma = { systemConfig: { findUnique: jest.fn().mockResolvedValue(null) } };
    await mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'loyalty.pos_credit_enabled', true);
    await mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'game.spin_voucher_min_order_multiplier', 8);
    expect(set).toHaveBeenCalledTimes(2);
  });

  // U3-B03: khoá có bảng bậc mặc định cứng trong mã, DB cũ chưa có dòng: admin vẫn phải ghi được, không bị chặn như khoá gõ sai.
  it('U3-B03: bậc thưởng quý đại lý chưa có dòng trong DB → vẫn ghi được (không bị coi là khoá gõ sai)', async () => {
    const set = jest.fn().mockResolvedValue(undefined);
    const prisma = { systemConfig: { findUnique: jest.fn().mockResolvedValue(null) } };
    const tiers = [
      { min: 50_000_000, pct: 3 },
      { min: 100_000_000, pct: 5 },
    ];
    await mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'dealer.quarterly_bonus_tiers', tiers);
    expect(set).toHaveBeenCalledWith('dealer.quarterly_bonus_tiers', tiers, 'admin-1');
  });

  it('PUT sai luật khoá có form riêng (checkin_points 6 số) → 400, KHÔNG ghi', async () => {
    const set = jest.fn();
    const prisma = { systemConfig: { findUnique: jest.fn().mockResolvedValue({ value: [1, 1, 1, 1, 1, 1, 2] }) } };
    await expect(
      mkAdmin(prisma, { config: { set } }).setConfig('admin-1', 'loyalty.checkin_points', [1, 1, 1, 1, 1, 1]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(set).not.toHaveBeenCalled();
  });
});

describe('UAT GOMDON-1/2: kết nối Gomdon + báo động trên web admin', () => {
  it('gomdonStatus kèm tình trạng kết nối gần nhất (không lộ tài khoản)', async () => {
    const health = { lastOkAt: null, lastErrorAt: '2026-10-13T09:00:00.000Z', lastError: 'Đăng nhập Gomdon thất bại (HTTP 401)', credentialsRejected: true, credentialsRejectedAt: '2026-10-13T09:00:00.000Z' };
    const res = await mkAdmin(
      {},
      {
        gomdonClient: {
          getConfig: jest.fn().mockResolvedValue({ baseUrl: 'https://g', phone: 'p', password: 'x' }),
          getHealth: jest.fn().mockReturnValue(health),
        },
        gomdonOrder: { isRecyclingEnabled: jest.fn().mockResolvedValue(false) },
        config: { get: jest.fn().mockResolvedValue(true) as SystemConfigService['get'] },
      },
    ).gomdonStatus();
    expect(res).toEqual(expect.objectContaining({ recyclingToggle: true, recyclingEnabled: false, connection: health }));
  });

  it('checkGomdonConnection gọi đăng nhập thật qua client và trả kết quả', async () => {
    const checkConnection = jest.fn().mockResolvedValue({ ok: true, message: 'Đăng nhập Gomdon thành công.', checkedAt: 'x' });
    const res = await mkAdmin({}, { gomdonClient: { checkConnection } }).checkGomdonConnection('admin-1');
    expect(checkConnection).toHaveBeenCalled();
    expect(res.ok).toBe(true);
  });

  it('resolveGomdonAlert: đóng báo động; không có / đã đóng → 404', async () => {
    const resolveAlert = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const admin = mkAdmin({}, { gomdonOrder: { resolveAlert } as Partial<GomdonOrderService> });
    await expect(admin.resolveGomdonAlert('admin-1', 'a1')).resolves.toEqual({ ok: true });
    expect(resolveAlert).toHaveBeenCalledWith('a1', 'admin-1');
    await expect(admin.resolveGomdonAlert('admin-1', 'a1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
