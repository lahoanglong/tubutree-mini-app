import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { RemarketingService } from '../../src/modules/lifecycle/remarketing.service';
import { MssCartEventRecorder } from '../../src/modules/integrations/mss/mss-cart-event.recorder';
import { MssCartEventSender } from '../../src/modules/integrations/mss/mss-cart-event.sender';
import { MssClient } from '../../src/modules/integrations/mss/mss.client';
import { readMssEnv } from '../../src/modules/integrations/mss/mss-config';
import { MSS_CART_SINCE_KEY } from '../../src/modules/integrations/mss/mss-cart-event-types';
import type { MssHealthService } from '../../src/modules/integrations/mss/mss-health.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createOrder, createUser, deleteItData, randCode, setConfig, uniquePhone, warmPool } from './helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Tin nhắc giỏ bỏ quên không được tới khách đang mua: chạy CartService, job nhắc, recorder và sender thật trên Postgres. */
describe('Nhắc giỏ không tới khách đang mua (real Postgres)', () => {
  let prisma: PrismaService;
  let cartSvc: CartService;
  let remarketing: RemarketingService;
  let recorder: MssCartEventRecorder;
  let sender: MssCartEventSender;
  let notify: jest.Mock;
  let flagOn = true;
  const calls: string[] = [];
  const userIds: string[] = [];
  const productIds: string[] = [];
  const vars: { id: string; name: string }[] = [];

  const env = readMssEnv({
    MSS_BASE_URL: 'https://mss.example.test',
    MSS_KEY_ID: 'k1',
    MSS_OUTBOUND_SECRET: 'o'.repeat(43),
    MSS_INBOUND_SECRET: 'i'.repeat(43),
  } as NodeJS.ProcessEnv);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    await setConfig(prisma, 'remarketing.cart_abandon_min_hours', 6);
    await setConfig(prisma, 'remarketing.cart_abandon_max_hours', 72);
    await setConfig(prisma, MSS_CART_SINCE_KEY, new Date(Date.now() - 60 * DAY).toISOString());
    for (const label of ['A', 'B']) {
      const tag = randCode(6);
      const name = `Món ${label} ${tag}`;
      const p = await prisma.product.create({
        data: {
          brand: 'IT',
          slug: `itactive-${tag.toLowerCase()}`,
          name,
          description: 'IT',
          basePrice: 100_000,
          isActive: true,
          approvalStatus: 'APPROVED',
          variations: { create: { sku: `ITACT-${tag}`, name: 'Chai', attributes: {}, retailPrice: 100_000, stock: 50 } },
        },
        include: { variations: true },
      });
      productIds.push(p.id);
      vars.push({ id: p.variations[0]!.id, name });
    }
    const config = new SystemConfigService(prisma);
    const health = { assertCapability: async () => flagOn } as unknown as MssHealthService;
    const client = new MssClient(
      () => env,
      (async (_url: string, init: RequestInit) => {
        calls.push(String(init.body ?? ''));
        return new Response('{"status":"queued"}', { status: 202, headers: { 'content-type': 'application/json' } });
      }) as never,
    );
    cartSvc = new CartService(prisma, {} as never, config, {} as never, { record: jest.fn(), recordMany: jest.fn() } as never, {} as never);
    jest.spyOn(cartSvc, 'getCart').mockResolvedValue({} as never);
    jest.spyOn(cartSvc as unknown as { runAfterAdd: () => Promise<void> }, 'runAfterAdd').mockResolvedValue(undefined);
    recorder = new MssCartEventRecorder(prisma, health);
    sender = new MssCartEventSender(prisma, client, health);
    notify = jest.fn().mockResolvedValue(undefined);
    remarketing = new RemarketingService(prisma, config, { notify } as unknown as NotificationsService, recorder);
  });

  beforeEach(async () => {
    flagOn = true;
    calls.length = 0;
    notify.mockClear();
    await prisma.mssCartEvent.deleteMany({});
    await prisma.cart.deleteMany({ where: { userId: { in: userIds } } });
  });

  afterAll(async () => {
    await deleteItData(prisma, { userIds, productIds });
    await prisma?.$disconnect();
  });

  async function idleCart(idleMs = 7 * HOUR, remindedAt: Date | null = null) {
    const user = await createUser(prisma, {
      phone: uniquePhone('09'),
      phoneVerifiedAt: new Date(Date.now() - 30 * DAY),
      notifyPromo: true,
      notifyPromoAt: new Date(Date.now() - 10 * DAY),
      notifyOrderZalo: true,
      notifyOrderZaloAt: new Date(Date.now() - 10 * DAY),
      notifyOrderZaloSource: 'checkout',
    });
    userIds.push(user.id);
    const cart = await prisma.cart.create({
      data: { userId: user.id, items: { create: { variationId: vars[0]!.id, quantity: 2 } } },
      include: { items: true },
    });
    const at = new Date(Date.now() - idleMs);
    await prisma.$executeRaw`UPDATE "carts" SET "updatedAt" = ${at}, "abandonRemindedAt" = ${remindedAt} WHERE "id" = ${cart.id}`;
    return { user, cart, item: cart.items[0]!, at };
  }

  const read = (id: string) => prisma.cart.findUniqueOrThrow({ where: { id } });
  const rows = (userId: string) => prisma.mssCartEvent.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  const mine = (userId: string) => notify.mock.calls.filter((c) => c[0] === userId);

  it('đặt đơn 7 giờ trước, vừa thêm món: lượt nhắc không coi là bỏ giỏ', async () => {
    const c = await idleCart(7 * HOUR);
    await createOrder(prisma, { userId: c.user.id, createdAt: new Date(Date.now() - 7 * HOUR) });
    await cartSvc.addItem(c.user.id, { variationId: vars[1]!.id, quantity: 1 });
    await remarketing.sendCartAbandonReminders();
    expect(mine(c.user.id)).toHaveLength(0);
    expect(await rows(c.user.id)).toHaveLength(0);
  });

  it.each([
    ['bớt số lượng', (u: string, i: string) => cartSvc.updateItem(u, i, 1)],
    ['tăng số lượng', (u: string, i: string) => cartSvc.updateItem(u, i, 3)],
    ['xoá dòng', (u: string, i: string) => cartSvc.removeItem(u, i)],
  ])('%s: giờ của giỏ làm mới', async (_l, run) => {
    const c = await idleCart();
    await run(c.user.id, c.item.id);
    expect(Date.now() - (await read(c.cart.id)).updatedAt.getTime()).toBeLessThan(60_000);
  });

  it('giỏ đã nhắc rồi khách bớt món: giờ làm mới nhưng không nhắc lại', async () => {
    const c = await idleCart(20 * HOUR, new Date(Date.now() - 10 * HOUR));
    await cartSvc.updateItem(c.user.id, c.item.id, 1);
    const after = await read(c.cart.id);
    expect(Date.now() - after.updatedAt.getTime()).toBeLessThan(60_000);
    expect(after.abandonRemindedAt!.getTime()).toBeGreaterThanOrEqual(after.updatedAt.getTime());
  });

  it('dọn giỏ sau đơn mua một phần: giờ của giỏ giữ nguyên (đơn vẫn mới hơn lúc bỏ giỏ)', async () => {
    const c = await idleCart();
    await prisma.cart.update({ where: { id: c.cart.id }, data: { couponSource: 'OFF', giftChoice: 'NONE', updatedAt: c.at } });
    await prisma.$transaction((tx) => cartSvc.removeItems(c.user.id, [c.item.id], tx, { clearGiftChoice: true }));
    const after = await read(c.cart.id);
    expect(after).toMatchObject({ couponSource: null, giftChoice: null });
    expect(after.updatedAt.getTime()).toBe(c.at.getTime());
  });

  it('mua một phần giỏ để yên 7 giờ: lượt mỗi giờ không nhắc món còn lại', async () => {
    const c = await idleCart();
    await prisma.cartItem.create({ data: { cartId: c.cart.id, variationId: vars[1]!.id, quantity: 1 } });
    await prisma.cart.update({ where: { id: c.cart.id }, data: { couponSource: 'OFF', updatedAt: c.at } });
    await createOrder(prisma, { userId: c.user.id, createdAt: new Date() });
    await prisma.$transaction((tx) => cartSvc.removeItems(c.user.id, [c.item.id], tx));
    await remarketing.sendCartAbandonReminders();
    expect(mine(c.user.id)).toHaveLength(0);
  });

  it('khách sửa giỏ ngay sau lúc job đọc giỏ: không nhận việc, không gửi tin trong app', async () => {
    const c = await idleCart();
    const real = prisma.cart.findMany.bind(prisma.cart) as (a: unknown) => Promise<unknown>;
    const spy = jest.spyOn(prisma.cart, 'findMany').mockImplementationOnce((async (args: unknown) => {
      const found = await real(args);
      await cartSvc.updateItem(c.user.id, c.item.id, 1);
      return found;
    }) as never);
    await remarketing.sendCartAbandonReminders();
    spy.mockRestore();
    expect(mine(c.user.id)).toHaveLength(0);
  });

  const record = (c: { user: { id: string }; cart: { id: string }; at: Date }, remindedAt = new Date()) =>
    recorder.onCartAbandonReminded({ userId: c.user.id, cartId: c.cart.id, abandonedAt: c.at, remindedAt }, remindedAt);

  it('trước khi ghi đọc lại giỏ: tên món là món đang còn', async () => {
    const c = await idleCart();
    await prisma.cartItem.update({ where: { id: c.item.id }, data: { variationId: vars[1]!.id } });
    await expect(record(c)).resolves.toBe('recorded');
    expect(JSON.parse((await rows(c.user.id))[0]!.body).cart.first_item_name).toBe(vars[1]!.name);
  });

  it('trước khi ghi đọc lại giỏ: đã đặt đơn, đã sửa, đã trống thì không ghi', async () => {
    const ordered = await idleCart();
    await createOrder(prisma, { userId: ordered.user.id, createdAt: new Date() });
    await expect(record(ordered)).resolves.toBe('ordered');
    const edited = await idleCart();
    await cartSvc.updateItem(edited.user.id, edited.item.id, 1);
    await expect(record(edited)).resolves.toBe('cart_changed');
    const emptied = await idleCart();
    await prisma.cartItem.deleteMany({ where: { cartId: emptied.cart.id } });
    await expect(record(emptied)).resolves.toBe('empty');
  });

  async function accepted() {
    const c = await idleCart();
    await record(c);
    await sender.runOnce(new Date());
    expect((await rows(c.user.id))[0]!.status).toBe('ACCEPTED');
    calls.length = 0;
    return c;
  }
  const recovered = async (userId: string) => (await rows(userId)).filter((r) => r.type === 'cart.recovered');

  it('MSS đã nhận, khách sửa giỏ: gửi lệnh huỷ', async () => {
    const c = await accepted();
    await cartSvc.updateItem(c.user.id, c.item.id, 1);
    await sender.runOnce(new Date());
    expect((await recovered(c.user.id))[0]?.status).toBe('ACCEPTED');
  });

  it('cờ tắt: lệnh huỷ vẫn đi, lời nhắc đang chờ không đi', async () => {
    const c = await accepted();
    const waiting = await idleCart();
    await record(waiting);
    await createOrder(prisma, { userId: c.user.id, createdAt: new Date() });
    flagOn = false;
    await sender.runOnce(new Date());
    expect((await recovered(c.user.id))[0]?.status).toBe('ACCEPTED');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('cart.recovered');
    expect((await rows(waiting.user.id))[0]!.status).toBe('PENDING');
  });

  it('POST không rõ kết quả rồi khách đặt đơn: vẫn gửi lệnh huỷ', async () => {
    const c = await idleCart();
    await record(c);
    await prisma.mssCartEvent.updateMany({ where: { userId: c.user.id }, data: { attempts: 1, nextAttemptAt: new Date(Date.now() + HOUR) } });
    await createOrder(prisma, { userId: c.user.id, createdAt: new Date() });
    await sender.runOnce(new Date());
    expect((await recovered(c.user.id))[0]?.status).toBe('ACCEPTED');
  });
});
