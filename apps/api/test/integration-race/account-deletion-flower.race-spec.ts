import { randomInt } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { Test, type TestingModule } from '@nestjs/testing';
import { composeFlowerNote, storedFlowerOf, type FlowerOrderValue } from '@tubutree/shared-types';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ANONYMIZED_NAME, AccountDeletionService } from '../../src/modules/users/account-deletion.service';
import { createOrder, createUser, randCode, warmPool } from './helpers';

/** Người nhận hoa là người thứ ba: tên, SĐT, lời chúc của họ nằm trong đơn của khách nên phải đi cùng lần xoá tài khoản của khách. */
describe('Xoá tài khoản: dữ liệu người nhận hoa trong đơn (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: AccountDeletionService;
  let adminId: string;

  const RECIPIENT = 'Trần Thị Nhận Hoa';
  const RECIPIENT_PHONE = '0987001122';
  const CARD = 'Chúc em sinh nhật vui vẻ';
  const SECRETS = [RECIPIENT, RECIPIENT_PHONE, CARD, 'Người Mua Thật', '0911223344', '12 Ngõ Thật', 'bo-hoa-that', 'gọi cô Nhận trước'];
  const flowerValue: FlowerOrderValue = {
    cardMessage: CARD,
    recipientName: RECIPIENT,
    recipientPhone: RECIPIENT_PHONE,
    deliverySlot: '10:00-12:00',
    deliveryDate: '2026-11-20',
    photoBeforeDelivery: true,
    hideSender: true,
  };
  const place = { ward: 'Phường Bến Thành', district: '', province: 'TP. Hồ Chí Minh', provinceCode: '84_VN79', districtCode: '', wardCode: '26740' };
  const buyer = { recipient: 'Người Mua Thật', phone: '0911223344', street: '12 Ngõ Thật', ...place };
  const erasedBuyer = { recipient: ANONYMIZED_NAME, phone: '', street: '', ...place };
  const erasedFlower = {
    fulfillmentPartner: storedFlowerOf(flowerValue).fulfillmentPartner,
    cardMessage: null,
    recipient: { name: ANONYMIZED_NAME, phone: '' },
    delivery: { date: '2026-11-20', slot: '10:00-12:00' },
    photoBeforeDelivery: true,
    hideSender: true,
  };
  const longAgo = () => new Date(Date.now() - 30 * 864e5);
  const flowerAddress = (extra: Record<string, unknown> = {}) => ({ ...buyer, flower: storedFlowerOf(flowerValue), ...extra }) as unknown as Prisma.InputJsonObject;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule], providers: [AccountDeletionService] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    svc = moduleRef.get(AccountDeletionService);
    adminId = (await createUser(prisma, { role: 'ADMIN' })).id;
  });
  afterAll(async () => {
    await moduleRef?.close();
  });

  async function customerWithRequest() {
    const user = await createUser(prisma, { phone: `09${String(randomInt(0, 100_000_000)).padStart(8, '0')}` });
    const request = await prisma.accountDeletionRequest.create({ data: { userId: user.id } });
    return { user, request };
  }
  const addressOf = async (id: string) => (await prisma.order.findUniqueOrThrow({ where: { id } })).shippingAddress;
  async function expectNoSecret(orderIds: string[]) {
    const rows = await prisma.order.findMany({ where: { id: { in: orderIds } }, include: { flowerProofs: true } });
    expect(rows).toHaveLength(orderIds.length);
    const all = JSON.stringify(rows);
    expect(SECRETS.filter((s) => all.includes(s))).toEqual([]);
  }

  it('đơn hoa một kiện: xoá người nhận, lời chúc, ghi chú giao và ảnh bó hoa; giữ ngày, khung giờ và khu giao', async () => {
    const { user, request } = await customerWithRequest();
    const order = await createOrder(prisma, {
      userId: user.id,
      status: 'DELIVERED',
      deliveredAt: longAgo(),
      note: `${composeFlowerNote(flowerValue)}\ngọi cô Nhận trước`,
      shippingAddress: flowerAddress({ flowerPhoto: { url: 'https://res.cloudinary.com/x/bo-hoa-that.jpg', at: '2026-11-20T02:00:00.000Z', by: 'admin-1' } }),
    });
    await prisma.orderFlowerProof.create({
      data: { orderId: order.id, url: `https://res.cloudinary.com/x/${randCode(10)}-bo-hoa-that.jpg`, note: CARD, feedback: 'gọi cô Nhận trước', decision: 'CHANGE_REQUEST', uploadedById: adminId },
    });

    await svc.process(request.id, adminId);

    expect(await addressOf(order.id)).toEqual({ ...erasedBuyer, flower: erasedFlower, flowerPhoto: { at: '2026-11-20T02:00:00.000Z', by: 'admin-1' } });
    expect(await prisma.orderFlowerProof.count({ where: { orderId: order.id } })).toBe(0);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).note).toBeNull();
    await expectNoSecret([order.id]);
  });

  it('đơn tách kiện: kiện hoa sạch người nhận, kiện Thực phẩm giữ ngày giao, kiện Tubu không sinh khoá hoa; đơn khách khác còn nguyên', async () => {
    const { user, request } = await customerWithRequest();
    const other = await createUser(prisma);
    const checkoutGroup = `G${randCode(10)}`;
    const common = { userId: user.id, status: 'DELIVERED' as const, deliveredAt: longAgo(), checkoutGroup };
    const food = { date: '2026-11-20', cutoff: '21:00', afterCutoff: false };
    const tubu = await createOrder(prisma, { ...common, shippingAddress: buyer });
    const flower = await createOrder(prisma, { ...common, shippingAddress: flowerAddress(), note: composeFlowerNote(flowerValue) });
    const foodParcel = await createOrder(prisma, { ...common, shippingAddress: { ...buyer, food } });
    const untouched = await createOrder(prisma, { userId: other.id, status: 'DELIVERED', deliveredAt: longAgo(), shippingAddress: flowerAddress() });

    await svc.process(request.id, adminId);

    expect(await addressOf(tubu.id)).toEqual(erasedBuyer);
    expect(await addressOf(flower.id)).toEqual({ ...erasedBuyer, flower: erasedFlower });
    expect(await addressOf(foodParcel.id)).toEqual({ ...erasedBuyer, food });
    await expectNoSecret([tubu.id, flower.id, foodParcel.id]);
    expect(await addressOf(untouched.id)).toEqual(flowerAddress());
  });

  it('kiện hoa còn đang giao trong khi kiện Tubu đã giao: chưa xoá gì; giao xong và hết hạn đổi trả thì xoá', async () => {
    const { user, request } = await customerWithRequest();
    const checkoutGroup = `G${randCode(10)}`;
    await createOrder(prisma, { userId: user.id, status: 'DELIVERED', deliveredAt: longAgo(), checkoutGroup, shippingAddress: buyer });
    const flower = await createOrder(prisma, { userId: user.id, status: 'SHIPPING', checkoutGroup, shippingAddress: flowerAddress(), note: composeFlowerNote(flowerValue) });

    await expect(svc.process(request.id, adminId)).rejects.toMatchObject({ response: { blockers: [{ code: 'ORDER_IN_PROGRESS' }] } });
    expect(await addressOf(flower.id)).toEqual(flowerAddress());
    expect((await prisma.order.findUniqueOrThrow({ where: { id: flower.id } })).note).toContain(RECIPIENT);

    await prisma.order.update({ where: { id: flower.id }, data: { status: 'DELIVERED', deliveredAt: longAgo(), deliveredEffectsAt: new Date() } });
    await svc.process(request.id, adminId);
    await expectNoSecret([flower.id]);
  });

  it('dữ liệu lạ: khoá chưa khai và khoá hoa sai kiểu bị bỏ, không làm hỏng lần xoá', async () => {
    const { user, request } = await customerWithRequest();
    const mk = (shippingAddress: Record<string, unknown>) =>
      createOrder(prisma, { userId: user.id, status: 'DELIVERED', deliveredAt: longAgo(), shippingAddress: shippingAddress as Prisma.InputJsonObject });
    const unknownKey = await mk({ ...buyer, giftReceiver: { name: RECIPIENT }, ward: { nested: RECIPIENT }, flower: { ...storedFlowerOf(flowerValue), senderName: 'Người Mua Thật' } });
    const badShapes = await mk({ ...buyer, flower: RECIPIENT, flowerPhoto: null, food: [RECIPIENT] });
    const { ward: _ward, ...withoutWard } = erasedBuyer;

    await svc.process(request.id, adminId);

    expect(await addressOf(unknownKey.id)).toEqual({ ...withoutWard, flower: erasedFlower });
    expect(await addressOf(badShapes.id)).toEqual(erasedBuyer);
  });

  it('gói hoa định kỳ đã huỷ: lời chúc in thiệp cũng bị xoá, gói của khách khác còn nguyên', async () => {
    const { user, request } = await customerWithRequest();
    const other = await createUser(prisma);
    const tag = randCode(8).toLowerCase();
    const product = await prisma.product.create({
      data: { pancakeId: `it-hoa-p-${tag}`, slug: `it-hoa-${tag}`, name: `Bó hoa IT ${tag}`, brand: 'IT', description: 'IT', basePrice: 500_000 },
    });
    const variation = await prisma.variation.create({
      data: { pancakeId: `it-hoa-v-${tag}`, productId: product.id, sku: `IT-HOA-${tag}`, name: 'M', retailPrice: 500_000, stock: 10, attributes: {} },
    });
    const sub = async (userId: string) => {
      const address = await prisma.address.create({ data: { userId, ...buyer } });
      return prisma.subscription.create({
        data: { userId, variationId: variation.id, intervalWeeks: 4, addressId: address.id, status: 'CANCELLED', nextRunAt: new Date(), program: 'flower', deliverySlot: '10:00-12:00', cardMessage: CARD },
      });
    };
    const mine = await sub(user.id);
    const theirs = await sub(other.id);

    await svc.process(request.id, adminId);

    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: mine.id } })).cardMessage).toBeNull();
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: theirs.id } })).cardMessage).toBe(CARD);
  });
});
