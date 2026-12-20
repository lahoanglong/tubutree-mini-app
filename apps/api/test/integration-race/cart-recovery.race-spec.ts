import { PrismaService } from '../../src/prisma/prisma.service';
import { CartRecoveryService } from '../../src/modules/lifecycle/cart-recovery.service';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createOrder, createRealUser, createUser, randCode, warmPool } from './helpers';

/**
 * Nhắc giỏ an toàn trên Postgres THẬT: hai lượt chạy chồng nhau vẫn chỉ một dòng và một tin mỗi giỏ, giỏ đã nhắc không nhắc lại trong thời
 * gian chờ dù khách sửa giỏ, tin tới hạn ban đêm chỉ đi khi mở khung giờ, khách đã đặt đơn thì huỷ. Mốc giờ đặt năm 2030 để giỏ của spec
 * khác (mốc thật) không lọt vào khung.
 */
const HOUR = 3_600_000;
const vn = (iso: string) => new Date(`${iso}+07:00`);

function config(values: Record<string, unknown> = {}): SystemConfigService {
  const all: Record<string, unknown> = { 'remarketing.cart_recovery_safe_enabled': true, ...values };
  return { get: async <T>(key: string, fallback?: T) => (key in all ? all[key] : fallback) as T } as unknown as SystemConfigService;
}

describe('CartRecoveryService (real Postgres)', () => {
  let prisma: PrismaService;
  const tag = randCode(8);
  let variationId: string;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const product = await prisma.product.create({
      data: { pancakeId: `cr-p-${tag}`, brand: 'IT', slug: `cr-sp-${tag.toLowerCase()}`, name: `SP CR ${tag}`, description: 'IT', basePrice: 50_000, isActive: true, approvalStatus: 'APPROVED', thumbnail: 'https://img.test/x.jpg' },
    });
    const v = await prisma.variation.create({
      data: { pancakeId: `cr-v-${tag}`, productId: product.id, sku: `CR-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: 50_000, stock: 100, isActive: true },
    });
    variationId = v.id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function cartFor(userId: string, updatedAt: Date) {
    const cart = await prisma.cart.create({ data: { userId, updatedAt } });
    await prisma.cartItem.create({ data: { cartId: cart.id, variationId, quantity: 2 } });
    return cart;
  }

  function service(notify: jest.Mock, values?: Record<string, unknown>) {
    return new CartRecoveryService(prisma, config(values), { notify } as unknown as NotificationsService);
  }

  it('hai lượt chạy song song: mỗi giỏ đúng một dòng SENT và một lời gọi notify (12 giỏ)', async () => {
    const now = vn('2030-03-15T10:00:00');
    const users = await Promise.all(Array.from({ length: 12 }, () => createRealUser(prisma)));
    const carts = await Promise.all(users.map((u) => cartFor(u.id, new Date(now.getTime() - 5 * HOUR))));
    const notify = jest.fn().mockResolvedValue(undefined);
    const a = service(notify);
    const b = service(notify);

    await Promise.all([a.runOnce(now), b.runOnce(now), a.runOnce(now)]);

    const ids = carts.map((c) => c.id);
    const rows = await prisma.cartRecoveryReminder.findMany({ where: { cartId: { in: ids } } });
    expect(rows).toHaveLength(12);
    expect(rows.every((r) => r.status === 'SENT')).toBe(true);
    const mine = notify.mock.calls.filter((c) => users.some((u) => u.id === c[0]));
    expect(mine).toHaveLength(12);
    expect(new Set(mine.map((c) => c[0])).size).toBe(12);
    expect(mine[0][1]).toBe('CART_ABANDONED');
    expect(mine[0][3]).toEqual({ dedupeKey: expect.stringMatching(/^cart-recovery:/) });

    // Đánh dấu cho đường cũ mà không làm giỏ trông như vừa sửa.
    const after = await prisma.cart.findUniqueOrThrow({ where: { id: carts[0].id } });
    expect(after.updatedAt).toEqual(carts[0].updatedAt);
    expect(after.abandonRemindedAt!.getTime()).toBeGreaterThanOrEqual(now.getTime());
  }, 60_000);

  it('dòng PENDING cũ hơn thời gian chờ (cờ tổng tắt lâu) không sinh dòng thứ hai; lô vẫn chạy và gửi đúng một tin', async () => {
    const now = vn('2030-09-20T10:00:00');
    const u = await createRealUser(prisma);
    const cart = await cartFor(u.id, new Date(now.getTime() - 5 * HOUR));
    await prisma.cartRecoveryReminder.create({
      data: { cartId: cart.id, abandonedAt: new Date(now.getTime() - 10 * 24 * HOUR), dueAt: new Date(now.getTime() - 10 * 24 * HOUR), createdAt: new Date(now.getTime() - 10 * 24 * HOUR) },
    });
    const notify = jest.fn().mockResolvedValue(undefined);
    await service(notify).runOnce(now);
    expect(await prisma.cartRecoveryReminder.count({ where: { cartId: cart.id } })).toBe(1);
    expect(notify.mock.calls.filter((c) => c[0] === u.id)).toHaveLength(1);
    expect((await prisma.cartRecoveryReminder.findFirstOrThrow({ where: { cartId: cart.id } })).status).toBe('SENT');
  }, 60_000);

  it('đã nhắc thì không nhắc lại trong thời gian chờ, kể cả khi khách sửa giỏ rồi bỏ tiếp', async () => {
    const now = vn('2030-04-10T10:00:00');
    const u = await createRealUser(prisma);
    const cart = await cartFor(u.id, new Date(now.getTime() - 6 * HOUR));
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = service(notify);
    await svc.runOnce(now);
    expect(notify.mock.calls.filter((c) => c[0] === u.id)).toHaveLength(1);

    // Khách sửa giỏ 1 giờ sau, rồi lại bỏ quên hơn 4 giờ.
    await prisma.cart.update({ where: { id: cart.id }, data: { updatedAt: new Date(now.getTime() + HOUR) } });
    await svc.runOnce(new Date(now.getTime() + 6 * HOUR + 30 * 60_000));
    await svc.runOnce(vn('2030-04-11T11:00:00'));
    expect(notify.mock.calls.filter((c) => c[0] === u.id)).toHaveLength(1);
    expect(await prisma.cartRecoveryReminder.count({ where: { cartId: cart.id } })).toBe(1);
  }, 60_000);

  it('bỏ quên ban đêm: xếp hàng nhưng không gửi lúc 23:00, gửi trong khung sáng hôm sau', async () => {
    const night = vn('2030-05-20T23:00:00');
    const u = await createRealUser(prisma);
    const cart = await cartFor(u.id, new Date(night.getTime() - 5 * HOUR));
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = service(notify);

    const r1 = await svc.runOnce(night);
    expect(r1?.queued).toBeGreaterThanOrEqual(1);
    expect(notify.mock.calls.filter((c) => c[0] === u.id)).toHaveLength(0);
    const row = await prisma.cartRecoveryReminder.findFirstOrThrow({ where: { cartId: cart.id } });
    expect(row.status).toBe('PENDING');
    expect(row.dueAt.getTime()).toBeGreaterThanOrEqual(vn('2030-05-21T09:00:00').getTime());
    expect(row.dueAt.getTime()).toBeLessThan(vn('2030-05-21T10:00:00').getTime());

    await svc.runOnce(vn('2030-05-21T08:30:00'));
    expect(notify.mock.calls.filter((c) => c[0] === u.id)).toHaveLength(0);
    await svc.runOnce(vn('2030-05-21T10:00:00'));
    expect(notify.mock.calls.filter((c) => c[0] === u.id)).toHaveLength(1);
  }, 60_000);

  it('khách đặt đơn sau khi bỏ giỏ: huỷ ORDERED, không gửi', async () => {
    const night = vn('2030-06-01T22:00:00');
    const u = await createRealUser(prisma);
    const cart = await cartFor(u.id, new Date(night.getTime() - 5 * HOUR));
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = service(notify);
    await svc.runOnce(night);
    await createOrder(prisma, { userId: u.id, createdAt: vn('2030-06-02T07:00:00') });

    await svc.runOnce(vn('2030-06-02T10:00:00'));
    expect(notify.mock.calls.filter((c) => c[0] === u.id)).toHaveLength(0);
    const row = await prisma.cartRecoveryReminder.findFirstOrThrow({ where: { cartId: cart.id } });
    expect(row).toMatchObject({ status: 'CANCELLED', reason: 'ORDERED' });
  }, 60_000);

  it('giỏ khách chưa đăng nhập (guest_) và giỏ mới hơn ngưỡng 4 giờ không vào hàng đợi; cờ tắt thì không làm gì', async () => {
    const now = vn('2030-07-01T10:00:00');
    const guest = await createUser(prisma, { zaloId: `guest_${randCode(10)}` });
    const fresh = await createRealUser(prisma);
    const old = await createRealUser(prisma);
    const guestCart = await cartFor(guest.id, new Date(now.getTime() - 6 * HOUR));
    const freshCart = await cartFor(fresh.id, new Date(now.getTime() - 3 * HOUR));
    const oldCart = await cartFor(old.id, new Date(now.getTime() - 6 * HOUR));
    const notify = jest.fn().mockResolvedValue(undefined);
    const mine = [guestCart.id, freshCart.id, oldCart.id];

    expect(await service(notify, { 'remarketing.cart_recovery_safe_enabled': false }).runOnce(now)).toBeNull();
    expect(await prisma.cartRecoveryReminder.count({ where: { cartId: { in: mine } } })).toBe(0);

    await service(notify).runOnce(now);
    const rows = await prisma.cartRecoveryReminder.findMany({ where: { cartId: { in: mine } } });
    expect(rows.map((r) => r.cartId)).toEqual([oldCart.id]);
  }, 60_000);

  it('notify lỗi: trả về PENDING, thử lại sau với cùng dedupeKey (tin trong app đã lưu thì không lưu bản thứ hai)', async () => {
    const now = vn('2030-08-01T10:00:00');
    const u = await createRealUser(prisma);
    const cart = await cartFor(u.id, new Date(now.getTime() - 5 * HOUR));
    const notify = jest.fn().mockImplementation(async (userId: string) => {
      if (userId === u.id && notify.mock.calls.filter((c) => c[0] === u.id).length === 1) throw new Error('db blip');
    });
    const svc = service(notify);
    await svc.runOnce(now);
    const row = await prisma.cartRecoveryReminder.findFirstOrThrow({ where: { cartId: cart.id } });
    expect(row).toMatchObject({ status: 'PENDING', attempts: 1 });
    // Dấu cho đường cũ được trả về như trước khi nhận việc, để lần thử lại không bị huỷ REMINDED.
    expect((await prisma.cart.findUniqueOrThrow({ where: { id: cart.id } })).abandonRemindedAt).toBeNull();

    await svc.runOnce(new Date(now.getTime() + 31 * 60_000));
    const calls = notify.mock.calls.filter((c) => c[0] === u.id);
    expect(calls).toHaveLength(2);
    expect(calls[0][3]).toEqual(calls[1][3]);
    expect((await prisma.cartRecoveryReminder.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('SENT');
  }, 60_000);
});
