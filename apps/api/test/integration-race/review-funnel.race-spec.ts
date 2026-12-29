import { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AdminReportsService } from '../../src/modules/admin/admin-reports.service';
import { createOrder, createUser, deleteItData, randCode, warmPool } from './helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 00:00 thứ Hai giờ VN của tuần chứa `at`, dạng mốc UTC (VN cố định UTC+7, không DST). */
const vnMonday = (at: Date) => {
  const vn = new Date(at.getTime() + 7 * HOUR);
  return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate() - ((vn.getUTCDay() + 6) % 7)) - 7 * HOUR);
};
const vnLabel = (monday: Date) => new Date(monday.getTime() + 7 * HOUR).toISOString().slice(0, 10);

/** W206: SQL của phễu đánh giá chạy trên Postgres thật (tuần giao giờ VN, EXISTS trên reviews, cardinality(images), tài khoản đăng nhập). */
describe('AdminReportsService.reviewFunnel (real Postgres)', () => {
  let prisma: PrismaService;
  let reports: AdminReportsService;
  const userIds: string[] = [];
  const productIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    reports = new AdminReportsService(prisma);
  });
  afterAll(async () => {
    await prisma.review.deleteMany({ where: { productId: { in: productIds } } });
    await deleteItData(prisma, { userIds, productIds });
    await prisma?.$disconnect();
  });

  async function product() {
    const t = randCode(8);
    const p = await prisma.product.create({ data: { pancakeId: `rf-p-${t}`, brand: 'RF', slug: `rf-${t.toLowerCase()}`, name: `SP ${t}`, description: 'IT', basePrice: 100_000 } });
    productIds.push(p.id);
    const v = await prisma.variation.create({ data: { pancakeId: `rf-v-${t}`, productId: p.id, sku: `RF-${t}`, name: 'Mặc định', attributes: {}, retailPrice: 100_000, stock: 50 } });
    return { p, v };
  }
  const deliver = async (userId: string, variationId: string, over: Record<string, unknown> = {}) =>
    createOrder(prisma, {
      userId,
      status: 'DELIVERED',
      deliveredAt: new Date(),
      total: 100_000,
      items: { create: [{ variationId, productName: 'x', variationName: 'x', unitPrice: 100_000, quantity: 1, total: 100_000 }] },
      ...over,
    });

  it('đếm đúng từng bước, loại đơn đại lý/đặt hộ/chưa giao, và liệt kê món ít được đánh giá', async () => {
    const before = (await reports.reviewFunnel(8)).total;
    const signedIn = await createUser(prisma, { phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}` });
    const guest = await createUser(prisma, { zaloId: `guest_${randCode(8)}` });
    userIds.push(signedIn.id, guest.id);
    const a = await product();
    const b = await product();

    // 6 đơn món A của khách đăng nhập: 4 đã mời, 2 đã đánh giá (1 có ảnh); 1 đơn khách guest; 1 đơn đặt hộ; 1 đơn chưa giao.
    const orders = [];
    for (let i = 0; i < 6; i++) orders.push(await deliver(signedIn.id, a.v.id, i < 4 ? { reviewInvitedAt: new Date() } : {}));
    await prisma.review.create({ data: { userId: signedIn.id, productId: a.p.id, orderId: orders[0]!.id, rating: 5, images: [] } });
    await prisma.review.create({ data: { userId: signedIn.id, productId: a.p.id, orderId: orders[1]!.id, rating: 4, images: ['https://example.com/a.jpg'] } });
    const lastCounted = await deliver(guest.id, b.v.id);
    await deliver(signedIn.id, b.v.id, { placedForCustomer: true });
    await createOrder(prisma, { userId: signedIn.id, status: 'CONFIRMED', total: 100_000, items: { create: [{ variationId: b.v.id, productName: 'x', variationName: 'x', unitPrice: 100_000, quantity: 1, total: 100_000 }] } });
    // đánh giá nhập từ sàn không tính vào "đã đánh giá" của đơn
    await prisma.review.create({ data: { productId: a.p.id, orderId: orders[2]!.id, rating: 5, images: [], source: 'SHOPEE', externalReviewId: `SHOPEE:${randCode(10)}`, sourceShopName: 'T' } });

    const after = await reports.reviewFunnel(8);
    const d = (k: 'delivered' | 'eligible' | 'invited' | 'reviewed' | 'withMedia') => after.total[k] - before[k];
    expect({ delivered: d('delivered'), eligible: d('eligible'), invited: d('invited'), reviewed: d('reviewed'), withMedia: d('withMedia') }).toEqual({
      delivered: 7, // 6 + 1 guest (đặt hộ và chưa giao bị loại)
      eligible: 6, // guest không có kênh nhận tin
      invited: 4,
      reviewed: 2,
      withMedia: 1,
    });
    expect(after.windowWeeks).toBe(8);
    expect(after.weeks.length).toBeGreaterThan(0);
    expect(after.weeks.at(-1)!.week).toBe(vnLabel(vnMonday(lastCounted.deliveredAt!)));

    const mine = after.products.find((p) => p.productId === a.p.id);
    expect(mine).toMatchObject({ lines: 6, reviewed: 2, missing: 4, reviewedPct: 33.3 });
    expect(after.products.find((p) => p.productId === b.p.id)).toBeUndefined(); // 1 đơn: chưa đủ mẫu
  });

  it('weeks ngoài khoảng được kẹp, không lỗi', async () => {
    expect((await reports.reviewFunnel(999)).windowWeeks).toBe(26);
    expect((await reports.reviewFunnel(0)).windowWeeks).toBe(8);
    expect((await reports.reviewFunnel(1)).windowWeeks).toBe(1);
  });

  describe('tuần giao tính theo giờ VN trên deliveredAt (timestamp không múi giờ lưu UTC)', () => {
    const inVnSession = (p: PrismaService) =>
      ({
        $queryRaw: (q: Prisma.Sql) =>
          p.$transaction(async (tx) => {
            await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh'`;
            return tx.$queryRaw(q);
          }),
      }) as unknown as PrismaService;
    const delivered = (r: Awaited<ReturnType<AdminReportsService['reviewFunnel']>>, week: string) => r.weeks.find((w) => w.week === week)?.delivered ?? 0;

    async function buyer() {
      const u = await createUser(prisma, { phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}` });
      userIds.push(u.id);
      return { userId: u.id, variationId: (await product()).v.id };
    }

    it('đơn giao 08:00 thứ Hai VN (01:00 UTC) vào tuần của thứ Hai đó; 23:30 Chủ nhật VN (16:30 UTC) vẫn tuần trước', async () => {
      const monday = new Date(vnMonday(new Date()).getTime() - 14 * DAY);
      const [week, prevWeek] = [vnLabel(monday), vnLabel(new Date(monday.getTime() - 7 * DAY))];
      const before = await reports.reviewFunnel(8);
      const { userId, variationId } = await buyer();
      await deliver(userId, variationId, { deliveredAt: new Date(monday.getTime() + 8 * HOUR) });
      const afterMonday = await reports.reviewFunnel(8);
      expect(delivered(afterMonday, week) - delivered(before, week)).toBe(1);
      expect(delivered(afterMonday, prevWeek) - delivered(before, prevWeek)).toBe(0);

      await deliver(userId, variationId, { deliveredAt: new Date(monday.getTime() - 30 * 60_000) });
      const afterSunday = await reports.reviewFunnel(8);
      expect(delivered(afterSunday, week) - delivered(afterMonday, week)).toBe(0);
      expect(delivered(afterSunday, prevWeek) - delivered(afterMonday, prevWeek)).toBe(1);
    });

    it('cửa sổ 1 tuần cắt đúng 00:00 thứ Hai VN, dù phiên DB đặt TimeZone UTC hay giờ VN', async () => {
      // Cửa sổ 1 tuần cắt theo now() của DB, không giả được: sát 00:00 thứ Hai VN thì đợi sang tuần mới rồi mới dựng dữ liệu.
      const toNextWeek = vnMonday(new Date()).getTime() + 7 * DAY - Date.now();
      if (toNextWeek < 20_000) await new Promise((r) => setTimeout(r, toNextWeek + 1_000));
      const monday = vnMonday(new Date());
      const week = vnLabel(monday);
      const vnSession = new AdminReportsService(inVnSession(prisma));
      const before = [await reports.reviewFunnel(1), await vnSession.reviewFunnel(1)];
      const { userId, variationId } = await buyer();
      await deliver(userId, variationId, { deliveredAt: new Date(monday.getTime() - 30 * 60_000) }); // 23:30 Chủ nhật VN: ngoài cửa sổ
      await deliver(userId, variationId, { deliveredAt: new Date(monday.getTime() + 30 * 60_000) }); // 00:30 thứ Hai VN: trong cửa sổ
      const after = [await reports.reviewFunnel(1), await vnSession.reviewFunnel(1)];
      for (const i of [0, 1]) {
        expect(after[i]!.total.delivered - before[i]!.total.delivered).toBe(1);
        expect(delivered(after[i]!, week) - delivered(before[i]!, week)).toBe(1);
      }
    });
  });
});
