import { Logger } from '@nestjs/common';
import { RESTOCK_GUEST_CONSENT_VERSION, RESTOCK_GUEST_KEEP_DAYS } from '@tubutree/shared-types';
import { hashIp } from '../../src/common/ip-hash';
import { RestockAlertsService, RESTOCK_ALERT_ENABLED_KEY, RESTOCK_MAX_PENDING_PER_USER } from '../../src/modules/restock-alerts/restock-alerts.service';
import { RestockGuestCron } from '../../src/modules/restock-alerts/restock-guest.cron';
import {
  RESTOCK_GUEST_DEVICE_DAILY_CAP,
  RESTOCK_GUEST_ENABLED_KEY,
  RESTOCK_GUEST_IP_DAILY_CAP,
  RESTOCK_GUEST_LIMIT,
  RESTOCK_GUEST_WAITERS_PAGE,
  RestockGuestService,
} from '../../src/modules/restock-alerts/restock-guest.service';
import { RestockPlannerService } from '../../src/modules/restock-alerts/restock-planner.service';
import { AccountDeletionService } from '../../src/modules/users/account-deletion.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createUser, deleteItData, uniquePhone, warmPool } from './helpers';

const DAY = 86_400_000;
const SECRET = 'it-secret-it-secret-it-secret-it-secret';

/** Khách chưa đăng nhập để lại số ở món hết hàng, trên Postgres THẬT: chống lặp, trần lượt, chuyển sang tài khoản, xoá quá hạn, log sạch số. */
describe('restock guest: để lại số khi hết hàng (real Postgres)', () => {
  let prisma: PrismaService;
  let svc: RestockGuestService;
  const flags: Record<string, unknown> = {};
  const userIds: string[] = [];
  const productIds: string[] = [];
  const config = { get: async (k: string, fb: unknown) => (k in flags ? flags[k] : fb) } as never;
  const env = { get: () => SECRET } as never;

  let seq = 0;
  const meta = () => ({ deviceId: `it-device-${Date.now()}-${++seq}`, ip: `it-ip-${Date.now()}-${seq}` });
  const letters = () => Array.from({ length: 8 }, () => 'abcdefghjkmnpqrstuvwyz'[Math.floor(Math.random() * 22)]).join('');
  const input = (variationId: string, phone: string, over: { website?: string } = {}) => ({ variationId, phone, consentVersion: RESTOCK_GUEST_CONSENT_VERSION, ...over });
  const rowsOf = (phone: string) => prisma.restockGuestAlert.findMany({ where: { phone } });

  async function product(stock: number[] = [0], over: { fulfilment?: 'TUBU' | 'MERCHANT'; isActive?: boolean } = {}) {
    const tag = letters();
    const p = await prisma.product.create({
      data: {
        brand: `Hãng ${tag}`,
        slug: `itrg-${tag}`,
        name: `Báo hàng ${tag}`,
        description: 'IT',
        basePrice: 100_000,
        fulfilment: over.fulfilment ?? 'TUBU',
        isActive: over.isActive ?? true,
        variations: { create: stock.map((s, i) => ({ sku: `ITRG-${tag}-${i}`, name: `Loại ${i}`, attributes: {}, retailPrice: 100_000, stock: s })) },
      },
      include: { variations: { orderBy: { sku: 'asc' } } },
    });
    productIds.push(p.id);
    return p;
  }
  async function user(data: Parameters<typeof createUser>[1]) {
    const u = await createUser(prisma, data);
    userIds.push(u.id);
    return u;
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    svc = new RestockGuestService(prisma, config, env);
  });
  beforeEach(() => {
    flags[RESTOCK_GUEST_ENABLED_KEY] = true;
    flags[RESTOCK_ALERT_ENABLED_KEY] = true;
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await deleteItData(prisma, { userIds, productIds });
    await prisma.restockGuestCounter.deleteMany({});
    await prisma.$disconnect();
  });

  it('gửi lặp và 8 lượt cùng lúc: một dòng, phản hồi y hệt lần đầu, không gia hạn ngày giữ', async () => {
    const v = (await product()).variations[0]!;
    const phone = uniquePhone();
    const t0 = new Date(Date.now() - 5 * DAY);
    const first = await svc.register(meta(), input(v.id, phone), t0);
    const again = await Promise.all(Array.from({ length: 8 }, () => svc.register(meta(), input(v.id, phone))));
    for (const r of again) expect(r).toEqual(first);
    expect(first).toEqual({ ok: true });
    const rows = await rowsOf(phone);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ variationId: v.id, consentVersion: RESTOCK_GUEST_CONSENT_VERSION, createdAt: t0 });
  });

  it('số đã chờ đủ trần món: phản hồi vẫn như thành công, không ghi thêm, kể cả khi gửi cùng lúc', async () => {
    const p = await product(Array.from({ length: RESTOCK_MAX_PENDING_PER_USER + 4 }, () => 0));
    const phone = uniquePhone();
    const out = await Promise.all(p.variations.map((v) => svc.register(meta(), input(v.id, phone))));
    for (const r of out) expect(r).toEqual({ ok: true });
    expect(await rowsOf(phone)).toHaveLength(RESTOCK_MAX_PENDING_PER_USER);
  });

  it.each([
    ['IP', RESTOCK_GUEST_IP_DAILY_CAP, (m: ReturnType<typeof meta>) => ({ ...meta(), ip: m.ip })],
    ['thiết bị', RESTOCK_GUEST_DEVICE_DAILY_CAP, (m: ReturnType<typeof meta>) => ({ ...meta(), deviceId: m.deviceId })],
  ])('quá trần theo %s: đúng %i lượt lọt khi bấm cùng lúc, lượt trùng số cũng bị đếm, hôm sau mở lại', async (_n, cap, same) => {
    const v = (await product()).variations[0]!;
    const phone = uniquePhone();
    const base = meta();
    const now = new Date();
    const res = await Promise.allSettled(Array.from({ length: cap + 5 }, () => svc.register(same(base), input(v.id, phone), now)));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(cap);
    for (const r of res) if (r.status === 'rejected') expect(r.reason.getResponse()).toMatchObject({ statusCode: 403, code: RESTOCK_GUEST_LIMIT });
    await expect(svc.register(same(base), input(v.id, uniquePhone()), new Date(now.getTime() + DAY))).resolves.toEqual({ ok: true });
  });

  it('trần thiết bị chặn thì lượt của IP không bị trừ; bảng đếm không chứa IP hay thiết bị thô', async () => {
    const v = (await product()).variations[0]!;
    const m = meta();
    for (let i = 0; i < RESTOCK_GUEST_DEVICE_DAILY_CAP + 3; i++) await svc.register(m, input(v.id, uniquePhone())).catch(() => undefined);
    const ipRow = await prisma.restockGuestCounter.findFirstOrThrow({ where: { key: `ip:${hashIp(m.ip, SECRET, 'restock-guest-ip')}` } });
    expect(ipRow.count).toBe(RESTOCK_GUEST_DEVICE_DAILY_CAP);
    const dump = JSON.stringify(await prisma.restockGuestCounter.findMany());
    expect(dump).not.toContain(m.ip);
    expect(dump).not.toContain(m.deviceId);
  });

  it('ô bẫy có chữ: cùng câu từ chối với quá trần, không ghi', async () => {
    const v = (await product()).variations[0]!;
    const phone = uniquePhone();
    await expect(svc.register(meta(), input(v.id, phone, { website: 'http://x' }))).rejects.toMatchObject({ response: { code: RESTOCK_GUEST_LIMIT } });
    expect(await rowsOf(phone)).toEqual([]);
  });

  it('còn hàng 409; món ẩn và hàng gian hàng tự giao 404; không ghi dòng nào', async () => {
    const phone = uniquePhone();
    const inStock = await product([3]);
    const hidden = await product([0], { isActive: false });
    const merchant = await product([0], { fulfilment: 'MERCHANT' });
    await expect(svc.register(meta(), input(inStock.variations[0]!.id, phone))).rejects.toMatchObject({ status: 409 });
    for (const p of [hidden, merchant]) await expect(svc.register(meta(), input(p.variations[0]!.id, phone))).rejects.toMatchObject({ status: 404 });
    expect(await rowsOf(phone)).toEqual([]);
    expect(await svc.enabledForProduct(merchant.id)).toBe(false);
    expect(await svc.enabledForProduct(inStock.id)).toBe(true);
  });

  it.each([RESTOCK_GUEST_ENABLED_KEY, RESTOCK_ALERT_ENABLED_KEY])('tắt %s: 404, không ghi, kế hoạch nhập hàng không có trường mới', async (key) => {
    const p = await product();
    const v = p.variations[0]!;
    await svc.register(meta(), input(v.id, uniquePhone()));
    flags[key] = false;
    const phone = uniquePhone();
    await expect(svc.register(meta(), input(v.id, phone))).rejects.toMatchObject({ status: 404 });
    expect(await rowsOf(phone)).toEqual([]);
    expect(await svc.enabledForProduct(p.id)).toBe(false);
    const stat = (await new RestockPlannerService(prisma, svc).inputs()).find((s) => s.variationId === v.id)!;
    expect(stat.waiting).toBe(0);
    expect(stat).not.toHaveProperty('guestWaiting');
  });

  it('kế hoạch nhập hàng cộng người chờ chưa đăng nhập; danh sách chỉ có số đã che, lật trang đủ và không lặp', async () => {
    const v = (await product()).variations[0]!;
    const n = RESTOCK_GUEST_WAITERS_PAGE + 3;
    const phones = Array.from({ length: n }, () => uniquePhone());
    await prisma.restockGuestAlert.createMany({ data: phones.map((phone) => ({ phone, variationId: v.id, consentVersion: 'it' })) });
    const u = await user({ phone: uniquePhone() });
    await prisma.restockAlert.create({ data: { userId: u.id, variationId: v.id } });
    const stat = (await new RestockPlannerService(prisma, svc).inputs()).find((s) => s.variationId === v.id)!;
    expect(stat).toMatchObject({ waiting: n + 1, guestWaiting: n });

    const p1 = await svc.waiters(v.id);
    const p2 = await svc.waiters(v.id, p1.nextCursor!);
    expect([p1.total, p1.items.length, p2.items.length, p2.nextCursor]).toEqual([n, RESTOCK_GUEST_WAITERS_PAGE, 3, null]);
    const dump = JSON.stringify([p1, p2]);
    for (const phone of phones) expect(dump).not.toContain(phone);
    expect(p1.items[0]!.phoneMasked).toMatch(/^\d{3}\*{4}\d{3}$/);
  });

  describe('chuyển sang tài khoản', () => {
    it('xác minh đúng số SAU khi để lại: thành đăng ký thường, giữ ngày gửi, xoá dòng khách; hai lượt quét cùng lúc không nhân đôi', async () => {
      const p = await product([0, 0]);
      const phone = uniquePhone();
      const t0 = new Date(Date.now() - 3 * DAY);
      for (const v of p.variations) await svc.register(meta(), input(v.id, phone), t0);
      const u = await user({ phone, phoneVerifiedAt: new Date() });
      await prisma.restockAlert.create({ data: { userId: u.id, variationId: p.variations[0]!.id } });
      await Promise.all([svc.convertVerified(), svc.convertVerified()]);
      expect(await rowsOf(phone)).toEqual([]);
      const alerts = await prisma.restockAlert.findMany({ where: { userId: u.id } });
      expect(alerts).toHaveLength(2);
      expect(alerts.find((a) => a.variationId === p.variations[1]!.id)).toMatchObject({ createdAt: t0, notifiedAt: null });
      expect((await new RestockAlertsService(prisma, config).status(p.id, u.id)).variationIds).toHaveLength(2);
    });

    it('không chuyển: số chưa xác minh, xác minh TRƯỚC khi có người để lại số, tài khoản bị khoá', async () => {
      const v = (await product()).variations[0]!;
      const cases = [
        { phoneVerifiedAt: null },
        { phoneVerifiedAt: new Date(Date.now() - DAY) },
        { phoneVerifiedAt: new Date(Date.now() + 60_000), isBlocked: true },
      ];
      for (const over of cases) {
        const phone = uniquePhone();
        const u = await user({ phone, ...over });
        await svc.register(meta(), input(v.id, phone));
        await svc.convertVerified();
        expect(await rowsOf(phone)).toHaveLength(1);
        expect(await prisma.restockAlert.count({ where: { userId: u.id } })).toBe(0);
      }
    });

    it('cờ tắt: không chuyển', async () => {
      const v = (await product()).variations[0]!;
      const phone = uniquePhone();
      await svc.register(meta(), input(v.id, phone));
      const u = await user({ phone, phoneVerifiedAt: new Date(Date.now() + 60_000) });
      flags[RESTOCK_GUEST_ENABLED_KEY] = false;
      expect(await svc.convertVerified()).toBe(0);
      expect(await prisma.restockAlert.count({ where: { userId: u.id } })).toBe(0);
    });
  });

  it('xoá số đủ 90 ngày cả khi cờ tắt; dòng còn hạn giữ nguyên; dòng quá hạn chưa kịp xoá cũng không đếm, không chuyển', async () => {
    const v = (await product()).variations[0]!;
    const now = new Date();
    const [old, fresh] = [uniquePhone(), uniquePhone()];
    await svc.register(meta(), input(v.id, old), new Date(now.getTime() - RESTOCK_GUEST_KEEP_DAYS * DAY));
    await svc.register(meta(), input(v.id, fresh), new Date(now.getTime() - RESTOCK_GUEST_KEEP_DAYS * DAY + 60_000));
    const u = await user({ phone: old, phoneVerifiedAt: now });
    expect((await svc.waiters(v.id, undefined, now)).total).toBe(1);
    await svc.convertVerified(now);
    expect(await prisma.restockAlert.count({ where: { userId: u.id } })).toBe(0);
    flags[RESTOCK_GUEST_ENABLED_KEY] = false;
    expect(await svc.purgeExpired(now)).toBeGreaterThanOrEqual(1);
    expect(await rowsOf(old)).toEqual([]);
    expect(await rowsOf(fresh)).toHaveLength(1);
    expect(await prisma.restockGuestCounter.count({ where: { dayKey: { lt: new Date(now.getTime() - 3 * DAY) } } })).toBe(0);
  });

  it('xoá tài khoản: số để lại lúc chưa đăng nhập cũng bị xoá, số người khác giữ nguyên', async () => {
    const v = (await product()).variations[0]!;
    const [mine, other] = [uniquePhone(), uniquePhone()];
    const u = await user({ phone: mine });
    for (const phone of [mine, other]) await svc.register(meta(), input(v.id, phone));
    const deletion = new AccountDeletionService(prisma) as unknown as { anonymize(t: unknown, id: string, r: string, n: Date): Promise<void> };
    await prisma.$transaction((tx) => deletion.anonymize(tx, u.id, 'it-req', new Date()));
    expect(await rowsOf(mine)).toEqual([]);
    expect(await rowsOf(other)).toHaveLength(1);
  });

  it('log không có số điện thoại: cả lượt chạy tốt lẫn khi lỗi mang số trong thông báo', async () => {
    const out: string[] = [];
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...a: unknown[]) => void out.push(a.map((x) => (x instanceof Error ? `${x.message}${x.stack}` : JSON.stringify(x))).join(' ')));
    }
    const v = (await product()).variations[0]!;
    const phone = uniquePhone();
    await svc.register(meta(), input(v.id, phone));
    await user({ phone, phoneVerifiedAt: new Date(Date.now() + 60_000) });
    await new RestockGuestCron(prisma, svc).sweep();
    expect(await rowsOf(phone)).toEqual([]);
    expect(out.join('\n')).toContain('chuyển');

    jest.spyOn(svc, 'convertVerified').mockRejectedValueOnce(new Error(`Key (phone)=(${phone}) already exists`));
    await new RestockGuestCron(prisma, svc).sweep();
    expect(out.join('\n')).toContain('Dọn số báo hàng về lỗi');
    expect(out.join('\n')).not.toContain(phone);
  });
});
