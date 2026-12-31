import { CART_ABANDON_URGENCY_TEXT, MSS_CART_RECORD_TIMEOUT_MS, RemarketingService } from './remarketing.service';
import type { MssCartEventRecorder } from '../integrations/mss/mss-cart-event.recorder';
import { SIGNED_IN_USER_WHERE } from '../../common/real-user';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';

function makeConfig(values: Record<string, unknown> = {}): SystemConfigService {
  return {
    get: async <T>(key: string, fallback?: T): Promise<T> =>
      (key in values ? values[key] : fallback) as T,
  } as unknown as SystemConfigService;
}

const CART_FIELDS = { updatedAt: { ref: 'cart.updatedAt' } };

// ============================================================
// Feature A: Cart-abandonment reminder
// ============================================================

const NO_ORDER = { findFirst: jest.fn().mockResolvedValue(null) };

function cartRow(over: Record<string, unknown> = {}) {
  return {
    id: 'cart1',
    userId: 'u1',
    updatedAt: new Date('2026-07-04T12:00:00Z'), // 12h trước NOW giả lập
    abandonRemindedAt: null,
    items: [
      { quantity: 2, variation: { product: { name: 'Dầu gội Visante 500ml' } } },
      { quantity: 1, variation: { product: { name: 'Sữa tắm Fuwa3e' } } },
    ],
    ...over,
  };
}

function setupCart(rows: unknown[], claimedCount = 1) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const updateMany = jest.fn().mockResolvedValue({ count: claimedCount });
  const prisma = { cart: { findMany, updateMany, fields: CART_FIELDS }, order: NO_ORDER } as unknown as PrismaService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const notifications = { notify } as unknown as NotificationsService;
  const config = makeConfig();
  const svc = new RemarketingService(prisma, config, notifications);
  return { svc, findMany, updateMany, notify };
}

describe('RemarketingService.sendCartAbandonReminders', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-05T00:00:00Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('chỉ lấy giỏ của tài khoản đã đăng nhập (cả tài khoản Email) và chưa bị khoá: giỏ tài khoản guest_ hay tài khoản bị khoá không vào tập nhắc', async () => {
    const { svc, findMany } = setupCart([]);
    await svc.sendCartAbandonReminders();
    expect(findMany.mock.calls[0][0].where.user).toEqual({ AND: [SIGNED_IN_USER_WHERE, { isBlocked: false }] });
  });

  it('giỏ trong khung giờ (min..max), chưa từng nhắc → notify + claim atomic', async () => {
    const { svc, notify, updateMany } = setupCart([cartRow()]);
    await svc.sendCartAbandonReminders();

    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0].data.abandonRemindedAt).toBeInstanceOf(Date);
    expect(notify).toHaveBeenCalledWith('u1', 'CART_ABANDONED', {
      item_count: '3',
      product: 'Dầu gội Visante 500ml',
      urgency: CART_ABANDON_URGENCY_TEXT,
    });
  });

  it('đơn đặt sau lần đổi giỏ cuối rồi bị quản trị xoá: vẫn không nhắc giỏ', async () => {
    // Giả lập middleware xoá mềm: đơn đã xoá chỉ hiện khi câu truy vấn tự nêu `deletedAt`.
    NO_ORDER.findFirst.mockImplementationOnce(({ where }: { where: object }) => Promise.resolve('deletedAt' in where ? { id: 'o-xoa' } : null));
    const { svc, notify } = setupCart([cartRow()]);
    await svc.sendCartAbandonReminders();
    expect(notify).not.toHaveBeenCalled();
  });

  it('đã nhắc CHO LẦN bỏ quên này (abandonRemindedAt >= updatedAt) → KHÔNG nhắc lại', async () => {
    const { svc, notify, updateMany } = setupCart([
      cartRow({
        updatedAt: new Date('2026-07-04T12:00:00Z'),
        abandonRemindedAt: new Date('2026-07-04T13:00:00Z'), // đã nhắc SAU lần cập nhật giỏ
      }),
    ]);
    await svc.sendCartAbandonReminders();

    expect(notify).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('giỏ CŨ hơn được cập nhật lại (abandonRemindedAt < updatedAt mới) → nhắc lại', async () => {
    const { svc, notify } = setupCart([
      cartRow({
        updatedAt: new Date('2026-07-04T18:00:00Z'), // cập nhật MỚI hơn lần nhắc trước
        abandonRemindedAt: new Date('2026-07-01T00:00:00Z'),
      }),
    ]);
    await svc.sendCartAbandonReminders();

    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('giỏ rỗng (không món nào) → không nhắc', async () => {
    const { svc, notify, updateMany } = setupCart([cartRow({ items: [] })]);
    await svc.sendCartAbandonReminders();

    expect(notify).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('claim atomic thất bại (count 0, cron khác đã nhắc trước) → bỏ qua, không notify', async () => {
    const { svc, notify, updateMany } = setupCart([cartRow()], 0);
    await svc.sendCartAbandonReminders();

    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('OPS-04: giỏ đã nhắc bị lọc ngay trong truy vấn (không chiếm lô 200) và lô có thứ tự ổn định', async () => {
    const { svc, findMany } = setupCart([]);
    await svc.sendCartAbandonReminders();
    const arg = findMany.mock.calls[0][0];
    expect(arg.where.OR).toEqual([{ abandonRemindedAt: null }, { abandonRemindedAt: { lt: CART_FIELDS.updatedAt } }]);
    expect(arg.orderBy).toEqual({ updatedAt: 'asc' });
    expect(arg.take).toBe(200);
  });

  it('không có giỏ nào tới hạn → không làm gì', async () => {
    const { svc, notify, updateMany } = setupCart([]);
    await svc.sendCartAbandonReminders();

    expect(notify).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('dùng ngưỡng min/max giờ từ SystemConfig để tính khung updatedAt truy vấn', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { cart: { findMany, updateMany: jest.fn(), fields: CART_FIELDS }, order: NO_ORDER } as unknown as PrismaService;
    const notifications = { notify: jest.fn() } as unknown as NotificationsService;
    const config = makeConfig({
      'remarketing.cart_abandon_min_hours': 6,
      'remarketing.cart_abandon_max_hours': 72,
    });
    const svc = new RemarketingService(prisma, config, notifications);

    await svc.sendCartAbandonReminders();

    const where = findMany.mock.calls[0][0].where;
    expect(where.updatedAt.lte).toEqual(new Date('2026-07-04T18:00:00Z')); // now - 6h
    expect(where.updatedAt.gte).toEqual(new Date('2026-07-02T00:00:00Z')); // now - 72h
  });

  // R4-ADMIN-8: dữ liệu cũ có min ≥ max (trước khi chặn lúc ghi) → khoảng rỗng, cron không nhắc giỏ nào mà không ai biết.
  it('min ≥ max trong SystemConfig → không truy vấn, ghi cảnh báo nêu hai khoá cần sửa', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { cart: { findMany, updateMany: jest.fn(), fields: CART_FIELDS }, order: NO_ORDER } as unknown as PrismaService;
    const notifications = { notify: jest.fn() } as unknown as NotificationsService;
    const config = makeConfig({
      'remarketing.cart_abandon_min_hours': 72,
      'remarketing.cart_abandon_max_hours': 6,
    });
    const svc = new RemarketingService(prisma, config, notifications);
    const warn = jest.spyOn((svc as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);

    await svc.sendCartAbandonReminders();

    expect(findMany).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/cart_abandon_min_hours.*cart_abandon_max_hours/));
  });

  it('TK-05: chỉ nhắc mã đang bật và đã tới ngày dùng (isActive, startAt <= now)', async () => {
    const { svc, findMany } = setupVoucher([]);
    await svc.sendVoucherExpiryReminders();
    const where = findMany.mock.calls[0][0].where;
    expect(where.isActive).toBe(true);
    expect(where.startAt).toEqual({ lte: new Date('2026-07-05T00:00:00Z') });
  });

  it('claim rồi gửi lỗi thật (không phải ZNS graceful-fail) → trả cờ về null để lượt sau thử lại', async () => {
    // Claim (updateMany) xảy ra TRƯỚC notify — nếu notify ném lỗi thật (không phải ZNS fail
    // graceful, cái đó notify() đã tự nuốt và luôn resolve) mà không trả cờ lại thì
    // abandonRemindedAt đã ghi vĩnh viễn chặn guard ở đầu hàm, mất hẳn lần nhắc này.
    const cart = cartRow();
    const findMany = jest.fn().mockResolvedValue([cart]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { cart: { findMany, updateMany, fields: CART_FIELDS }, order: NO_ORDER } as unknown as PrismaService;
    const notify = jest.fn().mockRejectedValue(new Error('DB timeout khi ghi notificationLog'));
    const notifications = { notify } as unknown as NotificationsService;
    const svc = new RemarketingService(prisma, makeConfig(), notifications);

    await svc.sendCartAbandonReminders();

    expect(updateMany).toHaveBeenCalledTimes(2); // claim rồi revert
    const revert = updateMany.mock.calls[1]![0];
    expect(revert.data.abandonRemindedAt).toBe(cart.abandonRemindedAt); // về giá trị CŨ (null)
  });
});

// ============================================================
// w36-01: ghi sự kiện giỏ MSS sau tin trong app
// ============================================================

function setupCartWithMss(rows: unknown[], record: jest.Mock) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = { cart: { findMany, updateMany, fields: CART_FIELDS }, order: NO_ORDER } as unknown as PrismaService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const mss = { onCartAbandonReminded: record } as unknown as MssCartEventRecorder;
  const svc = new RemarketingService(prisma, makeConfig(), { notify } as unknown as NotificationsService, mss);
  return { svc, updateMany, notify };
}

describe('RemarketingService.sendCartAbandonReminders: công tắc tắt khẩn cấp (W109)', () => {
  afterEach(() => jest.useRealTimers());
  const run = async (values: Record<string, unknown>) => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-05T00:00:00Z'));
    const findMany = jest.fn().mockResolvedValue([cartRow()]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const notify = jest.fn().mockResolvedValue(undefined);
    const prisma = { cart: { findMany, updateMany, fields: CART_FIELDS }, order: NO_ORDER } as unknown as PrismaService;
    await new RemarketingService(prisma, makeConfig(values), { notify } as unknown as NotificationsService).sendCartAbandonReminders();
    return { findMany, updateMany, notify };
  };

  it('remarketing.cart_abandon_enabled=false: không đọc giỏ, không claim, không gửi gì (kể cả sự kiện MSS)', async () => {
    const r = await run({ 'remarketing.cart_abandon_enabled': false });
    expect(r.findMany).not.toHaveBeenCalled();
    expect(r.updateMany).not.toHaveBeenCalled();
    expect(r.notify).not.toHaveBeenCalled();
  });

  it('không đặt cờ (mặc định bật, giữ hành vi hiện tại) hoặc true: vẫn nhắc', async () => {
    expect((await run({})).notify).toHaveBeenCalledTimes(1);
    expect((await run({ 'remarketing.cart_abandon_enabled': true })).notify).toHaveBeenCalledTimes(1);
  });

  it('giá trị lạ (chuỗi "false") không được coi là bật: chỉ boolean true mới chạy', async () => {
    expect((await run({ 'remarketing.cart_abandon_enabled': 'false' })).notify).not.toHaveBeenCalled();
  });

  it('cờ nhắc an toàn bật: đường mỗi giờ nhường hẳn (không đọc giỏ, không gửi); chuỗi "true" không tính là bật', async () => {
    const on = await run({ 'remarketing.cart_recovery_safe_enabled': true });
    expect(on.findMany).not.toHaveBeenCalled();
    expect(on.notify).not.toHaveBeenCalled();
    expect((await run({ 'remarketing.cart_recovery_safe_enabled': 'true' })).notify).toHaveBeenCalledTimes(1);
  });
});

describe('RemarketingService.sendCartAbandonReminders + MSS (w36-01)', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-05T00:00:00Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('gửi tin trong app xong thì ghi sự kiện MSS với updatedAt TRƯỚC lần nhận việc và mốc nhận việc', async () => {
    const record = jest.fn().mockResolvedValue('recorded');
    const { svc, updateMany, notify } = setupCartWithMss([cartRow()], record);
    await svc.sendCartAbandonReminders();
    expect(notify).toHaveBeenCalledTimes(1);
    const claimedAt = updateMany.mock.calls[0][0].data.abandonRemindedAt as Date;
    expect(record).toHaveBeenCalledWith({
      userId: 'u1',
      cartId: 'cart1',
      abandonedAt: new Date('2026-07-04T12:00:00Z'),
      remindedAt: claimedAt,
    });
  });

  it('tin trong app không đổi: cùng mẫu, cùng biến, cùng câu nhận việc khi có bộ ghi MSS', async () => {
    const record = jest.fn().mockResolvedValue('recorded');
    const withMss = setupCartWithMss([cartRow()], record);
    const without = setupCart([cartRow()]);
    await withMss.svc.sendCartAbandonReminders();
    await without.svc.sendCartAbandonReminders();
    expect(withMss.notify.mock.calls).toEqual(without.notify.mock.calls);
    expect(withMss.updateMany.mock.calls.map((c) => Object.keys(c[0].data))).toEqual(without.updateMany.mock.calls.map((c) => Object.keys(c[0].data)));
  });

  it('bộ ghi ném lỗi: lô vẫn đi tiếp, tin trong app giữ nguyên, không trả cờ nhắc', async () => {
    const record = jest.fn().mockRejectedValue(new Error('mss down'));
    const { svc, notify, updateMany } = setupCartWithMss([cartRow({ id: 'a' }), cartRow({ id: 'b', userId: 'u2' })], record);
    const log = jest.spyOn(svc['logger'], 'log').mockImplementation(() => undefined);
    jest.spyOn(svc['logger'], 'warn').mockImplementation(() => undefined);
    await svc.sendCartAbandonReminders();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(2);
    // Chỉ hai câu nhận việc, không có câu trả cờ (revert) nào.
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith('Cart abandon reminders sent: 2');
  });

  it('bộ ghi treo: quá MSS_CART_RECORD_TIMEOUT_MS thì lô đi tiếp, số đã gửi không đổi', async () => {
    const record = jest.fn(() => new Promise(() => undefined));
    const { svc, notify } = setupCartWithMss([cartRow({ id: 'a' }), cartRow({ id: 'b', userId: 'u2' })], record);
    const log = jest.spyOn(svc['logger'], 'log').mockImplementation(() => undefined);
    const run = svc.sendCartAbandonReminders();
    await jest.advanceTimersByTimeAsync(MSS_CART_RECORD_TIMEOUT_MS);
    await jest.advanceTimersByTimeAsync(MSS_CART_RECORD_TIMEOUT_MS);
    await run;
    expect(notify).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith('Cart abandon reminders sent: 2');
  });

  it('tin trong app lỗi: trả cờ nhắc như cũ và KHÔNG ghi sự kiện MSS', async () => {
    const record = jest.fn().mockResolvedValue('recorded');
    const { svc, notify } = setupCartWithMss([cartRow()], record);
    notify.mockRejectedValueOnce(new Error('notify down'));
    jest.spyOn(svc['logger'], 'error').mockImplementation(() => undefined);
    await svc.sendCartAbandonReminders();
    expect(record).not.toHaveBeenCalled();
  });

  it('nhận việc thua (instance khác đã nhắc): không tin, không sự kiện MSS', async () => {
    const record = jest.fn();
    const findMany = jest.fn().mockResolvedValue([cartRow()]);
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma = { cart: { findMany, updateMany, fields: CART_FIELDS }, order: NO_ORDER } as unknown as PrismaService;
    const notify = jest.fn();
    const svc = new RemarketingService(prisma, makeConfig(), { notify } as unknown as NotificationsService, { onCartAbandonReminded: record } as unknown as MssCartEventRecorder);
    await svc.sendCartAbandonReminders();
    expect(notify).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});

// ============================================================
// Feature B: Voucher-expiry reminder (coupon cá nhân scope USER_GROUP)
// ============================================================

function couponRow(over: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    code: 'WELCOME-U1',
    scope: 'USER_GROUP',
    scopeMeta: { userId: 'u1', reason: 'WELCOME' },
    usedCount: 0,
    endAt: new Date('2026-07-07T00:00:00Z'),
    remindedAt: null,
    ...over,
  };
}

function setupVoucher(rows: unknown[], claimedCount = 1) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const updateMany = jest.fn().mockResolvedValue({ count: claimedCount });
  const prisma = { coupon: { findMany, updateMany } } as unknown as PrismaService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const notifications = { notify } as unknown as NotificationsService;
  const config = makeConfig();
  const svc = new RemarketingService(prisma, config, notifications);
  return { svc, findMany, updateMany, notify };
}

describe('RemarketingService.sendVoucherExpiryReminders', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-05T00:00:00Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('voucher cá nhân sắp hết hạn, chưa dùng, chưa nhắc → notify + claim atomic', async () => {
    const { svc, notify, updateMany } = setupVoucher([couponRow()]);
    await svc.sendVoucherExpiryReminders();

    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0].data.remindedAt).toBeInstanceOf(Date);
    expect(notify).toHaveBeenCalledWith('u1', 'VOUCHER_EXPIRING', {
      code: 'WELCOME-U1',
      expires: expect.any(String),
    });
  });

  it('OPS-04: coupon thiếu scopeMeta.userId bị lọc ngay trong truy vấn, lô có thứ tự ổn định', async () => {
    const { svc, findMany } = setupVoucher([]);
    await svc.sendVoucherExpiryReminders();
    const arg = findMany.mock.calls[0][0];
    expect(arg.where.scopeMeta).toEqual({ path: ['userId'], not: expect.anything() });
    expect(arg.orderBy).toEqual({ endAt: 'asc' });
  });

  it('coupon không có scopeMeta.userId (dữ liệu bất thường) → bỏ qua, không notify', async () => {
    const { svc, notify, updateMany } = setupVoucher([couponRow({ scopeMeta: {} })]);
    await svc.sendVoucherExpiryReminders();

    expect(notify).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('claim atomic thất bại (count 0) → bỏ qua, không notify', async () => {
    const { svc, notify, updateMany } = setupVoucher([couponRow()], 0);
    await svc.sendVoucherExpiryReminders();

    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('không có voucher nào sắp hết hạn → không làm gì', async () => {
    const { svc, notify, updateMany } = setupVoucher([]);
    await svc.sendVoucherExpiryReminders();

    expect(notify).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('truy vấn coupon scope USER_GROUP, chưa dùng, chưa nhắc, endAt trong N ngày (config)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { coupon: { findMany, updateMany: jest.fn() } } as unknown as PrismaService;
    const notifications = { notify: jest.fn() } as unknown as NotificationsService;
    const config = makeConfig({ 'remarketing.voucher_expiry_days': 3 });
    const svc = new RemarketingService(prisma, config, notifications);

    await svc.sendVoucherExpiryReminders();

    const where = findMany.mock.calls[0][0].where;
    expect(where.scope).toBe('USER_GROUP');
    expect(where.usedCount).toBe(0);
    expect(where.remindedAt).toBeNull();
    expect(where.endAt.gte).toEqual(new Date('2026-07-05T00:00:00Z'));
    expect(where.endAt.lte).toEqual(new Date('2026-07-08T00:00:00Z')); // now + 3 ngày
  });

  it('claim rồi gửi lỗi thật → trả remindedAt về null để lượt sau thử lại (mirror cart-abandon)', async () => {
    // Trước sửa: .catch(() => undefined) nuốt lỗi mà KHÔNG trả remindedAt lại — voucher này
    // vĩnh viễn không được nhắc nữa (query lọc remindedAt: null ở đầu hàm).
    const findMany = jest.fn().mockResolvedValue([couponRow()]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { coupon: { findMany, updateMany } } as unknown as PrismaService;
    const notify = jest.fn().mockRejectedValue(new Error('DB timeout khi ghi notificationLog'));
    const notifications = { notify } as unknown as NotificationsService;
    const svc = new RemarketingService(prisma, makeConfig(), notifications);

    await svc.sendVoucherExpiryReminders();

    expect(updateMany).toHaveBeenCalledTimes(2); // claim rồi revert
    expect(updateMany.mock.calls[1]![0].data.remindedAt).toBeNull();
  });
});

describe('RemarketingService.sendCartAbandonReminders: trần 24 giờ và câu "hết hàng" sau cờ (W270, mặc định TẮT)', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-05T00:00:00Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const row = (stocks: number[]) =>
    cartRow({ items: stocks.map((stock, i) => ({ quantity: 1, variation: { stock, product: { name: `Món ${i + 1}` } } })) });

  function setup(rows: unknown[], flags: Record<string, unknown>, recentNotice: boolean) {
    const findMany = jest.fn().mockResolvedValue(rows);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const logFind = jest.fn().mockResolvedValue(recentNotice ? [{ userId: 'u1' }] : []);
    const prisma = { cart: { findMany, updateMany, fields: CART_FIELDS }, order: NO_ORDER, notificationLog: { findMany: logFind }, user: { findMany: jest.fn().mockResolvedValue([]) } } as unknown as PrismaService;
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = new RemarketingService(prisma, makeConfig(flags), { notify } as unknown as NotificationsService);
    return { svc, notify, updateMany, logFind, findMany };
  }

  it('cờ tắt (mặc định): không đọc nhật ký tin, vẫn nhắc, câu thúc giục luôn có', async () => {
    const { svc, notify, logFind, findMany } = setup([row([500])], {}, true);
    await svc.sendCartAbandonReminders();
    expect(logFind).not.toHaveBeenCalled();
    expect(findMany.mock.calls[0]![0].where).not.toHaveProperty('userId');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![2]).toMatchObject({ urgency: CART_ABANDON_URGENCY_TEXT });
  });

  it('trần 24 giờ BẬT, khách đã nhận tin trong 24 giờ: loại ngay trong truy vấn giỏ (không claim, không chiếm lô 200), giỏ vẫn đủ điều kiện lượt sau', async () => {
    const { svc, updateMany, logFind, findMany } = setup([], { 'remarketing.cart_abandon_daily_cap_enabled': true }, true);
    await svc.sendCartAbandonReminders();
    expect(findMany.mock.calls[0]![0].where.userId).toEqual({ notIn: ['u1'] });
    expect(logFind.mock.calls[0]![0]).toMatchObject({
      where: { templateCode: 'CART_ABANDONED', channel: 'INAPP', sentAt: { gte: new Date('2026-07-04T00:00:00Z') } },
      distinct: ['userId'],
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('trần 24 giờ BẬT, chưa có tin nào trong 24 giờ: nhắc bình thường', async () => {
    const { svc, notify } = setup([row([500])], { 'remarketing.cart_abandon_daily_cap_enabled': true }, false);
    await svc.sendCartAbandonReminders();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('câu "hết hàng" BẬT: tồn cao hết món → bỏ câu; một món tồn ≤ ngưỡng (mặc định 10) → giữ câu', async () => {
    const flags = { 'remarketing.cart_abandon_low_stock_wording_enabled': true };
    const high = setup([row([11, 500])], flags, false);
    await high.svc.sendCartAbandonReminders();
    expect(high.notify.mock.calls[0]![2]).toMatchObject({ urgency: '' });
    const low = setup([row([500, 10])], flags, false);
    await low.svc.sendCartAbandonReminders();
    expect(low.notify.mock.calls[0]![2]).toMatchObject({ urgency: CART_ABANDON_URGENCY_TEXT });
  });

  it('ngưỡng cấu hình được; giá trị hỏng (0, chữ) về mặc định 10', async () => {
    const tuned = setup([row([20])], { 'remarketing.cart_abandon_low_stock_wording_enabled': true, 'remarketing.cart_abandon_low_stock_threshold': 25 }, false);
    await tuned.svc.sendCartAbandonReminders();
    expect(tuned.notify.mock.calls[0]![2]).toMatchObject({ urgency: CART_ABANDON_URGENCY_TEXT });
    const broken = setup([row([20])], { 'remarketing.cart_abandon_low_stock_wording_enabled': true, 'remarketing.cart_abandon_low_stock_threshold': 'x' }, false);
    await broken.svc.sendCartAbandonReminders();
    expect(broken.notify.mock.calls[0]![2]).toMatchObject({ urgency: '' });
  });
});

describe('Trả cờ nhắc sau lỗi gửi: không nuốt im lặng, không lộ giá trị cột (P-T-404)', () => {
  const PHONE = '0912345678';
  const prismaErr = () => new Prisma.PrismaClientValidationError(`Invalid \`prisma.user.update()\` invocation:\n  data: { phone: "${PHONE}" }`, { clientVersion: 'test' });
  const errorLog = (svc: RemarketingService) => jest.spyOn((svc as unknown as { logger: { error: (m: string) => void } }).logger, 'error').mockImplementation(() => undefined);

  it('giỏ: gửi lỗi rồi trả cờ cũng lỗi → log lỗi có mã giỏ, và không lộ SĐT trong message Prisma', async () => {
    const cart = cartRow();
    const updateMany = jest.fn().mockResolvedValueOnce({ count: 1 }).mockRejectedValueOnce(prismaErr());
    const prisma = { cart: { findMany: jest.fn().mockResolvedValue([cart]), updateMany, fields: CART_FIELDS }, order: NO_ORDER } as unknown as PrismaService;
    const notify = jest.fn().mockRejectedValue(prismaErr());
    const svc = new RemarketingService(prisma, makeConfig(), { notify } as unknown as NotificationsService);
    const error = errorLog(svc);
    await expect(svc.sendCartAbandonReminders()).resolves.toBeUndefined();
    const lines = error.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes('Không trả được cờ nhắc bỏ quên giỏ') && l.includes(`cart=${cart.id}`))).toBe(true);
    expect(lines.join('\n')).not.toContain(PHONE);
    expect(lines.some((l) => l.includes('Nhắc bỏ quên giỏ lỗi'))).toBe(true);
  });

  it('voucher: gửi lỗi rồi trả cờ cũng lỗi → log lỗi có mã coupon, không lộ SĐT', async () => {
    const updateMany = jest.fn().mockResolvedValueOnce({ count: 1 }).mockRejectedValueOnce(prismaErr());
    const prisma = { coupon: { findMany: jest.fn().mockResolvedValue([couponRow()]), updateMany } } as unknown as PrismaService;
    const notify = jest.fn().mockRejectedValue(prismaErr());
    const svc = new RemarketingService(prisma, makeConfig(), { notify } as unknown as NotificationsService);
    const error = errorLog(svc);
    await expect(svc.sendVoucherExpiryReminders()).resolves.toBeUndefined();
    const lines = error.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes('Không trả được cờ nhắc voucher sắp hết hạn') && l.includes('coupon=c1'))).toBe(true);
    expect(lines.join('\n')).not.toContain(PHONE);
  });

  it('trả cờ thành công: không có dòng "Không trả được cờ"', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { coupon: { findMany: jest.fn().mockResolvedValue([couponRow()]), updateMany } } as unknown as PrismaService;
    const svc = new RemarketingService(prisma, makeConfig(), { notify: jest.fn().mockRejectedValue(new Error('x')) } as unknown as NotificationsService);
    const error = errorLog(svc);
    await svc.sendVoucherExpiryReminders();
    expect(error.mock.calls.map((c) => String(c[0])).some((l) => l.includes('Không trả được cờ'))).toBe(false);
  });
});
