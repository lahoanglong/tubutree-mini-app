import { PrismaService } from '../../src/prisma/prisma.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { ReorderCycleReminderService } from '../../src/modules/lifecycle/reorder-cycle-reminder.service';
import { createOrder as createOrderRow, createRealUser as createRealUserRow, randCode, warmPool } from './helpers';

const DAY = 864e5;

/**
 * Nhắc mua lại theo chu kỳ từng nhóm hàng trên Postgres THẬT: câu đọc ứng viên (DISTINCT ON, con trỏ, lọc đặt lại/đã nhắc/trả hàng), nhận
 * việc bằng INSERT … ON CONFLICT … WHERE, hai lượt song song chỉ một tin. DB dùng chung với spec khác: mọi kiểm chỉ xét khách của file này.
 */
describe('Nhắc mua lại theo chu kỳ (real Postgres)', () => {
  let prisma: PrismaService;
  const values: Record<string, unknown> = { 'retention.reorder_cycle_enabled': true };
  const config = { get: async <T>(k: string, fb?: T): Promise<T> => (k in values ? (values[k] as T) : (fb as T)) } as unknown as SystemConfigService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const notifications = { notify } as unknown as NotificationsService;
  const now = new Date();
  const tag = randCode(8).toLowerCase();
  let foodVariation: string;
  let dishVariation: string;
  const productIds: string[] = [];
  const userIds: string[] = [];
  const orderIds: string[] = [];
  let storefrontId: string;

  const createRealUser = async () => {
    const u = await createRealUserRow(prisma, { notifyPromo: true });
    userIds.push(u.id);
    return u;
  };
  // Tên dòng đơn là tên thật của sản phẩm: luật phân nhóm đọc tên ở dòng đơn (ảnh chụp lúc mua), không đọc bảng sản phẩm.
  const names = new Map<string, string>();
  const order = async (userId: string, variationId: string, deliveredDaysAgo: number, over: Record<string, unknown> = {}) => {
    const o = await createOrderRow(prisma, {
      userId,
      status: 'DELIVERED',
      createdAt: new Date(now.getTime() - (deliveredDaysAgo + 1) * DAY),
      deliveredAt: new Date(now.getTime() - deliveredDaysAgo * DAY),
      items: { create: { variationId, productName: names.get(variationId)!, variationName: '500ml', productSlug: `it-${tag}`, unitPrice: 50_000, quantity: 1, total: 50_000 } },
      ...over,
    });
    orderIds.push(o.id);
    return o;
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const owner = await createRealUser();
    const sf = await prisma.storefront.create({
      data: { type: 'CTV', slug: `it-rc-${tag}`, ownerUserId: owner.id, title: 'Chợ IT', bankAccountNo: '0123456789', bankAccountName: 'IT', warehousePhone: owner.phone, warehouseAddress: 'IT', isPublished: true },
    });
    storefrontId = sf.id;
    values['food.chodeli_storefront_id'] = storefrontId;
    const food = await prisma.product.create({
      data: { brand: 'IT', slug: `it-rc-${tag}-rau`, name: `Rau muống IT ${tag}`, description: 'IT', basePrice: 20_000, storefrontId, approvalStatus: 'APPROVED' },
    });
    const dish = await prisma.product.create({
      data: { brand: 'IT', slug: `it-rc-${tag}-nrc`, name: `Nước rửa chén IT ${tag} 500ml`, description: 'IT', basePrice: 50_000, approvalStatus: 'APPROVED' },
    });
    productIds.push(food.id, dish.id);
    foodVariation = (await prisma.variation.create({ data: { productId: food.id, sku: `IT-RC-${tag}-F`, name: '500g', attributes: {}, retailPrice: 20_000, stock: 10 } })).id;
    dishVariation = (await prisma.variation.create({ data: { productId: dish.id, sku: `IT-RC-${tag}-D`, name: '500ml', attributes: {}, retailPrice: 50_000, stock: 10 } })).id;
    names.set(foodVariation, food.name);
    names.set(dishVariation, dish.name);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.reorderReminder.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.returnRequest.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      await prisma.variation.deleteMany({ where: { productId: { in: productIds } } });
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
      if (storefrontId) await prisma.storefront.deleteMany({ where: { id: storefrontId } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma?.$disconnect();
  });

  beforeEach(() => notify.mockReset().mockResolvedValue(undefined));

  const service = () => new ReorderCycleReminderService(prisma, config, notifications);
  const runOnce = (svc: ReorderCycleReminderService) => (svc as unknown as { runOnce(now: Date): Promise<unknown> }).runOnce(now);
  const callsFor = (userId: string) => notify.mock.calls.filter((c: unknown[]) => c[0] === userId);

  it('thực phẩm giao 6 ngày trước: một tin; chạy lại không nhắc lần hai; sổ ghi mốc nhắc', async () => {
    const u = await createRealUser();
    await order(u.id, foodVariation, 6);
    await runOnce(service());
    await runOnce(service());
    const calls = callsFor(u.id);
    expect(calls).toHaveLength(1);
    expect(calls[0]![2]).toMatchObject({ variation_id: foodVariation });
    const row = await prisma.reorderReminder.findUniqueOrThrow({ where: { userId_variationId: { userId: u.id, variationId: foodVariation } } });
    expect(row.remindedAt).not.toBeNull();
  });

  it('nước rửa chén giao 10 ngày trước chưa tới hạn; 25 ngày trước thì tới', async () => {
    const early = await createRealUser();
    const due = await createRealUser();
    await order(early.id, dishVariation, 10);
    await order(due.id, dishVariation, 25);
    await runOnce(service());
    expect(callsFor(early.id)).toHaveLength(0);
    expect(callsFor(due.id)).toHaveLength(1);
  });

  it('mốc nước rửa chén là 30 ngày, không phải mặc định: đổi mặc định thành 60 thì vẫn nhắc ở ngày 25', async () => {
    values['reorder.default_cycle_days'] = 60;
    try {
      const u = await createRealUser();
      await order(u.id, dishVariation, 25);
      await runOnce(service());
      expect(callsFor(u.id)).toHaveLength(1);
    } finally {
      delete values['reorder.default_cycle_days'];
    }
  });

  it('khách MSS báo từ chối tin Zalo: không nhắc', async () => {
    const u = await createRealUser();
    await prisma.user.update({ where: { id: u.id }, data: { notifyOrderZaloSource: 'mss_opt_out' } });
    await order(u.id, foodVariation, 6);
    await runOnce(service());
    expect(callsFor(u.id)).toHaveLength(0);
  });

  it('đã đặt lại món (đơn mới đang giao) hoặc đã gửi yêu cầu trả: không nhắc', async () => {
    const rebought = await createRealUser();
    await order(rebought.id, foodVariation, 6);
    await order(rebought.id, foodVariation, 0, { status: 'SHIPPING', deliveredAt: null, createdAt: new Date(now.getTime() - DAY) });
    const returned = await createRealUser();
    const r = await order(returned.id, foodVariation, 6);
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: r.id } });
    await prisma.returnRequest.create({
      data: { orderId: r.id, userId: returned.id, reason: 'IT', status: 'REQUESTED', items: { create: { orderItemId: item.id, quantity: 1 } } },
    });
    await runOnce(service());
    expect(callsFor(rebought.id)).toHaveLength(0);
    expect(callsFor(returned.id)).toHaveLength(0);
  });

  it('hai lượt chạy song song: một tin cho khách', async () => {
    const u = await createRealUser();
    await order(u.id, foodVariation, 6);
    await order(u.id, dishVariation, 25);
    await Promise.all([runOnce(service()), runOnce(service())]);
    const calls = callsFor(u.id);
    expect(calls).toHaveLength(1);
    expect(String((calls[0]![2] as Record<string, string>).product)).toContain('và 1 món khác');
  });

  it('đọc mỗi trang một dòng (con trỏ userId, variationId): hai món của khách nằm ở hai trang vẫn gộp thành một tin', async () => {
    const u = await createRealUser();
    await order(u.id, foodVariation, 6);
    await order(u.id, dishVariation, 25);
    const page = ReorderCycleReminderService.PAGE;
    const pages = ReorderCycleReminderService.MAX_PAGES;
    Object.defineProperty(ReorderCycleReminderService, 'PAGE', { value: 1, configurable: true });
    // Đủ trang để đi hết ứng viên của DB dùng chung (dòng còn sót của spec khác cũng là ứng viên).
    Object.defineProperty(ReorderCycleReminderService, 'MAX_PAGES', { value: 100_000, configurable: true });
    try {
      await expect(runOnce(service())).resolves.toMatchObject({ failed: 0 });
    } finally {
      Object.defineProperty(ReorderCycleReminderService, 'PAGE', { value: page, configurable: true });
      Object.defineProperty(ReorderCycleReminderService, 'MAX_PAGES', { value: pages, configurable: true });
    }
    const calls = callsFor(u.id);
    expect(calls).toHaveLength(1);
    expect(String((calls[0]![2] as Record<string, string>).product)).toContain('và 1 món khác');
  });
});
