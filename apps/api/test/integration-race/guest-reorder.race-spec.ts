import { createHash, randomBytes } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { guestZaloId } from '../../src/modules/auth/device-id';
import { GuestCheckoutService } from '../../src/modules/checkout/guest/guest-checkout.service';
import { WEB_GUEST_REORDER_ENABLED_KEY } from '../../src/modules/checkout/guest/guest-checkout.config';
import type { Env } from '../../src/config/env.validation';
import { createOrder, createUser, pinConfig } from './helpers';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWYZ';
const tag = (n = 8) => [...randomBytes(n)].map((b) => LETTERS[b % LETTERS.length]).join('');
const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');
const newKey = () => randomBytes(32).toString('base64url');

const PHONE = '0912345678';
const ADDRESS = {
  recipient: 'Nguyễn Văn An',
  phone: PHONE,
  province: 'TP. Hồ Chí Minh',
  provinceCode: '84_VN79',
  ward: 'Phường Bến Thành',
  wardCode: '84_VN7901',
  street: '12 Lê Lợi',
};

function expectNoPii(view: unknown) {
  const json = JSON.stringify(view);
  for (const secret of [ADDRESS.recipient, PHONE, ADDRESS.street]) expect(json).not.toContain(secret);
}

/** "Đặt lại đơn này" ở /don (cờ web.guest_reorder_enabled): địa chỉ chỉ về đúng máy đã đặt, người cầm link không thấy gì thêm. */
describe('guest reorder: address stays on the ordering device (real Postgres)', () => {
  let prisma: PrismaService;
  let guest: GuestCheckoutService;
  let restore: (() => Promise<void>) | null = null;
  const created = { orderIds: [] as string[], userIds: [] as string[], productIds: [] as string[] };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });

  afterEach(async () => {
    await restore?.();
    restore = null;
  });

  afterAll(async () => {
    await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: created.orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: created.orderIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    await prisma.product.deleteMany({ where: { id: { in: created.productIds } } });
    await prisma.$disconnect();
  });

  /** SystemConfigService giữ đệm theo tiến trình: mỗi ca dùng dịch vụ cấu hình mới để đọc đúng giá trị vừa ghim. */
  async function flag(on: boolean) {
    restore = await pinConfig(prisma, WEB_GUEST_REORDER_ENABLED_KEY, on);
    const env = { get: (k: string) => ({ JWT_ACCESS_SECRET: 'it-secret-guest-reorder' })[k] } as unknown as ConfigService<Env, true>;
    guest = new GuestCheckoutService(prisma, {} as never, {} as never, {} as never, new SystemConfigService(prisma), {} as never, env, {} as never);
  }

  async function deliveredOrder(unitPrices: readonly number[] = [100_000]) {
    const deviceId = `w_${tag(24)}`;
    const user = await createUser(prisma, { role: 'CUSTOMER', zaloId: guestZaloId(deviceId) });
    created.userIds.push(user.id);
    const t = tag();
    const product = await prisma.product.create({
      data: { pancakeId: `itgr-p-${t}`, brand: 'IT', slug: `itgr-${t.toLowerCase()}`, name: `IT GR ${t}`, description: 'IT', basePrice: 120_000 },
    });
    created.productIds.push(product.id);
    const variation = await prisma.variation.create({
      data: { pancakeId: `itgr-v-${t}`, productId: product.id, sku: `ITGR-${t}`, name: 'Mặc định', attributes: {}, retailPrice: 120_000, stock: 20 },
    });
    const key = newKey();
    const order = await createOrder(prisma, {
      userId: user.id,
      status: 'DELIVERED',
      deliveredAt: new Date(),
      guestTokenHash: sha256Hex(key),
      guestPhone: PHONE,
      shippingAddress: { ...ADDRESS, district: '', districtCode: '' },
      items: {
        create: unitPrices.map((unitPrice) => ({ variationId: variation.id, productName: 'Dầu gội', variationName: 'Mặc định', unitPrice, quantity: 1, total: unitPrice })),
      },
    });
    created.orderIds.push(order.id);
    return { order, key, deviceId };
  }

  it('cờ tắt: đúng máy đã đặt cũng nhận đúng thân cũ, trang theo dõi không có dấu bật', async () => {
    await flag(false);
    const { order, key, deviceId } = await deliveredOrder();
    const res = await guest.reorderLines(order.code, key, deviceId);
    expect(Object.keys(res).sort()).toEqual(['lines', 'skipped']);
    expect(Object.keys(res.lines[0]!).sort()).toEqual(['maxQty', 'productName', 'quantity', 'slug', 'variationId', 'variationName']);
    expect(await guest.track(order.code, key)).not.toHaveProperty('quickReorder');
  });

  it('cờ bật, đúng máy đã đặt: có địa chỉ nhận hàng và giá đã mua', async () => {
    await flag(true);
    const { order, key, deviceId } = await deliveredOrder();
    const res = await guest.reorderLines(order.code, key, deviceId);
    expect(res.address).toEqual(ADDRESS);
    expect(res.lines).toEqual([expect.objectContaining({ quantity: 1, paidPrice: 100_000 })]);
  });

  it('cờ bật, một món nhiều dòng khác giá (hết suất Giờ vàng giữa chừng): so với giá cao nhất đã trả', async () => {
    await flag(true);
    const { order, key, deviceId } = await deliveredOrder([80_000, 100_000, 90_000]);
    expect((await guest.reorderLines(order.code, key, deviceId)).lines).toEqual([expect.objectContaining({ quantity: 3, paidPrice: 100_000 })]);
  });

  it('cờ bật, link chuyển cho người khác: thiếu mã máy, mã máy khác, mã máy hỏng hay khoá tra cứu đều chỉ có món', async () => {
    await flag(true);
    const { order, key } = await deliveredOrder();
    const other = await deliveredOrder();
    const { trackingKey } = await guest.lookup({ orderCode: order.code, phone: PHONE } as never);
    const attempts: [string, string | undefined][] = [
      [key, undefined],
      [key, ''],
      [key, 'ngắn'],
      [key, `w_${tag(24)}`],
      [key, other.deviceId],
      [trackingKey, undefined],
      [trackingKey, other.deviceId],
    ];
    for (const [k, device] of attempts) {
      const res = await guest.reorderLines(order.code, k, device);
      expect(res.lines).toHaveLength(1);
      expect(res).not.toHaveProperty('address');
      expectNoPii(res);
    }
    const view = await guest.track(order.code, key);
    expect(view.quickReorder).toBe(true);
    expectNoPii(view);
  });

  it('cờ bật, đúng máy mà sai khoá đơn: 404 như không có đơn', async () => {
    await flag(true);
    const { order, deviceId } = await deliveredOrder();
    await expect(guest.reorderLines(order.code, newKey(), deviceId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('cờ bật, đơn đã về tài khoản: máy cũ thôi nhận địa chỉ', async () => {
    await flag(true);
    const { order, key, deviceId } = await deliveredOrder();
    const account = await createUser(prisma, { role: 'CUSTOMER' });
    created.userIds.push(account.id);
    await prisma.order.update({ where: { id: order.id }, data: { userId: account.id } });
    const res = await guest.reorderLines(order.code, key, deviceId);
    expect(res).not.toHaveProperty('address');
    expectNoPii(res);
  });
});
