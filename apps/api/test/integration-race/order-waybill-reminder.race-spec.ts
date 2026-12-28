import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { OrderWaybillReminderCron } from '../../src/modules/orders/waybill-reminder.cron';
import { createOrder, createRealUser, createUser, pinConfig, randCode, uniquePhone } from './helpers';
import './setup-env';

/**
 * Nhắc quản trị đơn đã xác nhận mà chưa có vận đơn, trên Postgres thật với NotificationsService thật và mẫu tin do migration đưa vào. Dùng tháng
 * 12/1970 (26/12 cũng là thứ Bảy như năm 2026) để đơn của spec khác trong DB dùng chung luôn "đặt sau lúc xét" và không lọt vào kết quả.
 */
const TEMPLATE = 'OPS_ORDERS_NO_WAYBILL';
const vn = (local: string) => new Date(`${local}:00.000+07:00`);
const SAT = vn('1970-12-26T14:31');
const MON_LATE = vn('1970-12-28T16:10');
const TUE = vn('1970-12-29T09:10');
const WED = vn('1970-12-30T09:10');

describe('Nhắc đơn đã xác nhận chưa có vận đơn (real Postgres)', () => {
  let prisma: PrismaService;
  let cron: OrderWaybillReminderCron;
  let adminId = '';
  let khoId = '';
  let customerId = '';
  let configBeforePin: unknown;
  const staffPhone = uniquePhone();
  const orderIds: string[] = [];
  const auditIds: string[] = [];
  const restores: (() => Promise<void>)[] = [];

  async function order(data: Partial<Prisma.OrderUncheckedCreateInput> = {}) {
    const o = await createOrder(prisma, { userId: customerId, createdAt: SAT, ...data });
    orderIds.push(o.id);
    return o;
  }
  const history = (orderId: string, fromStatus: string, toStatus: string, createdAt: Date) =>
    prisma.orderStatusHistory.create({ data: { orderId, fromStatus, toStatus, actorType: 'SYSTEM', createdAt } });
  const logs = () => prisma.notificationLog.findMany({ where: { templateCode: TEMPLATE }, orderBy: { sentAt: 'asc' } });
  const bodies = async () => (await logs()).filter((l) => l.userId === adminId).map((l) => (l.payload as { body: string }).body);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    // DB dùng chung còn nhiều ADMIN của spec khác mà chỉ báo tối đa 20 người: khoá tạm họ để người nhận của spec này không bị cắt.
    const others = (await prisma.user.findMany({ where: { isBlocked: false, role: { in: ['ADMIN', 'STAFF'] } }, select: { id: true } })).map((u) => u.id);
    await prisma.user.updateMany({ where: { id: { in: others } }, data: { isBlocked: true } });
    restores.push(async () => void (await prisma.user.updateMany({ where: { id: { in: others } }, data: { isBlocked: false } })));
    adminId = (await createRealUser(prisma, { role: 'ADMIN' })).id;
    khoId = (await createRealUser(prisma, { role: 'STAFF', staffPermissions: ['KHO'], phone: staffPhone })).id;
    await createRealUser(prisma, { role: 'STAFF', staffPermissions: ['CSKH'] });
    customerId = (await createUser(prisma, { zaloId: `guest_it-${randCode(10)}` })).id;
    configBeforePin = await prisma.systemConfig.findUnique({ where: { key: 'orders.waybill_reminder_hours' } });
    restores.push(await pinConfig(prisma, 'orders.waybill_reminder_hours', 12));
    restores.push(
      await pinConfig(prisma, 'shipping.warehouse_schedule', { cutoff: '15:00', workDays: [1, 2, 3, 4, 5, 6], holidays: ['1971-01-01'], hcmDays: [1, 2], provinceDays: [2, 4] }),
    );
    cron = new OrderWaybillReminderCron(prisma, new SystemConfigService(prisma), new NotificationsService(prisma, {} as never, new AnalyticsEventsService(prisma)));
  });

  afterEach(async () => {
    await prisma.notificationLog.deleteMany({ where: { templateCode: TEMPLATE } });
    await prisma.adminAuditLog.deleteMany({ where: { id: { in: auditIds.splice(0) } } });
    const ids = orderIds.splice(0);
    await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.order.deleteMany({ where: { id: { in: ids } } });
  });

  afterAll(async () => {
    for (const restore of restores.reverse()) await restore();
    await prisma.$disconnect();
  });

  it('đơn vãng lai đặt chiều thứ Bảy: chiều thứ Hai chưa báo, sáng thứ Ba ADMIN và KHO mỗi người một tin; khách không nhận gì', async () => {
    const o = await order({ guestPhone: uniquePhone() });
    expect(await cron.run(MON_LATE)).toBe('EMPTY');
    expect(await cron.run(TUE)).toBe('SENT');
    expect((await logs()).map((l) => l.userId).sort()).toEqual([adminId, khoId].sort());
    expect(await bodies()).toEqual([
      `⏰ 1 đơn đã xác nhận quá 12 giờ làm việc mà chưa có vận đơn: ${o.code} (đặt 26/12/1970). Vào trang quản trị → Đơn hàng để gửi hàng hoặc huỷ đơn.`,
    ]);
    expect(await prisma.notificationLog.count({ where: { userId: customerId } })).toBe(0);
  });

  it('nhiều đơn gộp một tin, đơn cũ trước; chạy chồng và chạy lại trong ngày không thêm tin; hôm sau nhắc lại', async () => {
    const newer = await order({ createdAt: vn('1970-12-26T15:00') });
    const older = await order({ status: 'PACKED', createdAt: vn('1970-11-02T09:00') });
    await Promise.all([cron.run(TUE), cron.run(TUE)]);
    await cron.run(vn('1970-12-29T15:10'));
    const [body, ...rest] = await bodies();
    expect(rest).toEqual([]);
    expect(body).toContain('2 đơn đã xác nhận');
    expect(body).toContain(`${older.code} (đặt 02/11/1970), ${newer.code} (đặt 26/12/1970)`);
    await cron.run(WED);
    expect(await bodies()).toHaveLength(2);
  });

  it('có vận đơn, đã gửi hoặc đã huỷ thì thôi nhắc', async () => {
    const o = await order();
    for (const data of [{ shippingCode: 'VD1' }, { shippingCode: null, status: 'SHIPPING' as const }, { status: 'CANCELLED' as const }]) {
      await prisma.order.update({ where: { id: o.id }, data });
      expect(await cron.run(TUE)).toBe('EMPTY');
    }
    // Mã vận đơn rỗng không phải là có vận đơn.
    await prisma.order.update({ where: { id: o.id }, data: { status: 'CONFIRMED', shippingCode: '' } });
    expect(await cron.run(TUE)).toBe('SENT');
  });

  it('bỏ đơn của tài khoản nội bộ, đơn vãng lai gõ SĐT nhân viên, đơn thử và đơn hẹn giao chưa tới ngày', async () => {
    await order({ userId: adminId });
    await order({ userId: khoId });
    await order({ guestPhone: staffPhone });
    await order({ note: 'giao nhanh [pilot] nhé' });
    await order({ shippingAddress: { recipient: 'IT', flower: { delivery: { date: '1970-12-31' } } } });
    await order({ status: 'PENDING_PAYMENT' });
    const cleaned = await order();
    const audit = await prisma.adminAuditLog.create({ data: { actorId: adminId, action: 'GOLIVE_PILOT_CLEANUP', targetType: 'ORDER', targetIds: [cleaned.code], payload: {} } });
    auditIds.push(audit.id);
    expect(await cron.run(TUE)).toBe('EMPTY');
    expect(await logs()).toEqual([]);
  });

  it('đơn CTV đặt hộ khách có chữ [PILOT] vẫn được nhắc: có thể là hàng của khách thật', async () => {
    const o = await order({ note: '[PILOT]', placedForCustomer: true });
    expect(await cron.run(TUE)).toBe('SENT');
    expect((await bodies())[0]).toContain(o.code);
  });

  it('quản trị viên lên đơn hộ khách thì vẫn được nhắc', async () => {
    const o = await order({ userId: adminId, placedForCustomer: true });
    expect(await cron.run(TUE)).toBe('SENT');
    expect((await bodies())[0]).toContain(o.code);
  });

  it('vận đơn Gomdon đã huỷ không còn là có vận đơn; mã hãng khác ghi sau đó thì có', async () => {
    const alive = await order({ shippingCode: 'BE1', gomdonPartnerCode: 'BE1', gomdonStatus: '1' });
    await order({ shippingCode: 'GHN1', gomdonPartnerCode: 'BE2', gomdonStatus: '2' });
    expect(await cron.run(TUE)).toBe('EMPTY');
    await prisma.order.update({ where: { id: alive.id }, data: { gomdonStatus: '2' } });
    const cancelled = await order({ shippingCode: 'BE3', gomdonPartnerCode: 'BE3', gomdonStatus: '3', gomdonCancelStatus: 'CANCELLED' });
    expect(await cron.run(TUE)).toBe('SENT');
    const [body] = await bodies();
    expect(body).toContain('2 đơn đã xác nhận');
    expect(body).toContain(alive.code);
    expect(body).toContain(cancelled.code);
  });

  it('migration đưa khoá cấu hình vào DB để màn Cấu hình có ô sửa', () => {
    expect(configBeforePin).toMatchObject({ value: 12, category: 'orders' });
  });

  it('tính giờ từ lần đơn được xác nhận, không từ lúc đặt; đóng gói rồi mở lại không làm mới mốc', async () => {
    const paidLate = await order({ paymentMethod: 'BANK_TRANSFER' });
    await history(paidLate.id, 'PENDING_PAYMENT', 'CONFIRMED', vn('1970-12-28T16:00'));
    expect(await cron.run(TUE)).toBe('EMPTY');
    const repacked = await order();
    await history(repacked.id, 'PENDING_PAYMENT', 'CONFIRMED', SAT);
    await history(repacked.id, 'CONFIRMED', 'PACKED', vn('1970-12-28T15:00'));
    await history(repacked.id, 'PACKED', 'CONFIRMED', vn('1970-12-28T16:00'));
    expect(await cron.run(TUE)).toBe('SENT');
    const [body] = await bodies();
    expect(body).toContain(repacked.code);
    expect(body).not.toContain(paidLate.code);
  });

  it('Chủ nhật và ngày nghỉ khai trong lịch kho thì không gửi', async () => {
    await order({ createdAt: vn('1970-12-01T09:00') });
    expect(await cron.run(vn('1970-12-27T09:10'))).toBe('OFF_DAY');
    expect(await cron.run(vn('1971-01-01T09:10'))).toBe('OFF_DAY');
    expect(await logs()).toEqual([]);
  });
});
