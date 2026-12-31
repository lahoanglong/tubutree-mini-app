import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { readMssEnv } from '../../src/modules/integrations/mss/mss-config';
import { MssClient, type MssFetch } from '../../src/modules/integrations/mss/mss.client';
import { StaffOrderZaloCron } from '../../src/modules/orders/staff-order-zalo.cron';
import { createOrder, createRealUser, createUser, pinConfig, randCode, uniquePhone } from './helpers';
import './setup-env';

/**
 * Tin Zalo báo đơn mới và đơn khách tự huỷ, trên Postgres thật với MssClient thật (chỉ thay fetch). Dùng tháng 12/1970 để đơn của spec khác trong DB
 * dùng chung luôn "đặt sau lúc xét" và không lọt vào kết quả.
 */
const FLAG = 'mss.staff_order_zalo_enabled';
const RECIPIENT = 'mss.staff_order_zalo_recipient';
const GROUP = '1234567890123456789';
const vn = (local: string) => new Date(`${local}:00.000+07:00`);
const ON_AT = vn('1970-12-20T08:00');
const PLACED = vn('1970-12-26T14:31');
const NOW = vn('1970-12-26T14:32');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

interface Sent {
  url: string;
  key: string;
  body: { type: string; event_id: string; recipient: unknown; order: { code: string; url: string; is_test: boolean }; text: string };
}

describe('Báo đơn mới qua Zalo cho người phụ trách (real Postgres)', () => {
  let prisma: PrismaService;
  let customerId = '';
  let adminId = '';
  let sent: Sent[] = [];
  let answer: () => Promise<Response>;
  let configBeforePin: { key: string; value: unknown; category: string }[] = [];
  const staffPhone = uniquePhone();
  const orderIds: string[] = [];
  const restores: (() => Promise<void>)[] = [];

  const fetchImpl: MssFetch = async (url, init) => {
    const headers = init.headers as Record<string, string>;
    sent.push({ url, key: headers['Idempotency-Key']!, body: JSON.parse(String(init.body)) as Sent['body'] });
    return answer();
  };
  const accepted = async () => new Response('{"status":"queued","duplicate":false}', { status: 202 });
  const failing = (status: number) => async () => new Response('{"error":"disabled"}', { status });
  const env = () =>
    readMssEnv({
      NODE_ENV: 'test',
      MSS_BASE_URL: 'https://mss.example.test/',
      MSS_KEY_ID: 'tubu-test',
      MSS_OUTBOUND_SECRET: 'outbound-secret-not-for-prod-0123456789',
      MSS_INBOUND_SECRET: 'inbound-secret-not-for-prod-0123456789',
    });
  const cron = () => new StaffOrderZaloCron(prisma, new MssClient(env, fetchImpl));

  async function order(data: Partial<Prisma.OrderUncheckedCreateInput> = {}) {
    const o = await createOrder(prisma, { userId: customerId, createdAt: PLACED, ...data });
    orderIds.push(o.id);
    return o;
  }
  const history = (orderId: string, fromStatus: string, toStatus: string, createdAt: Date, actorType = 'SYSTEM') =>
    prisma.orderStatusHistory.create({ data: { orderId, fromStatus, toStatus, actorType, createdAt } });
  async function customerCancels(orderId: string, fromStatus: string, at: Date) {
    await prisma.order.update({ where: { id: orderId }, data: { status: 'CANCELLED' } });
    await history(orderId, fromStatus, 'CANCELLED', at, 'CUSTOMER');
  }
  const rows = () => prisma.staffOrderZaloNotice.findMany({ where: { orderId: { in: orderIds } } });
  async function setConfig(flag: Prisma.InputJsonValue, recipient: Prisma.InputJsonValue, updatedAt = ON_AT) {
    await prisma.systemConfig.update({ where: { key: FLAG }, data: { value: flag } });
    await prisma.systemConfig.update({ where: { key: RECIPIENT }, data: { value: recipient } });
    await prisma.$executeRaw`UPDATE "system_configs" SET "updatedAt" = ${updatedAt.toISOString()}::timestamp WHERE "key" IN (${FLAG}, ${RECIPIENT})`;
  }

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    prisma = new PrismaService();
    await prisma.$connect();
    configBeforePin = await prisma.systemConfig.findMany({
      where: { key: { in: [FLAG, RECIPIENT] } },
      select: { key: true, value: true, category: true },
      orderBy: { key: 'asc' },
    });
    restores.push(await pinConfig(prisma, FLAG, true));
    restores.push(await pinConfig(prisma, RECIPIENT, GROUP));
    adminId = (await createRealUser(prisma, { role: 'ADMIN' })).id;
    await createRealUser(prisma, { role: 'STAFF', staffPermissions: ['KHO'], phone: staffPhone });
    customerId = (await createUser(prisma, { zaloId: `guest_it-${randCode(10)}`, fullName: 'Khách Bí Mật' })).id;
  });

  beforeEach(async () => {
    sent = [];
    answer = accepted;
    await setConfig(true, GROUP);
  });

  afterEach(async () => {
    const ids = orderIds.splice(0);
    await prisma.staffOrderZaloNotice.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.order.deleteMany({ where: { id: { in: ids } } });
  });

  afterAll(async () => {
    for (const restore of restores.reverse()) await restore();
    await prisma.$disconnect();
    jest.restoreAllMocks();
  });

  it('migration đưa cờ TẮT và người nhận trống vào DB', () => {
    expect(configBeforePin).toEqual([
      { key: FLAG, value: false, category: 'mss' },
      { key: RECIPIENT, value: '', category: 'mss' },
    ]);
  });

  it('đơn COD mới: một tin tới nhóm, đủ mã, tiền, cách trả, đường dẫn; không có tên, SĐT, địa chỉ khách', async () => {
    const phone = uniquePhone();
    const o = await order({
      total: 213750,
      guestPhone: phone,
      shippingAddress: { recipient: 'Người Nhận Bí Mật', phone, address: '12 Hẻm Kín' },
      note: 'gọi trước',
    });
    expect(await cron().run(NOW)).toMatchObject({ queued: 1, sent: 1, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('https://mss.example.test/api/ext/tubu/v1/staff-events');
    expect(sent[0]!.body).toMatchObject({
      type: 'staff.order_new',
      recipient: { kind: 'group', group_id: GROUP },
      order: { code: o.code, url: `https://tubutree.com/admin?tab=orders&q=${o.code}`, is_test: false },
      text: `Đơn mới ${o.code}\nTổng tiền: 213.750đ\nCách trả: trả khi nhận hàng (COD)\nMở đơn: https://tubutree.com/admin?tab=orders&q=${o.code}`,
    });
    const raw = JSON.stringify(sent[0]!.body);
    for (const secret of [phone, phone.slice(1), 'Bí Mật', 'Hẻm Kín', 'gọi trước', customerId, o.id]) expect(raw).not.toContain(secret);
  });

  it('chạy lại và chạy chồng không thêm tin', async () => {
    await order();
    await Promise.all([cron().tick(NOW), cron().tick(NOW)]);
    await cron().run(later(1));
    await cron().run(later(600));
    expect(sent).toHaveLength(1);
    expect(await rows()).toMatchObject([{ status: 'SENT', attempts: 1 }]);
  });

  it('MSS lỗi: gửi lại sau với đúng khoá và event_id cũ, thành công thì thôi', async () => {
    await order();
    answer = failing(503);
    expect(await cron().run(NOW)).toMatchObject({ queued: 1, sent: 0, failed: 1 });
    await cron().run(NOW);
    expect(sent).toHaveLength(1);
    answer = accepted;
    expect(await cron().run(later(5))).toMatchObject({ queued: 0, sent: 1 });
    expect(sent).toHaveLength(2);
    expect(sent[1]!.key).toBe(sent[0]!.key);
    expect(sent[1]!.key).toMatch(/^stf-[0-9a-f]{40}$/);
    expect(sent[1]!.body.event_id).toBe(sent[0]!.body.event_id);
    await cron().run(later(60));
    expect(sent).toHaveLength(2);
  });

  it('MSS từ chối (404) vẫn thử lại vì cổng có thể mở sau hay nhóm được khai lại; quá 24 giờ thì thôi', async () => {
    await order();
    answer = failing(404);
    for (let m = 0; m <= 23 * 60; m += 10) await cron().run(later(m));
    expect((await rows())[0]!.status).toBe('PENDING');
    expect(sent.length).toBeGreaterThan(6);
    expect(sent.length).toBeLessThan(25);
    const before = sent.length;
    await cron().run(later(25 * 60));
    await cron().run(later(30 * 60));
    expect(sent).toHaveLength(before);
    expect((await rows())[0]!.status).toBe('DEAD');
  });

  it('cờ tắt, chưa khai hoặc khai sai người nhận: không gửi, không ghi dòng nào', async () => {
    await order();
    const cases: [Prisma.InputJsonValue, Prisma.InputJsonValue][] = [[false, GROUP], ['true', GROUP], [true, ''], [true, 'nhom kho'], [true, 901234567]];
    for (const [flag, recipient] of cases) {
      await setConfig(flag, recipient);
      expect(await cron().run(NOW)).toBe('DISABLED');
    }
    expect(sent).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('người nhận là một số điện thoại: gửi cho một người', async () => {
    await setConfig(true, '0901234567');
    await order();
    await cron().run(NOW);
    expect(sent[0]!.body.recipient).toEqual({ kind: 'person', phone: '0901234567' });
  });

  it('không báo bù đơn đặt trước lúc bật cờ, kể cả đơn vừa mở gói lại; đơn chuyển khoản đặt trước mà tiền vào sau thì báo', async () => {
    await setConfig(true, GROUP, vn('1970-12-26T14:00'));
    await order({ createdAt: vn('1970-12-26T09:00') });
    const repacked = await order({ createdAt: vn('1970-12-25T09:00') });
    await history(repacked.id, 'PACKED', 'CONFIRMED', PLACED);
    const paid = await order({ createdAt: vn('1970-12-26T09:00'), paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' });
    await history(paid.id, 'PENDING_PAYMENT', 'CONFIRMED', PLACED);
    await cron().run(NOW);
    expect(sent.map((s) => s.body.order.code)).toEqual([paid.code]);
    expect(sent[0]!.body.text).toContain('Cách trả: chuyển khoản, đã nhận tiền');
  });

  it('đơn còn chờ tiền thì chưa báo, kể cả đơn gian đối tác chuyển khoản trước', async () => {
    const o = await order({ status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER' });
    await order({ fulfiller: 'MERCHANT', paymentMethod: 'BANK_TRANSFER', paymentHoldUntil: later(60) });
    expect(await cron().run(NOW)).toMatchObject({ queued: 0 });
    await prisma.order.update({ where: { id: o.id }, data: { status: 'CONFIRMED', paymentStatus: 'PAID' } });
    expect(await cron().run(later(1))).toMatchObject({ sent: 1 });
  });

  it('khách tự huỷ: một tin huỷ; Pancake huỷ thì không', async () => {
    const o = await order({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' });
    await cron().run(NOW);
    await customerCancels(o.id, 'CONFIRMED', NOW);
    const byPancake = await order({ status: 'CANCELLED' });
    await history(byPancake.id, 'CONFIRMED', 'CANCELLED', NOW, 'PANCAKE');
    await cron().run(later(1));
    await cron().run(later(2));
    expect(sent.map((s) => [s.body.type, s.body.order.code])).toEqual([
      ['staff.order_new', o.code],
      ['staff.order_cancelled', o.code],
    ]);
    expect(sent[1]!.body.text).toBe(
      `Khách tự huỷ đơn ${o.code}\nTổng tiền: ${o.total.toLocaleString('vi-VN')}đ\nCách trả: chuyển khoản, khách đã trả tiền, kiểm lại khoản hoàn\nMở đơn: https://tubutree.com/admin?tab=orders&q=${o.code}`,
    );
    expect(sent[1]!.key).not.toBe(sent[0]!.key);
  });

  it('khách huỷ khi tin đơn mới chưa gửi được: chỉ còn tin huỷ, không bảo kho chuẩn bị đơn đã huỷ', async () => {
    const o = await order();
    answer = failing(503);
    await cron().run(NOW);
    await customerCancels(o.id, 'CONFIRMED', later(1));
    answer = accepted;
    sent = [];
    await cron().run(later(10));
    expect(sent.map((s) => s.body.type)).toEqual(['staff.order_cancelled']);
    expect((await rows()).map((r) => r.status).sort()).toEqual(['SENT', 'SKIPPED']);
  });

  it('đơn của tài khoản nhân viên, đơn vãng lai gõ SĐT nhân viên, đơn ghi [PILOT]: ghi rõ là đơn thử; đơn lên hộ khách thì không', async () => {
    const tests = [await order({ userId: adminId }), await order({ guestPhone: staffPhone }), await order({ note: 'thử [pilot]' })];
    const real = await order({ userId: adminId, placedForCustomer: true });
    await cron().run(NOW);
    const byCode = new Map(sent.map((s) => [s.body.order.code, s.body]));
    for (const o of tests) {
      expect(byCode.get(o.code)!.text.split('\n')[0]).toBe(`[ĐƠN THỬ] Đơn mới ${o.code}`);
      expect(byCode.get(o.code)!.order.is_test).toBe(true);
    }
    expect(byCode.get(real.code)!.text.split('\n')[0]).toBe(`Đơn mới ${real.code}`);
  });

  describe('đơn quá 24 giờ chưa rời kho và đơn lệch tiền', () => {
    const LATE_FLAG = 'mss.staff_order_late_zalo_enabled';
    const MISMATCH = 'Tổng tiền Pancake lệch với Tubu: thử';
    const hours = (h: number) => later(h * 60);
    const ago = (h: number) => hours(-h);
    let restoreLate: () => Promise<void>;
    /** Đơn lệch tiền của spec khác trong DB dùng chung không tính giờ đặt: chỉ xét tin của đơn do ca này tạo. */
    let codes: string[] = [];

    beforeAll(async () => {
      restoreLate = await pinConfig(prisma, LATE_FLAG, true);
    });
    afterAll(async () => {
      await restoreLate();
    });
    beforeEach(async () => {
      codes = [];
      await prisma.systemConfig.update({ where: { key: LATE_FLAG }, data: { value: true } });
      await setConfig(false, GROUP);
    });

    async function lateOrder(data: Partial<Prisma.OrderUncheckedCreateInput> = {}) {
      const o = await order({ createdAt: ago(30), ...data });
      codes.push(o.code);
      return o;
    }
    const mine = () => sent.filter((s) => codes.includes(s.body.order.code));
    /** Một lượt gửi tối đa 20 dòng: chạy vài lượt cho hết dòng của spec khác. */
    async function sweep(at: Date) {
      for (let i = 0; i < 5; i++) await cron().run(at);
    }

    it('đơn quá 24 giờ: một tin một dòng, không có dữ liệu khách; nhắc lại sau 24 giờ; đơn rời kho thì thôi', async () => {
      const phone = uniquePhone();
      const o = await lateOrder({ guestPhone: phone, shippingAddress: { recipient: 'Người Nhận Bí Mật', phone, address: '12 Hẻm Kín' } });
      await lateOrder({ createdAt: ago(23) });
      await sweep(NOW);
      await sweep(hours(1));
      const first = mine().filter((s) => s.body.order.code === o.code);
      expect(first).toHaveLength(1);
      expect(first[0]!.body).toMatchObject({ type: 'staff.order_late', order: { code: o.code, is_test: false } });
      expect(first[0]!.body.text).toContain(`Đơn chưa xử lý ${o.code} · đặt `);
      expect(first[0]!.body.text).not.toContain('\n');
      const raw = JSON.stringify(first[0]!.body);
      for (const secret of [phone, phone.slice(1), 'Bí Mật', 'Hẻm Kín', customerId, o.id]) expect(raw).not.toContain(secret);

      await sweep(hours(24));
      expect(mine().filter((s) => s.body.order.code === o.code)).toHaveLength(2);
      expect(new Set(mine().map((s) => s.key)).size).toBe(mine().length);

      await prisma.order.updateMany({ where: { id: { in: orderIds } }, data: { status: 'SHIPPING' } });
      const count = mine().length;
      await sweep(hours(72));
      expect(mine()).toHaveLength(count);
    });

    it('ban đêm không nhắn, 8 giờ sáng mới gửi', async () => {
      const o = await lateOrder();
      await sweep(vn('1970-12-26T23:00'));
      await sweep(vn('1970-12-27T07:59'));
      expect(mine()).toEqual([]);
      await sweep(vn('1970-12-27T08:00'));
      expect(mine().map((s) => s.body.order.code)).toEqual([o.code]);
    });

    it('lệch tổng tiền chưa rời kho: báo ngay; đã rời kho thì không', async () => {
      const o = await lateOrder({ createdAt: ago(1), pancakeAttention: MISMATCH, pancakeAttentionAt: ago(1) });
      await lateOrder({ status: 'SHIPPING', pancakeAttention: MISMATCH, pancakeAttentionAt: ago(1) });
      await sweep(NOW);
      expect(mine().map((s) => s.body.order.code)).toEqual([o.code]);
      expect(mine()[0]!.body.text).toContain('Đơn cần kiểm tiền');
    });

    it('đơn thử, đơn hẹn giao sau, đơn chờ tiền, đơn gian đối tác còn trong hạn: không báo', async () => {
      await lateOrder({ userId: adminId });
      await lateOrder({ guestPhone: staffPhone });
      await lateOrder({ note: 'thử [PILOT]' });
      await lateOrder({ shippingAddress: { food: { date: '1970-12-31' } } });
      await lateOrder({ status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER' });
      await lateOrder({ fulfiller: 'MERCHANT', merchantAcceptedAt: ago(29) });
      await lateOrder({ deletedAt: ago(1) });
      await sweep(NOW);
      expect(mine()).toEqual([]);
    });

    it('cờ tắt thì không xếp tin', async () => {
      await prisma.systemConfig.update({ where: { key: LATE_FLAG }, data: { value: false } });
      await lateOrder();
      expect(await cron().run(NOW)).toBe('DISABLED');
      expect(await rows()).toEqual([]);
    });
  });
});
