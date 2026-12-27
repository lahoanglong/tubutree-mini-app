import { PrismaService } from '../../src/prisma/prisma.service';
import { BRAND_BACKFILL_ACTOR, runBrandBackfill } from '../../src/modules/brand/brand-link-backfill.core';
import { BrandService } from '../../src/modules/brand/brand.service';
import { PancakeSyncService } from '../../src/modules/integrations/pancake/pancake-sync.service';
import type { PancakeClient } from '../../src/modules/integrations/pancake/pancake.client';
import { BrandFollowDigestService } from '../../src/modules/lifecycle/brand-follow-digest.service';
import type { LifecycleService } from '../../src/modules/lifecycle/lifecycle.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createRealUser, deleteItData, randCode, warmPool } from './helpers';

/** Món đồng bộ từ Pancake tự vào trang thương hiệu, và script nối bù cho món cũ, trên Postgres THẬT. */
const SINCE = '2026-12-27T00:00:00.000Z';
const DAY = 86_400_000;
const lifecycle = { notifyWishlistPriceDrop: jest.fn().mockResolvedValue(undefined) } as unknown as LifecycleService;

describe('Nối món vào thương hiệu (real Postgres)', () => {
  let prisma: PrismaService;
  const brandIds: string[] = [];
  const userIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });
  const clean = async () => {
    const ids = (await prisma.product.findMany({ where: { pancakeId: { startsWith: 'it-bl-' } }, select: { id: true } })).map((p) => p.id);
    await prisma.adminAuditLog.deleteMany({ where: { OR: [{ actorId: { in: [BRAND_BACKFILL_ACTOR, 'it-bl-admin'] } }, { targetIds: { hasSome: ids } }] } });
    await deleteItData(prisma, { productIds: ids });
    await prisma.brandFollow.deleteMany({ where: { brandId: { in: brandIds } } });
    await prisma.brand.deleteMany({ where: { id: { in: brandIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    brandIds.length = 0;
    userIds.length = 0;
  };
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await prisma.$disconnect();
  });

  const brand = async (name: string) => {
    const b = await prisma.brand.create({ data: { name, slug: `it-bl-${randCode(8).toLowerCase()}`, isPublished: true } });
    brandIds.push(b.id);
    return b;
  };
  const item = (key: string, name: string) => ({
    id: `it-bl-${key}`,
    name,
    variations: [{ id: `it-bl-v-${key}`, sku: `IT-BL-${key}`, retail_price: 100_000, remain_quantity: 5, fields: {}, images: [] }],
  });
  const sync = (...data: ReturnType<typeof item>[]) => {
    const client = {
      isConfigured: () => true,
      fetchProducts: jest.fn(async (page: number) => ({ success: true, data: page === 1 ? data : [], total_pages: 1, total_entries: data.length })),
    } as unknown as PancakeClient;
    return new PancakeSyncService(prisma, client, lifecycle).syncProducts(SINCE);
  };
  const get = (key: string) => prisma.product.findUniqueOrThrow({ where: { pancakeId: `it-bl-${key}` }, select: { id: true, brand: true, brandId: true } });
  const old = (key: string, o: { brand: string; brandId?: string; daysAgo?: number }) =>
    prisma.product.create({
      data: {
        pancakeId: `it-bl-${key}`,
        slug: `it-bl-${key}`,
        name: `Món ${key}`,
        description: 'IT',
        basePrice: 100_000,
        brand: o.brand,
        brandId: o.brandId ?? null,
        createdAt: new Date(Date.now() - (o.daysAgo ?? 30) * DAY),
        variations: { create: { pancakeId: `it-bl-v-${key}`, sku: `IT-BL-${key}`, name: 'Mặc định', attributes: {}, retailPrice: 100_000, stock: 5, pancakeStock: 5 } },
      },
    });
  const brands = () => new BrandService(prisma, new SystemConfigService(prisma), {} as never);

  describe('đồng bộ Pancake', () => {
    it('món mới có tên khớp (khác hoa thường) vào ngay trang thương hiệu; hai lượt liền nhau vẫn thế', async () => {
      const b = await brand('PINEBOO');
      await sync(item('a', 'Xịt tràm Pineboo 150ml'));
      await sync(item('a', 'Xịt tràm Pineboo 150ml'));
      expect(await get('a')).toMatchObject({ brand: 'Pineboo', brandId: b.id });
    });

    it('tên thương hiệu chưa có dòng nào thì để trống và không tạo thương hiệu mới', async () => {
      const before = await prisma.brand.count();
      await sync(item('a', 'Xịt tràm Pineboo 150ml'));
      expect(await get('a')).toMatchObject({ brand: 'Pineboo', brandId: null });
      expect(await prisma.brand.count()).toBe(before);
    });

    it('hai dòng thương hiệu chỉ khác hoa thường thì không đoán', async () => {
      await brand('PINEBOO');
      await brand('pineboo');
      await sync(item('a', 'Xịt tràm Pineboo 150ml'));
      expect((await get('a')).brandId).toBeNull();
    });

    it('chữ chung không tự nối dù có thương hiệu trùng tên', async () => {
      if (!(await prisma.brand.findFirst({ where: { name: 'Tubu Tree' } }))) await brand('Tubu Tree');
      await sync(item('a', 'Cà phê muối túi 50x16g'));
      expect(await get('a')).toMatchObject({ brand: 'Tubu Tree', brandId: null });
    });

    it('món cũ đổi từ chữ chung sang tên thật thì được nối; món đã thuộc thương hiệu khác thì giữ', async () => {
      const b = await brand('Pineboo');
      const other = await brand(`Khác ${randCode(6)}`);
      await old('a', { brand: 'Tubu Tree' });
      await old('b', { brand: 'Tubu Tree', brandId: other.id });
      await sync(item('a', 'Xịt tràm Pineboo 150ml'), item('b', 'Dầu tắm Pineboo 1L'));
      expect(await get('a')).toMatchObject({ brand: 'Pineboo', brandId: b.id });
      expect(await get('b')).toMatchObject({ brand: 'Pineboo', brandId: other.id });
    });

    it('món admin đã gỡ thì hai lượt đồng bộ sau không nối lại', async () => {
      const b = await brand('Pineboo');
      await sync(item('a', 'Xịt tràm Pineboo 150ml'));
      const { id } = await get('a');
      expect(await brands().detachProducts(b.id, [id], 'it-bl-admin')).toEqual({ detached: 1 });
      await sync(item('a', 'Xịt tràm Pineboo 150ml'));
      await sync(item('a', 'Xịt tràm Pineboo 150ml mới'));
      expect((await get('a')).brandId).toBeNull();
    });

    it('món mang chữ chung admin đã gỡ, sau đó tên lộ ra thương hiệu: ghi chữ nhưng không nối lại', async () => {
      const b = await brand('Pineboo');
      const p = await old('a', { brand: 'Tubu Tree', brandId: b.id });
      await brands().detachProducts(b.id, [p.id], 'it-bl-admin');
      await sync(item('a', 'Xịt tràm Pineboo 150ml'));
      expect(await get('a')).toMatchObject({ brand: 'Pineboo', brandId: null });
    });
  });

  describe('script nối bù', () => {
    const run = (o: { apply?: boolean; undo?: boolean; approve?: string } = {}) => runBrandBackfill(prisma, { apply: false, undo: false, ...o });
    const mine = (rows: { slug: string }[]) => rows.filter((r) => r.slug.startsWith('it-bl-')).map((r) => r.slug);
    const write = async (undo = false) => run({ apply: true, undo, approve: (await run({ undo })).code });

    it('chạy thử không ghi gì; ghi đúng món khớp; chữ chung, tên lạ và món admin đã gỡ nằm ở phần còn lại', async () => {
      const b = await brand('PINEBOO');
      await old('khop', { brand: 'Pineboo' });
      await old('chung', { brand: 'Tubu Tree' });
      await old('la', { brand: 'FUSE Lab' });
      const gone = await old('go', { brand: 'Pineboo', brandId: b.id });
      await brands().detachProducts(b.id, [gone.id], 'it-bl-admin');

      const plan = await run();
      expect(mine(plan.change)).toEqual(['it-bl-khop']);
      expect(mine(plan.left).sort()).toEqual(['it-bl-chung', 'it-bl-go', 'it-bl-la']);
      expect((await get('khop')).brandId).toBeNull();

      await write();
      expect((await get('khop')).brandId).toBe(b.id);
      expect(await prisma.product.count({ where: { slug: { in: ['it-bl-chung', 'it-bl-la', 'it-bl-go'] }, brandId: null } })).toBe(3);
      expect(mine((await run()).change)).toEqual([]);
    });

    it('chữ chung viết hoa khác vẫn là chữ chung, dù có thương hiệu trùng tên', async () => {
      if (!(await prisma.brand.findFirst({ where: { name: 'Tubu Tree' } }))) await brand('Tubu Tree');
      await old('hoa', { brand: 'TUBU TREE' });
      const plan = await run();
      expect(mine(plan.change)).toEqual([]);
      expect(plan.left.find((r) => r.slug === 'it-bl-hoa')?.reason).toContain('chữ chung');
    });

    it('danh sách đổi sau khi chủ xem bảng thì không ghi gì', async () => {
      await brand('Pineboo');
      await old('a', { brand: 'Pineboo' });
      const { code } = await run();
      await old('b', { brand: 'Pineboo' });
      await expect(run({ apply: true, approve: code })).rejects.toThrow(/đã đổi/);
      await expect(run({ apply: true })).rejects.toThrow(/đã đổi/);
      expect((await get('a')).brandId).toBeNull();
    });

    it('hoàn tác chỉ gỡ phần script đã nối: giữ món admin nối tay và món admin đã chuyển sang thương hiệu khác; nối lại được sau hoàn tác', async () => {
      const b = await brand('Pineboo');
      const other = await brand(`Khác ${randCode(6)}`);
      await old('a', { brand: 'Pineboo' });
      const moved = await old('b', { brand: 'Pineboo' });
      await old('tay', { brand: 'Pineboo', brandId: b.id });
      await write();
      await prisma.product.update({ where: { id: moved.id }, data: { brandId: other.id } });
      await write(true);
      expect((await get('a')).brandId).toBeNull();
      expect((await get('b')).brandId).toBe(other.id);
      expect((await get('tay')).brandId).toBe(b.id);
      expect(mine((await run({ undo: true })).change)).toEqual([]);
      await write();
      expect((await get('a')).brandId).toBe(b.id);
    });
  });

  it('bản tin người theo dõi: món nối bù không tính là món mới; món đồng bộ tự nối thì có', async () => {
    const b = await brand('Pineboo');
    const u = await createRealUser(prisma);
    userIds.push(u.id);
    await prisma.brandFollow.create({ data: { userId: u.id, brandId: b.id } });
    for (const k of ['a', 'b', 'c']) await old(k, { brand: 'Pineboo', daysAgo: 1 });
    await runBrandBackfill(prisma, { apply: true, undo: false, approve: (await runBrandBackfill(prisma, { apply: false, undo: false })).code });
    expect((await get('a')).brandId).toBe(b.id);

    const notify = jest.fn().mockResolvedValue(undefined);
    const digest = new BrandFollowDigestService(prisma, new SystemConfigService(prisma), { notify } as unknown as NotificationsService);
    const mineOf = () => notify.mock.calls.filter((c) => c[0] === u.id).map((c) => c[2] as Record<string, string>);
    await digest.processAll(new Date());
    expect(mineOf()).toEqual([]);

    await sync(item('moi', 'Xịt tràm Pineboo 150ml'));
    await digest.processAll(new Date());
    expect(mineOf()).toEqual([expect.objectContaining({ summary: 'Pineboo có 1 món mới', product_ids: (await get('moi')).id })]);
  });
});
