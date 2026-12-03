import { PrismaService } from '../../src/prisma/prisma.service';
import { loadCampaignOps } from '../../src/modules/admin/campaign-ops';
import { createOrder, createUser, deleteItData, warmPool } from './helpers';

/**
 * W176 trên Postgres thật: thẻ admin "Vận hành 12.12" (`GET /admin/dashboard/campaign-ops`). Câu đếm đơn theo giờ dùng `make_interval(hours => $n)`: tham số số
 * nguyên của Prisma đi vào là bigint và Postgres không có `make_interval(hours => bigint)`, nên cả endpoint trả 500 trên PROD mà spec mock `$queryRaw` ở
 * campaign-ops.spec.ts không thể thấy. Spec này chạy đủ các truy vấn của thẻ trên DB thật và đối chiếu số đơn theo giờ VN.
 */
describe('w176: thẻ Vận hành 12.12 chạy được trên DB thật', () => {
  let prisma: PrismaService;
  const userIds: string[] = [];
  const orderIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await deleteItData(prisma, { userIds });
    await prisma?.$disconnect();
  });

  it('không lỗi cú pháp/kiểu; đơn theo giờ VN đúng, đơn huỷ không tính, đơn chờ đóng gói quá 2 giờ được đếm', async () => {
    const user = await createUser(prisma);
    userIds.push(user.id);
    // Ngày VN của một mốc cố định xa quá khứ gần (không phụ thuộc giờ chạy thật): 00:00 giờ VN = 17:00 UTC hôm trước.
    const vnDayStartUtc = Date.UTC(2026, 11, 12) - 7 * 3_600_000;
    const at = (hourVn: number) => new Date(vnDayStartUtc + hourVn * 3_600_000 + 5 * 60_000);
    const mk = async (createdAt: Date, over: Record<string, unknown> = {}) => {
      const o = await createOrder(prisma, { userId: user.id, createdAt, total: 120_000, ...over } as never);
      orderIds.push(o.id);
      return o;
    };
    await mk(at(9));
    await mk(at(9));
    await mk(at(14));
    await mk(at(10), { status: 'CANCELLED' });
    // Đơn kho Tubu đã xác nhận từ lúc 09:05, "bây giờ" là 20:00 → chờ đóng gói quá 2 giờ.
    const stuck = await mk(at(9), { status: 'CONFIRMED', fulfiller: 'TUBU' });

    const ops = await loadCampaignOps(prisma, new Date(vnDayStartUtc + 20 * 3_600_000));
    const byHour = new Map(ops.hourly.map((h) => [h.hour, h]));
    expect(ops.hourly).toHaveLength(24);
    // Hai đơn mặc định (DELIVERED/CONFIRMED tuỳ createOrder) + đơn CONFIRMED cùng giờ 9; đơn huỷ giờ 10 không tính.
    expect(byHour.get(9)?.orders).toBe(3);
    expect(byHour.get(14)?.orders).toBe(1);
    expect(byHour.get(10)?.orders).toBe(0);
    expect(ops.hourlyTotal.orders).toBe(4);
    expect(ops.peakHour).toBe(9);
    expect(ops.stuckOrders.thresholdMinutes).toBe(120);
    expect(ops.stuckOrders.items.map((i) => i.code)).toContain(stuck.code);
    expect(Array.isArray(ops.combos.items)).toBe(true);
    expect(Array.isArray(ops.coupons.warnings)).toBe(true);
  });
});
