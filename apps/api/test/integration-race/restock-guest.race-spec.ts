import { Logger } from '@nestjs/common';
import { RESTOCK_GUEST_CONSENT_VERSION, RESTOCK_GUEST_KEEP_DAYS } from '@tubutree/shared-types';
import { hashIp } from '../../src/common/ip-hash';
import { MSS_FLAG_KEYS } from '../../src/modules/integrations/mss/mss-flag-keys';
import { RestockAlertsService, RESTOCK_ALERT_ENABLED_KEY, RESTOCK_MAX_PENDING_PER_USER } from '../../src/modules/restock-alerts/restock-alerts.service';
import { RestockGuestCron } from '../../src/modules/restock-alerts/restock-guest.cron';
import {
  RESTOCK_GUEST_AUDIT,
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
    await prisma.adminAuditLog.deleteMany({ where: { targetType: 'RESTOCK_GUEST_ALERT' } });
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
    expect(await svc.forProduct(merchant.id)).toBeNull();
    expect(await svc.forProduct(inStock.id)).toEqual({ guestEnabled: true, guestCategoryId: null });
  });

  it('nhóm để gợi ý món thay: lấy nhóm con khi gán cả cha lẫn con, bỏ nhóm đã xoá; cờ danh mục MSS bật thì theo nhóm MSS đã xuất bản', async () => {
    const tag = letters();
    const [parent, leaf, mss] = [`itrg-cha-${tag}`, `itrg-con-${tag}`, `itrg-mss-${tag}`];
    const p = await product();
    try {
      await prisma.category.create({ data: { id: parent, name: parent, slug: parent } });
      await prisma.category.create({ data: { id: leaf, name: leaf, slug: leaf, parentId: parent } });
      await prisma.category.create({ data: { id: mss, name: mss, slug: mss } });
      await prisma.product.update({ where: { id: p.id }, data: { categoryIds: ['itrg-da-xoa', parent, leaf] } });
      expect(await svc.forProduct(p.id)).toEqual({ guestEnabled: true, guestCategoryId: leaf });
      await prisma.productMssEnrichment.create({
        data: { productId: p.id, pancakeProductId: tag, state: 'published', payload: {}, contentVersion: 1, mssUpdatedAt: new Date(), sha256: tag, categoryOverride: true, categoryIds: [mss] },
      });
      expect((await svc.forProduct(p.id))!.guestCategoryId).toBe(leaf);
      flags[MSS_FLAG_KEYS.catalogEnrichment] = true;
      expect((await svc.forProduct(p.id))!.guestCategoryId).toBe(mss);
    } finally {
      delete flags[MSS_FLAG_KEYS.catalogEnrichment];
      await prisma.category.deleteMany({ where: { id: { in: [leaf, mss] } } });
      await prisma.category.deleteMany({ where: { id: parent } });
    }
  });

  it.each([RESTOCK_GUEST_ENABLED_KEY, RESTOCK_ALERT_ENABLED_KEY])('tắt %s: 404, không ghi, kế hoạch nhập hàng không có trường mới', async (key) => {
    const p = await product();
    const v = p.variations[0]!;
    await svc.register(meta(), input(v.id, uniquePhone()));
    flags[key] = false;
    const phone = uniquePhone();
    await expect(svc.register(meta(), input(v.id, phone))).rejects.toMatchObject({ status: 404 });
    expect(await rowsOf(phone)).toEqual([]);
    expect(await svc.forProduct(p.id)).toBeNull();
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

  it('hàng về rồi hết lại: người chờ đợt trước không còn cộng vào đề xuất nhập; để lại số lần nữa thì chờ đợt mới', async () => {
    const v = (await product()).variations[0]!;
    const phone = uniquePhone();
    const t0 = new Date(Date.now() - 5 * DAY);
    await svc.register(meta(), input(v.id, phone), t0);
    const waiting = async () => (await new RestockPlannerService(prisma, svc).inputs()).find((s) => s.variationId === v.id)!;
    expect(await waiting()).toMatchObject({ waiting: 1, guestWaiting: 1 });
    await prisma.variation.update({ where: { id: v.id }, data: { stock: 5 } });
    await new RestockGuestCron(prisma, svc).sweep();
    await prisma.variation.update({ where: { id: v.id }, data: { stock: 0 } });
    expect(await waiting()).toMatchObject({ waiting: 0, guestWaiting: 0 });
    expect((await svc.waiters(v.id)).total).toBe(0);
    expect(await rowsOf(phone)).toHaveLength(1);

    await svc.register(meta(), input(v.id, phone));
    expect(await waiting()).toMatchObject({ waiting: 1, guestWaiting: 1 });
    const rows = await rowsOf(phone);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.createdAt.getTime()).toBeGreaterThan(t0.getTime());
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

    it('không vượt trần đăng ký đang chờ của tài khoản: nhận dòng cũ nhất trước, món đang chờ sẵn không chiếm suất, phần dư bị xoá', async () => {
      const p = await product(Array.from({ length: RESTOCK_MAX_PENDING_PER_USER + 2 }, () => 0));
      const ids = p.variations.map((v) => v.id);
      const phone = uniquePhone();
      const u = await user({ phone, phoneVerifiedAt: new Date() });
      const had = ids.slice(0, RESTOCK_MAX_PENDING_PER_USER - 1);
      await prisma.restockAlert.createMany({ data: had.map((variationId) => ({ userId: u.id, variationId })) });
      const [newer, older] = ids.slice(-2) as [string, string];
      await svc.register(meta(), input(had[0]!, phone), new Date(Date.now() - 4 * DAY));
      await svc.register(meta(), input(newer, phone), new Date(Date.now() - 2 * DAY));
      await svc.register(meta(), input(older, phone), new Date(Date.now() - 3 * DAY));
      await svc.convertVerified();
      const pending = (await prisma.restockAlert.findMany({ where: { userId: u.id, notifiedAt: null } })).map((a) => a.variationId);
      expect(pending).toHaveLength(RESTOCK_MAX_PENDING_PER_USER);
      expect(pending).toContain(older);
      expect(pending).not.toContain(newer);
      expect(await rowsOf(phone)).toEqual([]);
    });

    it('tài khoản đã được báo món đó sau ngày để lại số: không chờ lại, chỉ một tin như đã hứa', async () => {
      const v = (await product()).variations[0]!;
      const phone = uniquePhone();
      await svc.register(meta(), input(v.id, phone), new Date(Date.now() - 3 * DAY));
      const u = await user({ phone, phoneVerifiedAt: new Date() });
      await prisma.restockAlert.create({ data: { userId: u.id, variationId: v.id, createdAt: new Date(Date.now() - 2 * DAY), notifiedAt: new Date(Date.now() - DAY) } });
      await svc.convertVerified();
      expect(await prisma.restockAlert.count({ where: { userId: u.id, notifiedAt: null } })).toBe(0);
      expect(await rowsOf(phone)).toEqual([]);
    });

    it('đua với xoá tài khoản (khoá users trước, xoá số sau): không deadlock, không để lại đăng ký hay số', async () => {
      const v = (await product()).variations[0]!;
      const phone = uniquePhone();
      await svc.register(meta(), input(v.id, phone), new Date(Date.now() - DAY));
      const u = await user({ phone, phoneVerifiedAt: new Date() });
      let converting: Promise<unknown> = Promise.resolve();
      const deleting = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${u.id} FOR UPDATE`;
        converting = svc.convertVerified();
        converting.catch(() => undefined);
        await new Promise((r) => setTimeout(r, 500));
        await tx.restockGuestAlert.deleteMany({ where: { phone } });
        await tx.user.update({ where: { id: u.id }, data: { phone: null, phoneVerifiedAt: null } });
      });
      const [del] = await Promise.allSettled([deleting]);
      const [conv] = await Promise.allSettled([converting]);
      expect([del.status, conv!.status]).toEqual(['fulfilled', 'fulfilled']);
      expect(await rowsOf(phone)).toEqual([]);
      expect(await prisma.restockAlert.count({ where: { userId: u.id } })).toBe(0);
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

  describe('kho gọi khách: xem số, đã báo, hoàn tác', () => {
    const logsOf = (id: string) => prisma.adminAuditLog.findMany({ where: { targetIds: { has: id } }, orderBy: { createdAt: 'asc' } });
    const waitingRow = async (stock = 0) => {
      const v = (await product([0])).variations[0]!;
      const phone = uniquePhone();
      await svc.register(meta(), input(v.id, phone));
      if (stock > 0) await prisma.variation.update({ where: { id: v.id }, data: { stock } });
      return { v, phone, id: (await rowsOf(phone))[0]!.id };
    };

    it('hàng về, cron đã đóng lượt chờ: khách vẫn ở danh sách cần báo; hàng hết lại thì không', async () => {
      const { v, id } = await waitingRow(4);
      await svc.markRestocked();
      const mine = async () => (await svc.ready()).rows.find((r) => r.variationId === v.id);
      expect(await mine()).toMatchObject({ sku: v.sku, count: 1 });
      expect((await svc.waiters(v.id)).items.map((i) => i.id)).toEqual([id]);
      await prisma.variation.update({ where: { id: v.id }, data: { stock: 0 } });
      expect(await mine()).toBeUndefined();
      expect((await svc.waiters(v.id)).total).toBe(0);
    });

    it('xem số: mỗi lần một dòng nhật ký có người, dòng, giờ; nhật ký không chứa số', async () => {
      const { v, phone, id } = await waitingRow();
      const res = await Promise.all(['it-kho-a', 'it-kho-b', 'it-kho-a'].map((a) => svc.revealPhone(a, id)));
      for (const r of res) expect(r).toEqual({ phone });
      const logs = await logsOf(id);
      expect(logs.map((l) => l.actorId).sort()).toEqual(['it-kho-a', 'it-kho-a', 'it-kho-b']);
      for (const l of logs) {
        expect(l).toMatchObject({ action: RESTOCK_GUEST_AUDIT.view, targetType: 'RESTOCK_GUEST_ALERT', targetIds: [id], payload: { variationId: v.id } });
        expect(Math.abs(l.createdAt.getTime() - Date.now())).toBeLessThan(60_000);
      }
      // Bỏ số 0 đầu để bắt cả dạng +84.
      expect(JSON.stringify(logs)).not.toContain(phone.slice(1));
    });

    it('không ghi được nhật ký thì không trả số', async () => {
      const { id } = await waitingRow();
      await expect(svc.revealPhone(null as never, id)).rejects.toThrow();
      expect(await logsOf(id)).toEqual([]);
    });

    it('hai người bấm Đã báo cùng lúc: một người ghi được, một dòng nhật ký, dòng rời danh sách và kế hoạch nhập', async () => {
      const { v, phone, id } = await waitingRow();
      const out = await Promise.all(['it-kho-a', 'it-kho-b'].map((a) => svc.markContacted(a, id)));
      expect(out.map((r) => r.contactedBy).sort()).toEqual(['me', 'other']);
      const logs = await logsOf(id);
      expect(logs.map((l) => l.action)).toEqual([RESTOCK_GUEST_AUDIT.contacted]);
      expect(JSON.stringify(logs)).not.toContain(phone.slice(1));
      expect((await prisma.restockGuestAlert.findUniqueOrThrow({ where: { id } })).contactedById).toBe(logs[0]!.actorId);
      expect((await svc.waiters(v.id)).total).toBe(0);
      expect((await svc.waitingCounts())!.get(v.id)).toBeUndefined();
      await expect(svc.revealPhone('it-kho-b', id)).rejects.toMatchObject({ status: 409 });
    });

    it('hoàn tác: chỉ người đã đánh dấu; dòng trở lại; bấm hai lần không ghi thêm nhật ký', async () => {
      const { v, id } = await waitingRow(2);
      await svc.markContacted('it-kho-a', id);
      expect(await svc.markContacted('it-kho-a', id)).toEqual({ contactedBy: 'me' });
      expect((await svc.ready()).rows.some((r) => r.variationId === v.id)).toBe(false);
      await expect(svc.undoContacted('it-kho-b', id)).rejects.toMatchObject({ status: 409 });
      await Promise.all([svc.undoContacted('it-kho-a', id), svc.undoContacted('it-kho-a', id)]);
      expect((await svc.waiters(v.id)).items.map((i) => i.id)).toEqual([id]);
      expect((await logsOf(id)).map((l) => l.action)).toEqual([RESTOCK_GUEST_AUDIT.contacted, RESTOCK_GUEST_AUDIT.undo]);
    });

    it('khách đã được báo: xác minh số thì không chờ lại trong tài khoản; để lại số lần nữa thì chờ đợt mới', async () => {
      const a = await waitingRow();
      await svc.markContacted('it-kho-a', a.id);
      const u = await user({ phone: a.phone, phoneVerifiedAt: new Date(Date.now() + 60_000) });
      await svc.convertVerified();
      expect(await rowsOf(a.phone)).toEqual([]);
      expect(await prisma.restockAlert.count({ where: { userId: u.id } })).toBe(0);

      const b = await waitingRow();
      await svc.markContacted('it-kho-a', b.id);
      await svc.register(meta(), input(b.v.id, b.phone));
      expect(await rowsOf(b.phone)).toEqual([expect.objectContaining({ id: b.id, contactedAt: null, contactedById: null })]);
      expect((await svc.waiters(b.v.id)).total).toBe(1);
    });

    it('cờ tắt, dòng không có hoặc quá 90 ngày: 404, không nhật ký; danh sách cần báo rỗng', async () => {
      const { v, id } = await waitingRow(1);
      const refused = async (rowId: string) => {
        const all = await Promise.allSettled([svc.revealPhone('it-kho-a', rowId), svc.markContacted('it-kho-a', rowId), svc.undoContacted('it-kho-a', rowId)]);
        for (const r of all) expect(r).toMatchObject({ status: 'rejected', reason: { status: 404 } });
      };
      await refused('khong-co');
      flags[RESTOCK_GUEST_ENABLED_KEY] = false;
      await refused(id);
      expect(await svc.ready()).toEqual({ rows: [] });
      flags[RESTOCK_GUEST_ENABLED_KEY] = true;
      await prisma.restockGuestAlert.update({ where: { id }, data: { createdAt: new Date(Date.now() - RESTOCK_GUEST_KEEP_DAYS * DAY) } });
      await refused(id);
      expect((await svc.ready()).rows.some((r) => r.variationId === v.id)).toBe(false);
      expect(await logsOf(id)).toEqual([]);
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
