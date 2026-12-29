import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { listLiveBanners } from '../../src/modules/campaigns/campaign-public';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import { MerchOrderService } from '../../src/modules/merch-shelves/merch-order.service';
import { randCode } from './helpers';

/**
 * Xếp banner và combo Trang chủ trên Postgres thật: câu UPDATE thô (`unnest` hai mảng), khoá dòng + khoá tư vấn giữa hai giao dịch, và thứ tự khách đọc
 * (`listLiveBanners`) đổi theo. Mock Prisma không kiểm được SQL thô hay khoá.
 */
describe('Xếp thứ tự banner và combo Trang chủ (real Postgres)', () => {
  let prisma: PrismaService;
  let svc: MerchOrderService;
  // Chỉ chữ cái: tag có số dễ khớp mẫu đóng gói ("8x 3") của catalog.
  const t = randCode(8).replace(/[^A-Z]/g, 'Q').toLowerCase().replace(/x/g, 'q');
  const ADMIN_A = `mor-admin-a-${t}`;
  const ADMIN_B = `mor-admin-b-${t}`;
  const campaignIds: string[] = [];
  const bundleIds: string[] = [];
  const day = 86_400_000;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    svc = new MerchOrderService(prisma, new CatalogService(prisma));
    const now = Date.now();
    for (const i of [0, 1, 2]) {
      const c = await prisma.campaign.create({
        data: {
          slug: `mor-${t}-${i}`,
          title: `Banner lễ ${t} ${i}`,
          placement: 'HOME_TOP',
          // Trang chiến dịch không có món thì không lên banner, nên banner thử thứ tự trỏ màn khác.
          linkType: 'URL_INTERNAL',
          linkValue: '/offers',
          image: `https://img.example/mor-${t}-${i}.webp`,
          startAt: new Date(now - day),
          endAt: new Date(now + 30 * day),
          sortOrder: 9000 + i,
        },
      });
      campaignIds.push(c.id);
      const b = await prisma.bundle.create({
        data: { kind: 'BUNDLE_PCT', title: `Combo ${t} ${i}`, pct: 10, startAt: new Date(now - day), endAt: new Date(now + 30 * day), sortOrder: 9000 + i },
      });
      bundleIds.push(b.id);
    }
  });

  afterAll(async () => {
    await prisma.userAdminEvent.deleteMany({ where: { userId: { in: [ADMIN_A, ADMIN_B] } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
    await prisma.bundle.deleteMany({ where: { id: { in: bundleIds } } });
    await prisma?.$disconnect();
  });

  /** Đưa `mine` (theo thứ tự cho) lên đầu, phần còn lại giữ thứ tự cũ. */
  const toFront = (all: readonly string[], mine: readonly string[]) => [...mine, ...all.filter((id) => !mine.includes(id))];

  it('banner: lưu thứ tự mới thì khách đọc đúng thứ tự đó, sortOrder 0..n-1, có nhật ký', async () => {
    const before = await svc.get('home_banners');
    const ids = before.items.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(campaignIds));
    const wanted = toFront(ids, [campaignIds[2]!, campaignIds[0]!, campaignIds[1]!]);

    const after = await svc.save({ kind: 'home_banners', version: before.version, ids: wanted }, ADMIN_A);
    expect(after.items.map((i) => i.id)).toEqual(wanted);
    expect(after.version).not.toBe(before.version);

    const live = await listLiveBanners(prisma, 'HOME_TOP');
    expect(live.slice(0, 3).map((b) => b.id)).toEqual([campaignIds[2], campaignIds[0], campaignIds[1]]);
    const rows = await prisma.campaign.findMany({ where: { id: { in: campaignIds } }, select: { id: true, sortOrder: true } });
    expect(Object.fromEntries(rows.map((r) => [r.id, r.sortOrder]))).toEqual({ [campaignIds[2]!]: 0, [campaignIds[0]!]: 1, [campaignIds[1]!]: 2 });
    expect(await prisma.userAdminEvent.count({ where: { userId: ADMIN_A, reason: 'order:home_banners' } })).toBe(1);
  });

  it('hai admin lưu cùng lúc từ cùng một bản: đúng một người thắng, người kia 409, không ghi đè', async () => {
    const base = await svc.get('home_banners');
    const ids = base.items.map((i) => i.id);
    const a = toFront(ids, [campaignIds[0]!, campaignIds[1]!, campaignIds[2]!]);
    const b = toFront(ids, [campaignIds[1]!, campaignIds[2]!, campaignIds[0]!]);
    const results = await Promise.allSettled([
      svc.save({ kind: 'home_banners', version: base.version, ids: a }, ADMIN_A),
      svc.save({ kind: 'home_banners', version: base.version, ids: b }, ADMIN_B),
    ]);
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]!.reason).toBeInstanceOf(ConflictException);
    const winner = (won[0] as PromiseFulfilledResult<Awaited<ReturnType<MerchOrderService['save']>>>).value.items.map((i) => i.id);
    expect((await svc.get('home_banners')).items.map((i) => i.id)).toEqual(winner);
  });

  it('bản cũ sau khi banner bị sửa ở tab Chiến dịch: 409, thứ tự giữ nguyên', async () => {
    const base = await svc.get('home_banners');
    await prisma.campaign.update({ where: { id: campaignIds[0]! }, data: { title: `Banner lễ ${t} sửa` } });
    const reversed = [...base.items.map((i) => i.id)].reverse();
    await expect(svc.save({ kind: 'home_banners', version: base.version, ids: reversed }, ADMIN_A)).rejects.toBeInstanceOf(ConflictException);
    expect((await svc.get('home_banners')).items.map((i) => i.id)).toEqual(base.items.map((i) => i.id));
  });

  it('combo: lưu thứ tự mới vào bundles', async () => {
    const before = await svc.get('home_combos');
    const ids = before.items.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(bundleIds));
    const wanted = toFront(ids, [bundleIds[1]!, bundleIds[2]!, bundleIds[0]!]);
    const after = await svc.save({ kind: 'home_combos', version: before.version, ids: wanted }, ADMIN_A);
    expect(after.items.map((i) => i.id)).toEqual(wanted);
    const rows = await prisma.bundle.findMany({ where: { id: { in: bundleIds } }, orderBy: { sortOrder: 'asc' }, select: { id: true } });
    expect(rows.map((r) => r.id)).toEqual([bundleIds[1], bundleIds[2], bundleIds[0]]);
  });

  // Chạy cuối: thêm 41 combo làm danh sách bị cắt ở 40.
  it('hơn 40 combo: sau khi lưu, mục ngoài danh sách đứng sau mọi mục đã xếp (không chen lên đầu)', async () => {
    const now = Date.now();
    for (let i = 0; i < 41; i++) {
      const b = await prisma.bundle.create({
        data: { kind: 'BUNDLE_PCT', title: `Combo dư ${t} ${i}`, pct: 5, startAt: new Date(now - day), endAt: new Date(now + 30 * day), sortOrder: 0 },
      });
      bundleIds.push(b.id);
    }
    const before = await svc.get('home_combos');
    expect(before.truncated).toBe(true);
    const listed = before.items.map((i) => i.id);
    const wanted = [...listed.slice(1), listed[0]!];
    const after = await svc.save({ kind: 'home_combos', version: before.version, ids: wanted }, ADMIN_A);
    expect(after.items.map((i) => i.id)).toEqual(wanted);
    const outside = await prisma.bundle.findMany({ where: { kind: 'BUNDLE_PCT', isActive: true, endAt: { gt: new Date() }, id: { notIn: wanted } }, select: { sortOrder: true } });
    expect(outside.length).toBeGreaterThan(0);
    expect(outside.every((r) => r.sortOrder >= 40)).toBe(true);
  });

});
