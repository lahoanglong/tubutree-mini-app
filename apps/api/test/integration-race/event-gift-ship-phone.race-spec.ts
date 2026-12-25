import { ConflictException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { assertGiftOrderPhoneFree, assertGiftPhoneFree, redeemEventGiftInTx } from '../../src/modules/event-wheel/event-wheel-gift';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createOrder, createUser, deleteItData, randCode, warmPool } from './helpers';

/**
 * Trần quà hiện vật theo SĐT giao hàng (24/12): khách đăng nhập Zalo không cần SĐT vẫn trúng quà, nên một người nhiều tài khoản Zalo
 * bị chặn ở chỗ cùng một số nhận hàng. Chạy trên Postgres thật vì phép so số nằm trong SQL đọc JSON địa chỉ và khoá tư vấn.
 */
describe('Quà sự kiện: tối đa 1 quà mỗi SĐT giao hàng (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const userIds: string[] = [];
  const eventIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.seasonalEventGiftClaim.deleteMany({ where: { eventId: { in: eventIds } } });
      await prisma.seasonalEvent.deleteMany({ where: { id: { in: eventIds } } });
      await deleteItData(prisma, { userIds });
    }
    await moduleRef?.close();
  });

  async function newEvent(maxPhysicalGiftsPerUser = 1) {
    const now = Date.now();
    const event = await prisma.seasonalEvent.create({
      data: { slug: `it-egsp-${randCode(8).toLowerCase()}`, title: 'IT', startsAt: new Date(now - 86_400_000), endsAt: new Date(now + 86_400_000), maxPhysicalGiftsPerUser },
    });
    eventIds.push(event.id);
    return event.id;
  }

  async function winner(eventId: string) {
    const user = await createUser(prisma, { zaloId: `zalo_${randCode(10)}`, phone: null });
    userIds.push(user.id);
    const claim = await prisma.seasonalEventGiftClaim.create({
      data: { eventId, userId: user.id, spinId: randCode(20), prizeId: 'it', variationId: 'it', label: 'Quà IT', status: 'IN_CART', phoneHash: randCode(12), expiresAt: new Date(Date.now() + 86_400_000) },
    });
    return { userId: user.id, claimId: claim.id };
  }

  /** Phần quà của một lần đặt đơn: kiểm số, tạo đơn, gắn quà, cùng một transaction như CheckoutService.placeOrder. */
  async function place(w: { userId: string; claimId: string }, phone: string) {
    return prisma.$transaction(async (tx) => {
      await assertGiftPhoneFree(tx, w.claimId, phone);
      const order = await createOrder(tx as PrismaService, {
        userId: w.userId,
        shippingAddress: { recipient: 'Khach IT', phone, street: '1', ward: 'P', district: '', province: 'Ha Noi', provinceCode: '84_VN01', districtCode: '', wardCode: '00001' },
      });
      await redeemEventGiftInTx(tx, w.userId, w.claimId, order.id);
      return order;
    });
  }

  const phone = () => `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

  it('tài khoản Zalo thứ hai giao về cùng số (viết 84…) bị từ chối, giao số khác thì được', async () => {
    const eventId = await newEvent();
    const [a, b] = [await winner(eventId), await winner(eventId)];
    const p = phone();
    await place(a, p);
    await expect(place(b, `+84 ${p.slice(1)}`)).rejects.toBeInstanceOf(ConflictException);
    expect((await prisma.seasonalEventGiftClaim.findUniqueOrThrow({ where: { id: b.claimId } })).status).toBe('IN_CART');
    await place(b, phone());
  });

  it('đặt bằng số khác rồi sửa đơn về số đã nhận quà: bị từ chối; giữ nguyên số của chính đơn đó thì được', async () => {
    const eventId = await newEvent();
    const [a, b] = [await winner(eventId), await winner(eventId)];
    const [p, q] = [phone(), phone()];
    const first = await place(a, p);
    const second = await place(b, q);
    await expect(prisma.$transaction((tx) => assertGiftOrderPhoneFree(tx, second.id, p))).rejects.toBeInstanceOf(ConflictException);
    await prisma.$transaction((tx) => assertGiftOrderPhoneFree(tx, first.id, p));
  });

  it('6 tài khoản Zalo đặt cùng lúc về một số: đúng một đơn có quà', async () => {
    const eventId = await newEvent();
    const winners = [];
    for (let i = 0; i < 6; i++) winners.push(await winner(eventId));
    const p = phone();
    const out = await Promise.allSettled(winners.map((w) => place(w, p)));
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    for (const o of out) if (o.status === 'rejected') expect(o.reason).toBeInstanceOf(ConflictException);
  });

  it('đơn huỷ trước khi gửi đã trả quà về túi thì số đó nhận lại được; sự kiện khác không bị tính', async () => {
    const eventId = await newEvent();
    const [a, b] = [await winner(eventId), await winner(eventId)];
    const p = phone();
    await place(a, p);
    await place(await winner(await newEvent()), p);
    await prisma.seasonalEventGiftClaim.update({ where: { id: a.claimId }, data: { status: 'AVAILABLE', orderId: null } });
    await place(b, p);
  });
});
