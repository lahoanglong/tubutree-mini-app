import { FLOWER_STOREFRONT_SLUG } from '@tubutree/shared-types';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { ReorderCycleReminderService } from '../../src/modules/lifecycle/reorder-cycle-reminder.service';
import { REPURCHASE_CALL_PHONE_VIEW_ACTION, RepurchaseCallService } from '../../src/modules/lifecycle/repurchase-call.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createOrder, createRealUser, createUser, randCode, uniquePhone } from './helpers';

const DAY = 864e5;

/** Danh sách gọi mua lại trên Postgres THẬT. DB dùng chung với spec khác nên mọi kiểm chỉ xét đơn của file này. */
describe('Danh sách gọi mua lại (real Postgres)', () => {
  let prisma: PrismaService;
  const config = { get: async <T>(_k: string, fb?: T): Promise<T> => fb as T } as unknown as SystemConfigService;
  const notify = jest.fn();
  const now = new Date();
  const tag = randCode(8).toLowerCase();
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const productIds: string[] = [];
  let dish: string;
  let brush: string;
  let staffId: string;
  /** Slug gian hoa là duy nhất và spec khác cũng tạo: chỉ dọn khi chính file này tạo ra. */
  let ownFlowerShopId: string | null = null;

  const ship = (phone: string) => ({ recipient: 'Chị Lan', phone, street: '1 Đường IT', ward: 'P', district: '', province: 'HN' });
  const guest = async (over: Record<string, unknown> = {}) => {
    const u = await createUser(prisma, { zaloId: `guest_${randCode(16)}`, fullName: null, ...over });
    userIds.push(u.id);
    return u;
  };
  const member = async (over: Record<string, unknown> = {}) => {
    const u = await createRealUser(prisma, { phone: uniquePhone(), ...over });
    userIds.push(u.id);
    return u;
  };
  const order = async (userId: string, daysAgo: number, over: Record<string, unknown> = {}, variationId = dish) => {
    const o = await createOrder(prisma, {
      userId,
      status: 'DELIVERED',
      createdAt: new Date(now.getTime() - (daysAgo + 1) * DAY),
      deliveredAt: new Date(now.getTime() - daysAgo * DAY),
      items: { create: { variationId, productName: `Nước rửa chén IT ${tag}`, variationName: '500ml', productSlug: `it-${tag}`, unitPrice: 50_000, quantity: 1, total: 50_000 } },
      ...over,
    });
    orderIds.push(o.id);
    return o;
  };
  const guestOrder = async (daysAgo: number, phone = uniquePhone(), over: Record<string, unknown> = {}, userOver: Record<string, unknown> = {}) => {
    const u = await guest(userOver);
    return { phone, user: u, order: await order(u.id, daysAgo, { guestPhone: phone, shippingAddress: ship(phone), ...over }) };
  };
  const service = () => new RepurchaseCallService(prisma, config, new ReorderCycleReminderService(prisma, config, { notify } as unknown as NotificationsService));
  const row = async (orderId: string) => (await service().list(now)).rows.find((r) => r.orderId === orderId);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    staffId = (await member({ fullName: 'Nhân viên IT', role: 'STAFF' })).id;
    const mk = async (suffix: string) => {
      const p = await prisma.product.create({ data: { brand: 'IT', slug: `it-call-${tag}-${suffix}`, name: `Món IT ${tag} ${suffix}`, description: 'IT', basePrice: 50_000, approvalStatus: 'APPROVED' } });
      productIds.push(p.id);
      return (await prisma.variation.create({ data: { productId: p.id, sku: `IT-CALL-${tag}-${suffix}`, name: '500ml', attributes: {}, retailPrice: 50_000, stock: 10 } })).id;
    };
    dish = await mk('a');
    brush = await mk('b');
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.adminAuditLog.deleteMany({ where: { actorId: staffId } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.subscription.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.address.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.variation.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    if (ownFlowerShopId) await prisma.storefront.delete({ where: { id: ownFlowerShopId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it('khách vãng lai và khách đăng nhập tới hạn đều hiện, số che; chưa tới hạn thì không', async () => {
    const g = await guestOrder(28);
    const m = await member({ fullName: 'Anh Minh' });
    const mo = await order(m.id, 28, { shippingAddress: ship(uniquePhone()) });
    const early = await guestOrder(5);
    const list = await service().list(now);
    const of = (id: string) => list.rows.find((r) => r.orderId === id);
    expect(of(g.order.id)).toMatchObject({ guest: true, customerName: 'Chị Lan', phoneMasked: `*******${g.phone.slice(-3)}`, items: [{ quantity: 1, variationName: '500ml' }], lastView: null });
    expect(of(mo.id)).toMatchObject({ guest: false, customerName: 'Anh Minh', phoneMasked: `*******${m.phone!.slice(-3)}` });
    expect(of(early.order.id)).toBeUndefined();
    expect(JSON.stringify(list)).not.toContain(g.phone);
    expect(JSON.stringify(list)).not.toContain(m.phone!);
  });

  it('đã mua lại thì không hiện: máy khác cùng số, tài khoản Zalo cùng số, món khác, CTV lên hộ, số viết +84', async () => {
    const other = await guestOrder(28);
    await guestOrder(1, other.phone, { status: 'CONFIRMED', deliveredAt: null });
    const asMember = await guestOrder(28);
    const m = await member({ phone: asMember.phone });
    await order(m.id, 1, { status: 'SHIPPING', deliveredAt: null, shippingAddress: ship(uniquePhone()) }, brush);
    const viaCtv = await guestOrder(28);
    const ctv = await member();
    await order(ctv.id, 1, { status: 'CONFIRMED', deliveredAt: null, placedForCustomer: true, endCustomerKey: viaCtv.phone, shippingAddress: ship(viaCtv.phone) });
    const intl = await guestOrder(28);
    const m2 = await member();
    await order(m2.id, 1, { status: 'CONFIRMED', deliveredAt: null, shippingAddress: ship(`+84${intl.phone.slice(1)}`) });
    const ids = (await service().list(now)).rows.map((r) => r.orderId);
    for (const o of [other, asMember, viaCtv, intl]) expect(ids).not.toContain(o.order.id);
  });

  it('đơn đặt lại đã huỷ không tính là mua lại; đơn tách cùng lần đặt gộp thành một khách', async () => {
    const g = await guestOrder(28);
    await order(g.user.id, 1, { status: 'CANCELLED', deliveredAt: null, guestPhone: g.phone, shippingAddress: ship(g.phone) });
    expect(await row(g.order.id)).toBeDefined();

    const group = `ITG${tag}`;
    const a = await guestOrder(28, uniquePhone(), { checkoutGroup: group });
    const b = await order(a.user.id, 27.99, { checkoutGroup: group, guestPhone: a.phone, shippingAddress: ship(a.phone) }, brush);
    const rows = (await service().list(now)).rows.filter((r) => [a.order.id, b.id].includes(r.orderId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.items).toHaveLength(2);
  });

  it('từ chối nhận tin thì không hiện: tắt khuyến mãi, từ chối Zalo, tài khoản cùng số đã tắt, dấu từ chối trên sự kiện đơn vãng lai', async () => {
    const promo = await guestOrder(28, uniquePhone(), {}, { notifyPromo: false });
    const zalo = await guestOrder(28, uniquePhone(), {}, { notifyOrderZaloSource: 'mss_opt_out' });
    const linked = await guestOrder(28);
    await member({ phone: linked.phone, notifyPromo: false });
    const blocked = await guestOrder(28, uniquePhone(), {}, { isBlocked: true });
    const leaving = await guestOrder(28);
    await prisma.accountDeletionRequest.create({ data: { userId: leaving.user.id } });
    const optOutEvent = (o: { id: string; code: string }) =>
      prisma.mssOrderEventOutbox.create({
        data: { eventId: `IT${randCode(20)}`, orderId: o.id, orderCode: o.code, eventType: 'order.delivered', sequence: 1, occurredAt: now, body: '{}', bodySha256: 'x', status: 'RESULT_SKIPPED', resultReason: 'opted_out', resultAt: new Date(now.getTime() - 5 * DAY), expiresAt: now },
      });
    const event = await guestOrder(28);
    await optOutEvent(event.order);
    const optedBackIn = await member({ notifyOrderZalo: true, notifyOrderZaloAt: new Date(now.getTime() - DAY), notifyOrderZaloSource: 'account_settings' });
    const backInOrder = await order(optedBackIn.id, 28);
    await optOutEvent(backInOrder);
    const ids = (await service().list(now)).rows.map((r) => r.orderId);
    for (const o of [promo, zalo, linked, blocked, leaving, event]) expect(ids).not.toContain(o.order.id);
    expect(ids).toContain(backInOrder.id);
    await prisma.accountDeletionRequest.deleteMany({ where: { userId: leaving.user.id } });
  });

  it('đặt hoa hay đơn đã hoàn tiền sau đó không tính là mua lại; riêng đơn hoa thì không vào danh sách', async () => {
    let shop = await prisma.storefront.findUnique({ where: { slug: FLOWER_STOREFRONT_SLUG } });
    if (!shop) {
      shop = await prisma.storefront.create({ data: { type: 'BRAND', slug: FLOWER_STOREFRONT_SLUG, title: 'Hoa IT' } });
      ownFlowerShopId = shop.id;
    }
    const p = await prisma.product.create({ data: { brand: 'IT', slug: `it-call-${tag}-hoa`, name: `Hoa IT ${tag}`, description: 'IT', basePrice: 50_000, approvalStatus: 'APPROVED', storefrontId: shop.id } });
    productIds.push(p.id);
    const flower = (await prisma.variation.create({ data: { productId: p.id, sku: `IT-CALL-${tag}-hoa`, name: 'Bó', attributes: {}, retailPrice: 50_000, stock: 10 } })).id;

    const onlyFlower = await guest();
    const flowerOrder = await order(onlyFlower.id, 28, { guestPhone: uniquePhone() }, flower);
    const thenFlower = await guestOrder(28);
    await order(thenFlower.user.id, 5, { guestPhone: thenFlower.phone }, flower);
    const thenRefunded = await guestOrder(28);
    await order(thenRefunded.user.id, 5, { guestPhone: thenRefunded.phone, paymentStatus: 'REFUNDED' });
    const ids = (await service().list(now)).rows.map((r) => r.orderId);
    expect(ids).toEqual(expect.arrayContaining([thenFlower.order.id, thenRefunded.order.id]));
    expect(ids).not.toContain(flowerOrder.id);
  });

  it('dấu từ chối trên đơn của tài khoản Zalo khác cùng số cũng chặn đơn vãng lai', async () => {
    const m = await member();
    const old = await order(m.id, 60);
    await prisma.mssOrderEventOutbox.create({
      data: { eventId: `IT${randCode(20)}`, orderId: old.id, orderCode: old.code, eventType: 'order.delivered', sequence: 1, occurredAt: now, body: '{}', bodySha256: 'x', status: 'RESULT_SKIPPED', resultReason: 'opted_out', expiresAt: now },
    });
    const g = await guestOrder(28, m.phone!);
    expect(await row(g.order.id)).toBeUndefined();
  });

  it('tài khoản chưa có số: gọi số người nhận thì hiện tên người nhận', async () => {
    const m = await member({ phone: null, fullName: 'Anh Minh' });
    const o = await order(m.id, 28, { shippingAddress: ship(uniquePhone()) });
    expect(await row(o.id)).toMatchObject({ customerName: 'Chị Lan', guest: false });
  });

  it('đơn CTV lên hộ, đơn đã hoàn tiền và món đang đặt định kỳ không hiện', async () => {
    const ctv = await guestOrder(28, uniquePhone(), { placedForCustomer: true });
    const refunded = await guestOrder(28, uniquePhone(), { paymentStatus: 'REFUNDED' });
    const sub = await member();
    const subOrder = await order(sub.id, 28);
    const address = await prisma.address.create({ data: { userId: sub.id, recipient: 'A', phone: sub.phone!, province: 'HN', provinceCode: '84_VN01', district: '', districtCode: '', ward: 'P', wardCode: '00001', street: '1' } });
    await prisma.subscription.create({ data: { userId: sub.id, variationId: dish, intervalWeeks: 4, addressId: address.id, nextRunAt: now } });
    const ids = (await service().list(now)).rows.map((r) => r.orderId);
    for (const id of [ctv.order.id, refunded.order.id, subOrder.id]) expect(ids).not.toContain(id);
    await prisma.subscription.deleteMany({ where: { userId: sub.id } });
  });

  it('xem số: ghi nhật ký không kèm số rồi mới trả; danh sách ghi ai xem; khách vừa mua lại thì từ chối', async () => {
    const g = await guestOrder(28);
    expect(await service().revealPhone(staffId, g.order.id, now)).toEqual({ phone: g.phone });
    const logs = await prisma.adminAuditLog.findMany({ where: { action: REPURCHASE_CALL_PHONE_VIEW_ACTION, targetIds: { has: g.order.id } } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorId: staffId, targetType: 'ORDER', payload: { code: g.order.code } });
    expect(JSON.stringify(logs)).not.toContain(g.phone);
    expect((await row(g.order.id))!.lastView).toMatchObject({ by: 'Nhân viên IT' });

    await guestOrder(1, g.phone, { status: 'CONFIRMED', deliveredAt: null });
    await expect(service().revealPhone(staffId, g.order.id, now)).rejects.toThrow('không còn trong danh sách');
    expect(await prisma.adminAuditLog.count({ where: { action: REPURCHASE_CALL_PHONE_VIEW_ACTION, targetIds: { has: g.order.id } } })).toBe(1);
  });

  it('không ghi được nhật ký thì không trả số', async () => {
    const g = await guestOrder(28);
    const spy = jest.spyOn(prisma.adminAuditLog, 'create').mockRejectedValueOnce(new Error('db down'));
    await expect(service().revealPhone(staffId, g.order.id, now)).rejects.toThrow('db down');
    spy.mockRestore();
  });

  it('không gửi tin, không ghi sổ nhắc mua lại', async () => {
    const g = await guestOrder(28);
    await service().list(now);
    await service().revealPhone(staffId, g.order.id, now);
    expect(notify).not.toHaveBeenCalled();
    expect(await prisma.reorderReminder.count({ where: { userId: { in: userIds } } })).toBe(0);
    expect(await prisma.notificationLog.count({ where: { userId: { in: userIds } } })).toBe(0);
  });
});
