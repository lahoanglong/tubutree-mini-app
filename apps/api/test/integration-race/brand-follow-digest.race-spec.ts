import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { BrandFollowDigestService, BRAND_FOLLOW_DIGEST_TEMPLATE } from '../../src/modules/lifecycle/brand-follow-digest.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createRealUser, createUser, randCode, warmPool } from './helpers';

/**
 * W165 trên Postgres THẬT: hai câu SQL thô của bản tin nhãn theo dõi (món công khai của nhãn đã xuất bản + người theo dõi, `ANY(...::text[])`) và việc
 * loại món đã nêu qua `notification_logs`. Mock Prisma không bắt được lỗi cú pháp/tên cột/kiểu mảng của câu thô nên chạy ở đây.
 */
const DAY = 86_400_000;

describe('BrandFollowDigestService trên Postgres thật', () => {
  let prisma: PrismaService;
  let svc: BrandFollowDigestService;
  let notify: jest.Mock;
  const tag = randCode(8);
  const brandIds: string[] = [];
  const productIds: string[] = [];
  const userIds: string[] = [];
  /** Khách của ca đang chạy: dữ liệu ca trước còn trong DB (dọn ở afterAll) không được lẫn vào kết quả. */
  let mine: string[] = [];
  let n = 0;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });

  beforeEach(() => {
    mine = [];
    notify = jest.fn().mockResolvedValue(undefined);
    svc = new BrandFollowDigestService(prisma, new SystemConfigService(prisma), { notify } as unknown as NotificationsService);
  });

  afterAll(async () => {
    await prisma.notificationLog.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
    await prisma.brandFollow.deleteMany({ where: { brandId: { in: brandIds } } }).catch(() => undefined);
    await prisma.variation.deleteMany({ where: { productId: { in: productIds } } }).catch(() => undefined);
    await prisma.product.deleteMany({ where: { id: { in: productIds } } }).catch(() => undefined);
    await prisma.brand.deleteMany({ where: { id: { in: brandIds } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
    await prisma?.$disconnect();
  });

  async function brand(over: { isPublished?: boolean } = {}) {
    const k = `${tag}-${++n}`;
    const b = await prisma.brand.create({ data: { slug: `w165-${k.toLowerCase()}`, name: `W165 ${k}`, isPublished: over.isPublished ?? true } });
    brandIds.push(b.id);
    return b;
  }
  async function product(
    brandId: string,
    o: { name?: string; active?: boolean; approval?: 'APPROVED' | 'PENDING_REVIEW'; createdDaysAgo?: number; variations?: { retail: number; sale?: number | null; stock: number; active?: boolean }[] } = {},
  ) {
    const k = `${tag}-${++n}`;
    const p = await prisma.product.create({
      data: {
        pancakeId: `w165-p-${k}`,
        brand: 'IT',
        brandId,
        slug: `w165-sp-${k.toLowerCase()}`,
        name: o.name ?? `SP ${k}`,
        description: 'IT',
        basePrice: 100_000,
        isActive: o.active ?? true,
        approvalStatus: o.approval ?? 'APPROVED',
        thumbnail: 'https://img.test/x.jpg',
        createdAt: new Date(Date.now() - (o.createdDaysAgo ?? 30) * DAY),
      },
    });
    productIds.push(p.id);
    let i = 0;
    for (const v of o.variations ?? [{ retail: 100_000, stock: 10 }]) {
      await prisma.variation.create({
        data: { pancakeId: `w165-v-${k}-${i}`, productId: p.id, sku: `W165-${k}-${i++}`, name: 'Mặc định', attributes: {}, retailPrice: v.retail, salePrice: v.sale ?? null, stock: v.stock, isActive: v.active ?? true },
      });
    }
    return p;
  }
  async function follower(brandId: string, real = true) {
    const u = real ? await createRealUser(prisma) : await createUser(prisma, { zaloId: `guest_${randCode(10)}` });
    userIds.push(u.id);
    mine.push(u.id);
    await prisma.brandFollow.create({ data: { userId: u.id, brandId } });
    return u;
  }
  /** (khách → mã món đã nêu) của các tin gửi cho khách của ca này. */
  const sent = () =>
    Object.fromEntries(
      notify.mock.calls.filter((c) => mine.includes(c[0] as string)).map((c) => [c[0] as string, ((c[2] as Record<string, string>).product_ids ?? '').split(',').sort()]),
    );

  it('món mới và món đang giảm giá của nhãn đã xuất bản được gom thành MỘT tin cho khách thật theo dõi nhãn, kèm trang nhãn', async () => {
    const b = await brand();
    const newP = await product(b.id, { createdDaysAgo: 1 });
    const saleP = await product(b.id, { variations: [{ retail: 100_000, sale: 70_000, stock: 5 }] });
    await product(b.id); // cũ, không giảm: không nêu
    const u = await follower(b.id);
    await svc.processAll(new Date());
    expect(sent()).toEqual({ [u.id]: [newP.id, saleP.id].sort() });
    const call = notify.mock.calls.find((c) => c[0] === u.id)!;
    expect(call[1]).toBe(BRAND_FOLLOW_DIGEST_TEMPLATE);
    expect(call[2]).toMatchObject({ summary: `${b.name} có 1 món mới và 1 món đang giảm giá`, brand_slug: b.slug });
    expect(call[3]).toMatchObject({ inAppOnly: true });
  });

  it('không nêu: nhãn chưa xuất bản, món đang tắt hoặc chưa duyệt, hết hàng, giá bất thường; khách guest không nhận', async () => {
    const hidden = await brand({ isPublished: false });
    const live = await brand();
    await product(hidden.id, { createdDaysAgo: 1 });
    await product(live.id, { createdDaysAgo: 1, active: false });
    await product(live.id, { createdDaysAgo: 1, approval: 'PENDING_REVIEW' });
    await product(live.id, { createdDaysAgo: 1, variations: [{ retail: 100_000, stock: 0 }] });
    await product(live.id, { createdDaysAgo: 1, variations: [{ retail: 880, stock: 5 }] });
    const ok = await product(live.id, { createdDaysAgo: 1 });
    const uHidden = await follower(hidden.id);
    const guest = await follower(live.id, false);
    const uLive = await follower(live.id);
    await svc.processAll(new Date());
    expect(sent()).toEqual({ [uLive.id]: [ok.id] });
    expect(Object.keys(sent())).not.toContain(guest.id);
    expect(Object.keys(sent())).not.toContain(uHidden.id);
  });

  it('mức giảm tính trên phân loại còn hàng giảm sâu nhất; dưới 10% hoặc phân loại giảm đã hết hàng thì không tính', async () => {
    const b = await brand();
    const deep = await product(b.id, { variations: [{ retail: 100_000, sale: 85_000, stock: 5 }, { retail: 100_000, sale: null, stock: 5 }] });
    await product(b.id, { variations: [{ retail: 100_000, sale: 95_000, stock: 5 }] });
    await product(b.id, { variations: [{ retail: 100_000, sale: 50_000, stock: 0 }, { retail: 100_000, sale: null, stock: 5 }] });
    const u = await follower(b.id);
    await svc.processAll(new Date());
    expect(sent()).toEqual({ [u.id]: [deep.id] });
  });

  it('nhiều nhãn: chỉ món của nhãn khách theo dõi; khách theo dõi hai nhãn nhận một tin gom cả hai, không có brand_slug', async () => {
    const a = await brand();
    const c = await brand();
    const pa = await product(a.id, { createdDaysAgo: 1 });
    const pc = await product(c.id, { createdDaysAgo: 1 });
    const onlyA = await follower(a.id);
    const both = await follower(a.id);
    await prisma.brandFollow.create({ data: { userId: both.id, brandId: c.id } });
    await svc.processAll(new Date());
    expect(sent()).toEqual({ [onlyA.id]: [pa.id], [both.id]: [pa.id, pc.id].sort() });
    const call = notify.mock.calls.find((x) => x[0] === both.id)!;
    expect(call[2]).not.toHaveProperty('brand_slug');
  });

  it('món đã nêu trong bản tin của khách trong 7 ngày (đọc từ notification_logs thật) không nêu lại; bản tin quá 7 ngày thì nêu lại', async () => {
    const b = await brand();
    const p1 = await product(b.id, { variations: [{ retail: 100_000, sale: 70_000, stock: 5 }] });
    const p2 = await product(b.id, { variations: [{ retail: 100_000, sale: 60_000, stock: 5 }] });
    const recent = await follower(b.id);
    const stale = await follower(b.id);
    await prisma.notificationLog.create({ data: { userId: recent.id, templateCode: BRAND_FOLLOW_DIGEST_TEMPLATE, channel: 'INAPP', status: 'SENT', payload: { body: 'x', data: { product_ids: p1.id } }, sentAt: new Date(Date.now() - 2 * DAY) } });
    await prisma.notificationLog.create({ data: { userId: stale.id, templateCode: BRAND_FOLLOW_DIGEST_TEMPLATE, channel: 'INAPP', status: 'SENT', payload: { body: 'x', data: { product_ids: p1.id } }, sentAt: new Date(Date.now() - 9 * DAY) } });
    await svc.processAll(new Date());
    expect(sent()).toEqual({ [recent.id]: [p2.id], [stale.id]: [p1.id, p2.id].sort() });
  });

  it('"đang giảm giá" theo phân loại ĐẠI DIỆN của thẻ (giá đang bán thấp nhất còn hàng): giảm chỉ ở phân loại đắt hơn, không phải đại diện, thì không nêu', async () => {
    const b = await brand();
    // Thẻ hiện 100.000đ không gạch giá; 3,8L giảm 15% nhưng khách không thấy ở thẻ/trang mặc định.
    await product(b.id, { variations: [{ retail: 100_000, stock: 5 }, { retail: 400_000, sale: 340_000, stock: 5 }] });
    const rep = await product(b.id, { variations: [{ retail: 100_000, sale: 80_000, stock: 5 }, { retail: 400_000, stock: 5 }] });
    const u = await follower(b.id);
    await svc.processAll(new Date());
    expect(sent()).toEqual({ [u.id]: [rep.id] });
  });

  it('chỉ món mới hoặc đang giảm vào danh sách: điều kiện nằm trong SQL nên món giảm giá lâu năm không bị món mới đẩy ra', async () => {
    const b = await brand();
    for (let i = 0; i < 3; i++) await product(b.id, { createdDaysAgo: 1 });
    const old = await product(b.id, { createdDaysAgo: 400, variations: [{ retail: 100_000, sale: 60_000, stock: 5 }] });
    await product(b.id, { createdDaysAgo: 400 }); // cũ và không giảm: không vào danh sách
    const u = await follower(b.id);
    await svc.processAll(new Date());
    expect(sent()[u.id]).toHaveLength(4);
    expect(sent()[u.id]).toContain(old.id);
  });

  it('Mini App đang ẩn thương hiệu/danh mục hạn chế (cờ mặc định bật): món Visante và món gán danh mục Mỹ phẩm không vào bản tin; thương hiệu thường vẫn có', async () => {
    const b = await brand();
    const vis = await prisma.product.create({
      data: { pancakeId: `w165-vis-${tag}`, brand: 'Visante', brandId: b.id, slug: `w165-vis-${tag.toLowerCase()}`, name: 'SP Visante', description: 'IT', basePrice: 100_000, isActive: true, approvalStatus: 'APPROVED', thumbnail: 'https://img.test/x.jpg' },
    });
    productIds.push(vis.id);
    await prisma.variation.create({ data: { pancakeId: `w165-visv-${tag}`, productId: vis.id, sku: `W165-VIS-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: 100_000, stock: 5, isActive: true } });
    const skin = await product(b.id, { createdDaysAgo: 1 });
    await prisma.product.update({ where: { id: skin.id }, data: { categoryIds: ['cat-skincare'] } });
    const ok = await product(b.id, { createdDaysAgo: 1 });
    const u = await follower(b.id);
    await svc.processAll(new Date());
    expect(sent()).toEqual({ [u.id]: [ok.id] });
  });
});

