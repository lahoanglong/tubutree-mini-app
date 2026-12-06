import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SCHEDULE_CRON_OPTIONS } from '@nestjs/schedule/dist/schedule.constants';
import { FlashQuotaLineError, FlashSaleService } from './flash-sale.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { LifecycleService } from '../lifecycle/lifecycle.service';
import { vnHorizonEnd } from './flash-slots';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';
import { cardPriceEpoch } from '../catalog/card-price-signal';

jest.mock('../../common/cron-leader/run-exclusive');
beforeEach(() => (runExclusive as jest.Mock).mockImplementation(holdsLease(true)));

const config = { get: async <T>(_k: string, fb?: T): Promise<T> => fb as T } as unknown as SystemConfigService;
const notifications = { notify: jest.fn().mockResolvedValue(undefined) } as unknown as NotificationsService;
const lifecycle = { notifyWishlistPriceDrop: jest.fn().mockResolvedValue(undefined) } as unknown as LifecycleService;
const NOW = new Date('2026-07-05T10:00:00Z');
const activeItem = (over: Record<string, unknown> = {}) => ({
  id: 'fi1', variationId: 'v1', flashPrice: 80000, quota: 10, soldCount: 3,
  endAt: new Date('2026-07-05T12:00:00Z'), createdBy: 'staff1', retailPrice: 100000, salePrice: null,
  ...over,
});

describe('FlashSaleService.resolveEffective', () => {
  it('variation có flash ACTIVE còn quota → trả flashPrice + metadata', async () => {
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([activeItem()]) } as unknown as PrismaService;
    const map = await new FlashSaleService(prisma, config, notifications, lifecycle).resolveEffective(['v1'], NOW);
    expect(map.get('v1')).toMatchObject({ flashPrice: 80000, itemId: 'fi1', soldCount: 3, quota: 10, endAt: new Date('2026-07-05T12:00:00Z') });
  });

  describe('W418c: suất ngoài khung giảm hoặc không còn rẻ hơn thì giỏ tính giá thường', () => {
    const cfg = (min: number, max: number) =>
      ({ get: async <T>(k: string, fb?: T): Promise<T> => (k === 'flashsale.min_discount_pct' ? min : k === 'flashsale.max_discount_pct' ? max : fb) as T }) as unknown as SystemConfigService;
    const resolve = async (over: Record<string, unknown>, c = cfg(0.05, 0.9)) => {
      const prisma = { $queryRaw: jest.fn().mockResolvedValue([activeItem(over)]) } as unknown as PrismaService;
      return new FlashSaleService(prisma, c, notifications, lifecycle).resolveEffective(['v1'], NOW);
    };
    it('giá Giờ vàng không còn rẻ hơn giá đang bán → không vào map', async () => {
      expect((await resolve({ flashPrice: 100000 })).has('v1')).toBe(false);
      expect((await resolve({ flashPrice: 90000, salePrice: 85000 })).has('v1')).toBe(false);
    });
    it('mức giảm dưới tối thiểu hoặc quá tối đa → không vào map', async () => {
      expect((await resolve({ flashPrice: 99000 })).has('v1')).toBe(false);
      expect((await resolve({ flashPrice: 5000 })).has('v1')).toBe(false);
    });
    it('trong khung → vẫn vào map', async () => {
      expect((await resolve({ flashPrice: 80000 })).has('v1')).toBe(true);
    });
    it('suất của chính người tạo đợt (ownSale) cũng ẩn khi ngoài khung', async () => {
      const prisma = { $queryRaw: jest.fn().mockResolvedValue([activeItem({ flashPrice: 5000, createdBy: 'u1' })]), user: { findUnique: jest.fn().mockResolvedValue({ role: 'STAFF' }) } } as unknown as PrismaService;
      const map = await new FlashSaleService(prisma, cfg(0.05, 0.9), notifications, lifecycle).resolveEffective(['v1'], NOW, 'u1');
      expect(map.has('v1')).toBe(false);
    });
  });

  it('item hết quota (soldCount>=quota) → không có trong map', async () => {
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([activeItem({ soldCount: 10 })]) } as unknown as PrismaService;
    const map = await new FlashSaleService(prisma, config, notifications, lifecycle).resolveEffective(['v1'], NOW);
    expect(map.has('v1')).toBe(false);
  });

  it('variation không có item active → không có trong map', async () => {
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([]) } as unknown as PrismaService;
    const map = await new FlashSaleService(prisma, config, notifications, lifecycle).resolveEffective(['v9'], NOW);
    expect(map.has('v9')).toBe(false);
  });

  it('variationIds rỗng → map rỗng, KHÔNG query', async () => {
    const findMany = jest.fn();
    const prisma = { $queryRaw: findMany } as unknown as PrismaService;
    const map = await new FlashSaleService(prisma, config, notifications, lifecycle).resolveEffective([], NOW);
    expect(map.size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('một câu SQL JOIN chỉ lấy variation active, đợt active đang diễn ra tại now, đúng các variationId', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
    await new FlashSaleService(prisma, config, notifications, lifecycle).resolveEffective(['v1', 'v2'], NOW);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const q = queryRaw.mock.calls[0][0] as { sql: string; values: unknown[] };
    expect(q.sql).toContain('v."isActive" = true');
    expect(q.sql).toContain('s."isActive" = true AND s."startAt" <=');
    expect(q.values).toEqual(['v1', 'v2', NOW, NOW]);
  });
});

describe('FlashSaleService.resolveEffective — suất còn lại của khách (ENGAGE-4)', () => {
  const svcWith = (items: unknown[]) => {
    const queryRaw = jest.fn().mockResolvedValue(items);
    const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
    return { svc: new FlashSaleService(prisma, config, notifications, lifecycle), queryRaw };
  };

  it('có userId → allowance = min(quota − đã bán, perUserLimit − khách đã mua), lượt mua đọc cùng một câu SQL', async () => {
    const { svc, queryRaw } = svcWith([
      activeItem({ perUserLimit: 3, quota: 10, soldCount: 3, bought: 2 }),
      activeItem({ id: 'fi2', variationId: 'v2', perUserLimit: 5, quota: 4, soldCount: 2, bought: 0 }),
    ]);
    const map = await svc.resolveEffective(['v1', 'v2'], NOW, 'u1');
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const q = queryRaw.mock.calls[0][0] as { sql: string; values: unknown[] };
    expect(q.sql).toContain('flash_sale_purchases');
    expect(q.values).toContain('u1');
    expect(map.get('v1')).toMatchObject({ allowance: 1, perUserLeft: 1, quotaLeft: 7 });
    expect(map.get('v2')).toMatchObject({ allowance: 2, perUserLeft: 5, quotaLeft: 2 });
  });

  it('khách đã dùng hết suất → vẫn trả item với allowance 0 (để báo lý do), không có userId → không nối bảng lượt mua', async () => {
    const { svc } = svcWith([activeItem({ perUserLimit: 1, bought: 1 })]);
    expect((await svc.resolveEffective(['v1'], NOW, 'u1')).get('v1')).toMatchObject({ allowance: 0 });

    const anon = svcWith([activeItem({ perUserLimit: 1, bought: 0 })]);
    const map = await anon.svc.resolveEffective(['v1'], NOW);
    const q = anon.queryRaw.mock.calls[0][0] as { sql: string };
    expect(q.sql).not.toContain('flash_sale_purchases');
    expect(map.get('v1')!.allowance).toBeUndefined();
  });
});

describe('FlashSaleService.listActive', () => {
  it('trả item active còn quota kèm giá + endAt', async () => {
    const row = {
      id: 'fi1', variationId: 'v1', flashPrice: 80000, quota: 10, soldCount: 3,
      flashSale: { endAt: new Date('2026-07-05T12:00:00Z') },
      variation: { productId: 'p1', name: '500g', retailPrice: 100000, product: { slug: 'a', name: 'A', thumbnail: null } },
    };
    const groupBy = jest.fn().mockResolvedValue([{ productId: 'p1', _count: { _all: 2 } }]);
    const prisma = { flashSaleItem: { findMany: jest.fn().mockResolvedValue([row]) }, variation: { groupBy } } as unknown as PrismaService;
    const list = await new FlashSaleService(prisma, config, notifications, lifecycle).listActive(NOW);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ itemId: 'fi1', flashPrice: 80000, retailPrice: 100000, productSlug: 'a', variationName: '500g' });
    // Đếm phân loại bằng MỘT câu theo đúng id sản phẩm của dải, không dùng _count lồng (quét cả bảng phân loại).
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(groupBy).toHaveBeenCalledWith({ by: ['productId'], where: { productId: { in: ['p1'] }, isActive: true }, _count: { _all: true } });
  });

  it('chỉ đếm phân loại cho món trả ra: limit cắt trước khi đếm, món trùng sản phẩm gộp một id, đợt rỗng không gọi DB đếm', async () => {
    const mk = (id: string, productId: string) => ({
      id, variationId: `v-${id}`, flashPrice: 80000, quota: 10, soldCount: 0,
      flashSale: { endAt: new Date('2026-07-05T12:00:00Z') },
      variation: { productId, name: id, retailPrice: 100000, product: { slug: id, name: id, thumbnail: null } },
    });
    const groupBy = jest.fn().mockResolvedValue([{ productId: 'p1', _count: { _all: 3 } }, { productId: 'p2', _count: { _all: 1 } }]);
    const findMany = jest.fn().mockResolvedValue([mk('a', 'p1'), mk('b', 'p1'), mk('c', 'p2'), mk('d', 'p3')]);
    const svc = new FlashSaleService({ flashSaleItem: { findMany }, variation: { groupBy } } as unknown as PrismaService, config, notifications, lifecycle);
    const list = await svc.listActive(NOW, 3);
    expect(list.map((i) => [i.itemId, i.variationName])).toEqual([['a', 'a'], ['b', 'b'], ['c', null]]);
    expect((groupBy.mock.calls[0][0] as { where: { productId: { in: string[] } } }).where.productId.in).toEqual(['p1', 'p2']);

    const none = jest.fn();
    const empty = new FlashSaleService({ flashSaleItem: { findMany: jest.fn().mockResolvedValue([]) }, variation: { groupBy: none } } as unknown as PrismaService, config, notifications, lifecycle);
    expect(await empty.listActive(NOW)).toEqual([]);
    expect(none).not.toHaveBeenCalled();
  });

  it('sản phẩm một phân loại: không ghi tên phân loại', async () => {
    const row = {
      id: 'fi1', variationId: 'v1', flashPrice: 80000, quota: 10, soldCount: 3,
      flashSale: { endAt: new Date('2026-07-05T12:00:00Z') },
      variation: { productId: 'p1', name: 'Mặc định', retailPrice: 100000, product: { slug: 'a', name: 'A', thumbnail: null } },
    };
    const prisma = { flashSaleItem: { findMany: jest.fn().mockResolvedValue([row]) }, variation: { groupBy: jest.fn().mockResolvedValue([{ productId: 'p1', _count: { _all: 1 } }]) } } as unknown as PrismaService;
    const list = await new FlashSaleService(prisma, config, notifications, lifecycle).listActive(NOW);
    expect(list[0]!.variationName).toBeNull();
  });

  it('kèm serverNow (giờ máy chủ lúc tính danh sách) để app bù lệch đồng hồ điện thoại khi đếm ngược', async () => {
    const row = {
      id: 'fi1', variationId: 'v1', flashPrice: 80000, quota: 10, soldCount: 3,
      flashSale: { endAt: new Date('2026-07-05T12:00:00Z') },
      variation: { retailPrice: 100000, product: { slug: 'a', name: 'A', thumbnail: null } },
    };
    const prisma = { flashSaleItem: { findMany: jest.fn().mockResolvedValue([row]) }, variation: { groupBy: jest.fn().mockResolvedValue([]) } } as unknown as PrismaService;
    const list = await new FlashSaleService(prisma, config, notifications, lifecycle).listActive(NOW);
    expect(list[0]!.serverNow).toBe(NOW.toISOString());
  });

  it('sắp theo thứ tự cố định (giá Giờ vàng, phân loại, id) để sản phẩm nhiều suất không đổi thứ tự theo DB', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { flashSaleItem: { findMany } } as unknown as PrismaService;
    await new FlashSaleService(prisma, config, notifications, lifecycle).listActive(NOW);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: [{ sortOrder: 'asc' }, { flashPrice: 'asc' }, { variationId: 'asc' }, { id: 'asc' }] }));
  });

  it('where CHỈ lấy hàng còn bán (biến thể và sản phẩm đang bán, sản phẩm đã duyệt)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { flashSaleItem: { findMany } } as unknown as PrismaService;
    await new FlashSaleService(prisma, config, notifications, lifecycle).listActive(NOW);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ variation: { isActive: true, product: { isActive: true, approvalStatus: 'APPROVED' }, stock: { gt: 0 } } }) }),
    );
  });
});

describe('FlashSaleService.notifyWishlistOfStartedSales — suất bị ẩn không được báo giá (W418c)', () => {
  it('suất giảm quá khung không vào tin "giá giảm", suất hợp lệ của cùng sản phẩm thắng', async () => {
    const mk = (id: string, flashPrice: number) => ({
      id, flashPrice, quota: 5, soldCount: 0, variation: { retailPrice: 100_000, salePrice: null, product: { id: 'p1', name: 'Nước giặt' } },
    });
    const sale = { id: 's1', items: [mk('deep', 5_000), mk('ok', 80_000)] };
    const prisma = { flashSale: { findMany: jest.fn().mockResolvedValue([sale]) } } as unknown as PrismaService;
    const drop = jest.fn().mockResolvedValue(undefined);
    const svc = new FlashSaleService(prisma, config, notifications, { notifyWishlistPriceDrop: drop } as unknown as LifecycleService);
    await svc.notifyWishlistOfStartedSales(NOW);
    expect(drop).toHaveBeenCalledTimes(1);
    expect(drop.mock.calls[0]).toEqual(['p1', 'Nước giặt', { oldPrice: 100_000, newPrice: 80_000 }]);
  });
  it('mọi suất của sản phẩm đều bị ẩn → không báo', async () => {
    const sale = { id: 's1', items: [{ id: 'deep', flashPrice: 5_000, quota: 5, soldCount: 0, variation: { retailPrice: 100_000, salePrice: null, product: { id: 'p1', name: 'X' } } }] };
    const prisma = { flashSale: { findMany: jest.fn().mockResolvedValue([sale]) } } as unknown as PrismaService;
    const drop = jest.fn();
    await new FlashSaleService(prisma, config, notifications, { notifyWishlistPriceDrop: drop } as unknown as LifecycleService).notifyWishlistOfStartedSales(NOW);
    expect(drop).not.toHaveBeenCalled();
  });
});

describe('FlashSaleService.notifyHiddenFlashItems (W418c)', () => {
  const item = (id: string, flashPrice: number, retail = 100_000, sale: number | null = null) => ({
    id, flashPrice, quota: 5, soldCount: 0, variation: { retailPrice: retail, salePrice: sale, product: { name: `SP ${id}` } }, flashSale: { title: 'Giờ vàng 12h' },
  });
  const cfg = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'flashsale.min_discount_pct' ? 0.05 : fb) as T } as unknown as SystemConfigService;
  const setup = (items: unknown[]) => {
    const notify = jest.fn().mockResolvedValue(undefined);
    const findMany = jest.fn().mockResolvedValue(items);
    const prisma = { flashSaleItem: { findMany }, user: { findMany: jest.fn().mockResolvedValue([{ id: 'ad1' }, { id: 'ad2' }]) } } as unknown as PrismaService;
    return { svc: new FlashSaleService(prisma, cfg, { notify } as unknown as NotificationsService, lifecycle), notify, findMany };
  };

  it('chỉ đọc suất của đợt đang bật chưa kết thúc', async () => {
    const { svc, findMany } = setup([]);
    await svc.notifyHiddenFlashItems(NOW);
    const where = findMany.mock.calls[0]![0].where;
    expect(where.flashSale).toMatchObject({ isActive: true });
    expect(where.flashSale.endAt.gt).toEqual(NOW);
  });
  it('mỗi suất bị ẩn báo từng admin một lần kèm khoá chống trùng theo suất; suất hợp lệ thì không báo', async () => {
    const { svc, notify } = setup([item('ok', 80_000), item('deep', 5_000), item('same', 100_000)]);
    await svc.notifyHiddenFlashItems(NOW);
    const calls = notify.mock.calls.filter((c) => c[1] === 'OPS_HEALTH_ALERT');
    expect(calls).toHaveLength(4);
    expect(calls.map((c) => c[3].dedupeKey).sort()).toEqual(['flash-hidden:deep', 'flash-hidden:deep', 'flash-hidden:same', 'flash-hidden:same']);
    expect(calls[0]![2].summary).toContain('Giờ vàng 12h');
  });
  it('hơn 20 suất bị ẩn: các suất sau vẫn được gửi (suất đã báo chỉ bị bỏ qua ở bước chống trùng, không chiếm chỗ)', async () => {
    const many = Array.from({ length: 25 }, (_, i) => item(`i${String(i).padStart(2, '0')}`, 5_000));
    const { svc, notify } = setup(many);
    await svc.notifyHiddenFlashItems(NOW);
    const keys = new Set(notify.mock.calls.filter((c) => c[1] === 'OPS_HEALTH_ALERT').map((c) => c[3].dedupeKey));
    expect(keys.size).toBe(25);
  });
  it('suất đã hết số lượng không báo; phân loại đã tắt bị loại ngay trong truy vấn', async () => {
    const sold = { ...item('sold', 5_000), soldCount: 5, quota: 5 };
    const { svc, notify, findMany } = setup([sold, item('live', 5_000)]);
    await svc.notifyHiddenFlashItems(NOW);
    expect([...new Set(notify.mock.calls.map((c) => c[3]?.dedupeKey))]).toEqual(['flash-hidden:live']);
    expect(findMany.mock.calls[0]![0].where.variation).toEqual({ isActive: true });
  });
  it('lỗi gửi cho một suất không chặn suất sau', async () => {
    const { svc, notify } = setup([item('a', 5_000), item('b', 5_000)]);
    notify.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.notifyHiddenFlashItems(NOW)).resolves.toBeUndefined();
    expect(notify.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});

describe('FlashSaleService.listActive / listUpcoming — giá flash không còn thấp hơn giá đang bán (BUYERMINI-12)', () => {
  const row = (id: string, flashPrice: number, retailPrice: number, salePrice: number | null) => ({
    id, variationId: `v-${id}`, flashPrice, quota: 10, soldCount: 0,
    flashSale: { endAt: new Date('2026-07-05T12:00:00Z'), startAt: new Date('2026-07-05T14:00:00Z') },
    variation: { retailPrice, salePrice, product: { slug: id, name: id, thumbnail: null } },
    reminders: [],
  });

  it('listActive bỏ món có flashPrice ≥ giá đang bán (salePrice ?? retailPrice), trả kèm salePrice', async () => {
    const prisma = {
      flashSaleItem: {
        findMany: jest.fn().mockResolvedValue([row('ok', 80000, 100000, null), row('raised', 85000, 79000, null), row('sale', 80000, 100000, 75000), row('saleOk', 70000, 100000, 75000)]),
      },
      variation: { groupBy: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const list = await new FlashSaleService(prisma, config, notifications, lifecycle).listActive(NOW);
    expect(list.map((i) => i.itemId)).toEqual(['ok', 'saleOk']);
    expect(list[1]).toMatchObject({ flashPrice: 70000, retailPrice: 100000, salePrice: 75000 });
  });

  it('listUpcoming cũng bỏ món đó', async () => {
    const prisma = {
      flashSaleItem: { findMany: jest.fn().mockResolvedValue([row('ok', 80000, 100000, null), row('raised', 85000, 79000, null)]) },
    } as unknown as PrismaService;
    const list = await new FlashSaleService(prisma, config, notifications, lifecycle).listUpcoming('u1', NOW);
    expect(list.map((i) => i.itemId)).toEqual(['ok']);
  });

  describe('W418b: ẩn suất có mức giảm ngoài khung cấu hình theo giá đang bán hiện tại', () => {
    const cfg = (min: number, max: number) =>
      ({ get: async <T>(k: string, fb?: T): Promise<T> => (k === 'flashsale.min_discount_pct' ? min : k === 'flashsale.max_discount_pct' ? max : fb) as T }) as unknown as SystemConfigService;
    const rows = () => [row('ok', 80000, 100000, null), row('tooSmall', 99000, 100000, null), row('tooDeep', 5000, 100000, null)];

    it('listActive bỏ suất giảm dưới mức tối thiểu và quá mức tối đa', async () => {
      const prisma = { flashSaleItem: { findMany: jest.fn().mockResolvedValue(rows()) }, variation: { groupBy: jest.fn().mockResolvedValue([]) } } as unknown as PrismaService;
      const list = await new FlashSaleService(prisma, cfg(0.05, 0.9), notifications, lifecycle).listActive(NOW);
      expect(list.map((i) => i.itemId)).toEqual(['ok']);
    });
    it('listUpcoming bỏ cùng các suất đó', async () => {
      const prisma = { flashSaleItem: { findMany: jest.fn().mockResolvedValue(rows()) } } as unknown as PrismaService;
      const list = await new FlashSaleService(prisma, cfg(0.05, 0.9), notifications, lifecycle).listUpcoming('u1', NOW);
      expect(list.map((i) => i.itemId)).toEqual(['ok']);
    });
    it('getSale/listSales trả customerHiddenReason cho từng suất để admin biết suất nào khách chưa thấy', async () => {
      const mk = (id: string, flashPrice: number, retail: number) => ({ id, variationId: `v-${id}`, flashPrice, quota: 5, soldCount: 0, perUserLimit: 1, sortOrder: 0, variation: { retailPrice: retail, salePrice: null } });
      const sale = { id: 's1', title: 'x', items: [mk('ok', 80000, 100000), mk('same', 100000, 100000), mk('small', 99000, 100000)] };
      const prisma = { flashSale: { findUnique: jest.fn().mockResolvedValue(sale), findMany: jest.fn().mockResolvedValue([sale]) } } as unknown as PrismaService;
      const svc = new FlashSaleService(prisma, cfg(0.05, 0.9), notifications, lifecycle);
      const got = await svc.getSale('s1');
      expect(got.items.map((i) => i.customerHiddenReason)).toEqual([null, 'Giá Giờ vàng không còn rẻ hơn giá đang bán.', 'Mức giảm so với giá đang bán nằm ngoài khung đã cấu hình.']);
      expect(got.items[0]).not.toHaveProperty('variation');
      const all = await svc.listSales();
      expect(all[0]!.items.map((i) => i.customerHiddenReason)).toEqual(got.items.map((i) => i.customerHiddenReason));
    });
    it('hasHiddenReason: hàm công khai trả lý do cho admin', async () => {
      const svc = new FlashSaleService({} as unknown as PrismaService, cfg(0.05, 0.9), notifications, lifecycle);
      const bounds = await svc.discountBounds();
      expect(bounds).toEqual({ minPct: 0.05, maxPct: 0.9 });
    });
  });
});

describe('FlashSaleService.resolveEffective — người mua chưa xác thực (tubu-w6-01 P1-b)', () => {
  it('tài khoản guest_ vẫn được giá Giờ vàng (không còn đọc cờ đặt hàng không đăng nhập hay đọc người mua)', async () => {
    const queryRaw = jest.fn().mockResolvedValue([activeItem({ perUserLimit: 2, bought: 0 })]);
    const findUnique = jest.fn();
    const get = jest.fn(async <T>(_k: string, fb?: T) => (_k === 'web.guest_checkout_enabled' ? (true as T) : (fb as T)));
    const svc = new FlashSaleService({ $queryRaw: queryRaw, user: { findUnique } } as unknown as PrismaService, { get } as unknown as SystemConfigService, notifications, lifecycle);
    const map = await svc.resolveEffective(['v1'], NOW, 'guest-u1');
    expect(map.get('v1')).toMatchObject({ flashPrice: 80000, allowance: 2 });
    expect(get.mock.calls.map((c) => c[0] as string).filter((k) => !k.startsWith('flashsale.'))).toEqual([]);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('có khoá phụ → số đã mua là số lớn nhất giữa tài khoản và các khoá (khoá IP trừ phần trần nới thêm), cùng một câu SQL', async () => {
    const queryRaw = jest.fn().mockResolvedValue([activeItem({ perUserLimit: 3, bought: 2 })]);
    const svc = new FlashSaleService({ $queryRaw: queryRaw } as unknown as PrismaService, config, notifications, lifecycle);
    const map = await svc.resolveEffective(['v1'], NOW, 'guest-u1', ['fsk:i:h', 'fsk:p:abc']);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const q = queryRaw.mock.calls[0][0] as { sql: string; values: unknown[] };
    expect(q.sql).toContain('GREATEST(');
    expect(q.sql).toContain('MAX(CASE WHEN k."userId" LIKE');
    expect(q.sql).toContain('* i."perUserLimit"');
    expect(q.values).toEqual(expect.arrayContaining(['fsk:i:h', 'fsk:p:abc', 'guest-u1', 'fsk:i:%', 2]));
    expect(map.get('v1')).toMatchObject({ allowance: 1, perUserLeft: 1 });
  });

  it('khoá SĐT mới (fsk:h:) và khoá cũ (fsk:p:) của cùng một số được CỘNG (lượt mua trước và sau khi đổi sang HMAC), khoá IP vẫn lấy lớn nhất', async () => {
    const queryRaw = jest.fn().mockResolvedValue([activeItem({ perUserLimit: 3, bought: 2 })]);
    const svc = new FlashSaleService({ $queryRaw: queryRaw } as unknown as PrismaService, config, notifications, lifecycle);
    await svc.resolveEffective(['v1'], NOW, 'guest-u1', ['fsk:h:new', 'fsk:i:h', 'fsk:p:old']);
    const q = queryRaw.mock.calls[0][0] as { sql: string; values: unknown[] };
    expect(q.sql).toContain('SUM(CASE WHEN k."userId" NOT LIKE');
    expect(q.values).toEqual(expect.arrayContaining(['fsk:h:new', 'fsk:i:h', 'fsk:p:old']));
  });

  it('không có khoá phụ → câu SQL không đọc bảng theo khoá', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    await new FlashSaleService({ $queryRaw: queryRaw } as unknown as PrismaService, config, notifications, lifecycle).resolveEffective(['v1'], NOW, 'u1');
    expect((queryRaw.mock.calls[0][0] as { sql: string }).sql).not.toContain('flash_sale_purchases k');
  });
});

describe('FlashSaleService.consumeQuotas — khoá phụ SĐT/IP (tubu-w6-01 P1-b)', () => {
  const now = new Date('2026-07-05T10:00:00Z');
  /** Tx giả: suất fi1 (đã bán 0, quota 10, giới hạn `limit`), dòng tài khoản có sẵn, bảng khoá phụ `keys`. */
  function mkTx(limit: number, keys: Record<string, number>, accountBought = 0) {
    const log: string[] = [];
    const purchases: Record<string, number> = { u1: accountBought, ...keys };
    const item = { sold: 0, quota: 10 };
    const tx = {
      $executeRaw: jest.fn(async (sql: TemplateStringsArray, ...v: unknown[]) => {
        const text = sql.join('?');
        if (text.includes('UPDATE flash_sale_items')) {
          const qty = v[0] as number;
          log.push('sold');
          if (item.sold + qty > item.quota) return 0;
          item.sold += qty;
          return 1;
        }
        // INSERT ... ON CONFLICT: (id, itemId, key, qty, limit)
        const [, , key, qty, cap] = v as [string, string, string, number, number];
        log.push(`key:${key}`);
        const cur = purchases[key];
        if (cur === undefined) {
          purchases[key] = qty;
          return 1;
        }
        if (cur + qty > cap) return 0;
        purchases[key] = cur + qty;
        return 1;
      }),
      $queryRaw: jest.fn(async (sql: TemplateStringsArray) => {
        // Lượt đã mua theo khoá SĐT cũ (sha256 trần, trước tubu-w11-01): chỉ đọc.
        if (sql.join('?').includes('AS "legacy"')) {
          log.push('legacy');
          return [{ legacy: Object.entries(purchases).reduce((n, [k, q]) => (k.startsWith('fsk:p:') ? n + q : n), 0) }];
        }
        return [{ flashSaleItemId: 'fi1' }];
      }),
      flashSaleItem: {
        findMany: jest.fn(async () => [{ id: 'fi1', perUserLimit: limit }]),
        updateMany: jest.fn(async ({ data }: { data: { soldCount: { decrement: number } } }) => {
          log.push('undo-sold');
          item.sold -= data.soldCount.decrement;
          return { count: 1 };
        }),
      },
      flashSalePurchase: {
        updateMany: jest.fn(async ({ where, data }: { where: { userId: string; quantity: { lte?: number; gte?: number } }; data: { quantity: { increment?: number; decrement?: number } } }) => {
          const cur = purchases[where.userId] ?? 0;
          if (data.quantity.increment !== undefined) {
            if (cur > where.quantity.lte!) return { count: 0 };
            purchases[where.userId] = cur + data.quantity.increment;
            log.push(`bump:${where.userId}`);
          } else {
            if (cur < where.quantity.gte!) return { count: 0 };
            purchases[where.userId] = cur - data.quantity.decrement!;
            log.push(`undo:${where.userId}`);
          }
          return { count: 1 };
        }),
        create: jest.fn(),
      },
    };
    return { tx, log, purchases, item };
  }
  const svc = () => new FlashSaleService({} as any, config, notifications, lifecycle);

  it('trong trần ở mọi khoá → OK, cộng tài khoản rồi từng khoá theo thứ tự', async () => {
    const { tx, log, purchases } = mkTx(2, {});
    expect(await svc().consumeQuotas(tx as any, 'u1', [{ flashSaleItemId: 'fi1', quantity: 1 }], now, ['fsk:i:h', 'fsk:h:x'])).toEqual(['OK']);
    expect(log).toEqual(['sold', 'bump:u1', 'key:fsk:i:h', 'key:fsk:h:x']);
    expect(purchases).toMatchObject({ u1: 1, 'fsk:i:h': 1, 'fsk:h:x': 1 });
  });

  it('SĐT đã mua hết suất trên thiết bị khác → OVER_LIMIT, trả lại suất, dòng tài khoản và khoá đã cộng trước đó', async () => {
    const { tx, log, purchases, item } = mkTx(2, { 'fsk:h:x': 2 });
    expect(await svc().consumeQuotas(tx as any, 'u1', [{ flashSaleItemId: 'fi1', quantity: 1 }], now, ['fsk:i:h', 'fsk:h:x'])).toEqual(['OVER_LIMIT']);
    expect(log).toEqual(['sold', 'bump:u1', 'key:fsk:i:h', 'key:fsk:h:x', 'undo:u1', 'undo:fsk:i:h', 'undo-sold']);
    expect(purchases).toMatchObject({ u1: 0, 'fsk:i:h': 0, 'fsk:h:x': 2 });
    expect(item.sold).toBe(0);
  });

  it('khoá IP trần gấp 3 lần (IP dùng chung): IP đã có 5/6 vẫn mua được 1; SĐT trần đúng perUserLimit', async () => {
    const ok = mkTx(2, { 'fsk:i:h': 5 });
    expect(await svc().consumeQuotas(ok.tx as any, 'u1', [{ flashSaleItemId: 'fi1', quantity: 1 }], now, ['fsk:i:h', 'fsk:h:x'])).toEqual(['OK']);
    expect(ok.purchases).toMatchObject({ 'fsk:i:h': 6, 'fsk:h:x': 1 });
    const full = mkTx(2, { 'fsk:i:h': 6 });
    expect(await svc().consumeQuotas(full.tx as any, 'u1', [{ flashSaleItemId: 'fi1', quantity: 1 }], now, ['fsk:i:h', 'fsk:h:x'])).toEqual(['OVER_LIMIT']);
    expect(full.purchases).toMatchObject({ u1: 0, 'fsk:i:h': 6 });
    expect(full.purchases['fsk:h:x']).toBeUndefined();
  });

  it('khoá SĐT cũ (fsk:p:, trước HMAC) chỉ để đọc: lượt đã mua dưới nó trừ vào trần của khoá SĐT mới, không bao giờ được ghi', async () => {
    const keys = ['fsk:h:x', 'fsk:i:h', 'fsk:p:old'];
    const half = mkTx(2, { 'fsk:p:old': 1 });
    expect(await svc().consumeQuotas(half.tx as any, 'u1', [{ flashSaleItemId: 'fi1', quantity: 1 }], now, keys)).toEqual(['OK']);
    expect(half.log).toEqual(['sold', 'bump:u1', 'legacy', 'key:fsk:h:x', 'key:fsk:i:h']);
    expect(half.purchases).toMatchObject({ u1: 1, 'fsk:h:x': 1, 'fsk:i:h': 1, 'fsk:p:old': 1 });

    const again = mkTx(2, { 'fsk:p:old': 1, 'fsk:h:x': 1 });
    expect(await svc().consumeQuotas(again.tx as any, 'u1', [{ flashSaleItemId: 'fi1', quantity: 1 }], now, keys)).toEqual(['OVER_LIMIT']);
    expect(again.purchases).toMatchObject({ u1: 0, 'fsk:h:x': 1, 'fsk:p:old': 1 });
    expect(again.item.sold).toBe(0);

    const full = mkTx(2, { 'fsk:p:old': 2 });
    expect(await svc().consumeQuotas(full.tx as any, 'u1', [{ flashSaleItemId: 'fi1', quantity: 1 }], now, keys)).toEqual(['OVER_LIMIT']);
    expect(full.purchases['fsk:h:x']).toBeUndefined();
    expect(full.log.some((l) => l === 'key:fsk:p:old')).toBe(false);
    expect(full.item.sold).toBe(0);
  });

  it('không có khoá cũ trong danh sách → không đọc thêm câu nào', async () => {
    const { tx, log } = mkTx(2, {});
    expect(await svc().consumeQuotas(tx as any, 'u1', [{ flashSaleItemId: 'fi1', quantity: 1 }], now, ['fsk:h:x'])).toEqual(['OK']);
    expect(log).not.toContain('legacy');
  });

  it('không có khoá phụ → không ghi gì thêm (khách thật như cũ)', async () => {
    const { tx, log } = mkTx(2, {});
    expect(await svc().consumeQuotas(tx as any, 'u1', [{ flashSaleItemId: 'fi1', quantity: 1 }], now)).toEqual(['OK']);
    expect(log).toEqual(['sold', 'bump:u1']);
  });
});

describe('FlashSaleService.consumeQuotas', () => {
  const now = new Date('2026-07-05T10:00:00Z');
  type Item = { sold: number; quota: number; active?: boolean; limit: number };

  /**
   * Tx giả giữ trạng thái suất và ghi lại thứ tự khoá: `sold:<id>` (UPDATE flash_sale_items), `own:<ids>` (khoá dòng suất của
   * khách), `users` (KEY SHARE), `bump:<id>`, `create:<id>`, `undo:<id>` (hoàn soldCount khi vượt giới hạn).
   */
  function mkTx(items: Record<string, Item>, own: Record<string, number>, opts: { appearOnUsersLock?: Record<string, number> } = {}) {
    const log: string[] = [];
    const tx = {
      $executeRaw: jest.fn(async (_sql: TemplateStringsArray, qty: number, id: string) => {
        log.push(`sold:${id}`);
        const it = items[id]!;
        if (it.active === false || it.sold + qty > it.quota) return 0;
        it.sold += qty;
        return 1;
      }),
      $queryRaw: jest.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
        const text = sql.join('?');
        if (text.includes('FROM "users"')) {
          log.push('users');
          Object.assign(own, opts.appearOnUsersLock ?? {});
          return [];
        }
        const ids = (values[1] as { values: string[] }).values;
        log.push(`own:${ids.join(',')}`);
        return ids.filter((id) => id in own).sort().map((flashSaleItemId) => ({ flashSaleItemId }));
      }),
      flashSaleItem: {
        findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in.map((id) => ({ id, perUserLimit: items[id]!.limit })),
        ),
        updateMany: jest.fn(async ({ where, data }: { where: { id: string }; data: { soldCount: { decrement: number } } }) => {
          log.push(`undo:${where.id}`);
          items[where.id]!.sold -= data.soldCount.decrement;
          return { count: 1 };
        }),
      },
      flashSalePurchase: {
        updateMany: jest.fn(
          async ({ where, data }: { where: { flashSaleItemId: string; quantity: { lte: number } }; data: { quantity: { increment: number } } }) => {
            log.push(`bump:${where.flashSaleItemId}`);
            const q = own[where.flashSaleItemId];
            if (q === undefined || q > where.quantity.lte) return { count: 0 };
            own[where.flashSaleItemId] = q + data.quantity.increment;
            return { count: 1 };
          },
        ),
        create: jest.fn(async ({ data }: { data: { flashSaleItemId: string; quantity: number } }) => {
          log.push(`create:${data.flashSaleItemId}`);
          own[data.flashSaleItemId] = data.quantity;
          return {};
        }),
      },
    };
    return { tx, log };
  }
  const svc = () => new FlashSaleService({} as any, config, notifications, lifecycle);
  const run = (tx: unknown, lines: { flashSaleItemId: string; quantity: number }[]) => svc().consumeQuotas(tx as any, 'u1', lines, now);

  it('đã có dòng suất, trong giới hạn → trừ soldCount + cộng dòng suất, KHÔNG khoá users', async () => {
    const items = { fi1: { sold: 1, quota: 10, limit: 5 } };
    const own = { fi1: 1 };
    const { tx, log } = mkTx(items, own);
    expect(await run(tx, [{ flashSaleItemId: 'fi1', quantity: 2 }])).toEqual(['OK']);
    expect(log).toEqual(['sold:fi1', 'own:fi1', 'bump:fi1']);
    expect(items.fi1.sold).toBe(3);
    expect(own.fi1).toBe(3);
  });

  it('chưa có dòng suất → khoá dòng suất, KEY SHARE users, ĐỌC LẠI rồi mới chèn', async () => {
    const own: Record<string, number> = {};
    const { tx, log } = mkTx({ fi1: { sold: 0, quota: 10, limit: 5 } }, own);
    expect(await run(tx, [{ flashSaleItemId: 'fi1', quantity: 2 }])).toEqual(['OK']);
    expect(log).toEqual(['sold:fi1', 'own:fi1', 'users', 'own:fi1', 'create:fi1']);
    const [sql, ...values] = tx.$queryRaw.mock.calls.find(([q]) => q.join('?').includes('"users"'))!;
    expect(sql.join('?')).toMatch(/FROM "users" WHERE "id" = \? FOR KEY SHARE/);
    expect(values).toEqual(['u1']);
    expect(own).toEqual({ fi1: 2 });
  });

  it('chưa có dòng suất nhưng đọc lại sau khoá users thấy dòng (gộp vừa chuyển sang) → cộng dồn, không chèn', async () => {
    const own: Record<string, number> = {};
    const { tx, log } = mkTx({ fi1: { sold: 1, quota: 10, limit: 5 } }, own, { appearOnUsersLock: { fi1: 1 } });
    expect(await run(tx, [{ flashSaleItemId: 'fi1', quantity: 2 }])).toEqual(['OK']);
    expect(log).toEqual(['sold:fi1', 'own:fi1', 'users', 'own:fi1', 'bump:fi1']);
    expect(own).toEqual({ fi1: 3 });
  });

  it('nhiều dòng [mới, đã có, mới] → mọi soldCount theo id, mọi dòng suất theo id, rồi MỘT lần khoá users, rồi chèn', async () => {
    const items = { fi1: { sold: 1, quota: 10, limit: 5 }, fi2: { sold: 0, quota: 10, limit: 5 }, fi3: { sold: 0, quota: 10, limit: 5 } };
    const own: Record<string, number> = { fi1: 1 };
    const { tx, log } = mkTx(items, own);
    const lines = [
      { flashSaleItemId: 'fi3', quantity: 1 },
      { flashSaleItemId: 'fi1', quantity: 1 },
      { flashSaleItemId: 'fi2', quantity: 2 },
    ];
    expect(await run(tx, lines)).toEqual(['OK', 'OK', 'OK']);
    expect(log).toEqual(['sold:fi1', 'sold:fi2', 'sold:fi3', 'own:fi1,fi2,fi3', 'bump:fi1', 'users', 'own:fi2,fi3', 'create:fi2', 'create:fi3']);
    expect(own).toEqual({ fi1: 2, fi2: 2, fi3: 1 });
    expect([items.fi1.sold, items.fi2.sold, items.fi3.sold]).toEqual([2, 2, 1]);
  });

  it('mọi dòng đã có dòng suất → KHÔNG khoá users', async () => {
    const own = { fi1: 1, fi2: 1 };
    const { tx, log } = mkTx({ fi1: { sold: 1, quota: 10, limit: 5 }, fi2: { sold: 1, quota: 10, limit: 5 } }, own);
    expect(await run(tx, [{ flashSaleItemId: 'fi2', quantity: 1 }, { flashSaleItemId: 'fi1', quantity: 1 }])).toEqual(['OK', 'OK']);
    expect(log).not.toContain('users');
  });

  it('hai dòng cùng suất chưa có dòng → dòng đầu chèn, dòng sau cộng dồn', async () => {
    const own: Record<string, number> = {};
    const { tx, log } = mkTx({ fi1: { sold: 0, quota: 10, limit: 5 } }, own);
    expect(await run(tx, [{ flashSaleItemId: 'fi1', quantity: 1 }, { flashSaleItemId: 'fi1', quantity: 2 }])).toEqual(['OK', 'OK']);
    expect(log.filter((e) => e.startsWith('create') || e.startsWith('bump'))).toEqual(['create:fi1', 'bump:fi1']);
    expect(own).toEqual({ fi1: 3 });
  });

  it('hết quota / flash hết giờ (rows=0) → SOLD_OUT, không đụng dòng suất', async () => {
    const { tx, log } = mkTx({ fi1: { sold: 9, quota: 10, limit: 5 } }, {});
    expect(await run(tx, [{ flashSaleItemId: 'fi1', quantity: 2 }])).toEqual(['SOLD_OUT']);
    expect(log).toEqual(['sold:fi1']);
    const { tx: tx2 } = mkTx({ fi1: { sold: 0, quota: 10, active: false, limit: 5 } }, {});
    expect(await run(tx2, [{ flashSaleItemId: 'fi1', quantity: 2 }])).toEqual(['SOLD_OUT']);
  });

  it('vượt perUserLimit (đã có dòng suất) → OVER_LIMIT + hoàn soldCount vừa trừ', async () => {
    const items = { fi1: { sold: 4, quota: 10, limit: 5 } };
    const { tx, log } = mkTx(items, { fi1: 4 });
    expect(await run(tx, [{ flashSaleItemId: 'fi1', quantity: 2 }])).toEqual(['OVER_LIMIT']);
    expect(log).toEqual(['sold:fi1', 'own:fi1', 'bump:fi1', 'undo:fi1']);
    expect(items.fi1.sold).toBe(4);
  });

  it('vượt perUserLimit (chưa có dòng suất, qty>limit) → OVER_LIMIT + hoàn soldCount, không chèn', async () => {
    const items = { fi1: { sold: 0, quota: 10, limit: 1 } };
    const { tx, log } = mkTx(items, {});
    expect(await run(tx, [{ flashSaleItemId: 'fi1', quantity: 2 }])).toEqual(['OVER_LIMIT']);
    expect(log).toEqual(['sold:fi1', 'own:fi1', 'users', 'own:fi1', 'undo:fi1']);
    expect(items.fi1.sold).toBe(0);
  });

  it('kết quả theo đúng thứ tự dòng truyền vào (caller báo lỗi của dòng hỏng đầu tiên)', async () => {
    const { tx } = mkTx({ fi1: { sold: 0, quota: 10, limit: 1 }, fi2: { sold: 10, quota: 10, limit: 5 } }, {});
    expect(await run(tx, [{ flashSaleItemId: 'fi2', quantity: 1 }, { flashSaleItemId: 'fi1', quantity: 2 }])).toEqual(['SOLD_OUT', 'OVER_LIMIT']);
  });

  it('lỗi hạ tầng → FlashQuotaLineError giữ lỗi gốc và vị trí dòng đang xử lý', async () => {
    const { tx } = mkTx({ fi1: { sold: 0, quota: 10, limit: 5 }, fi2: { sold: 0, quota: 10, limit: 5 } }, { fi2: 1 });
    const boom = new Error('Raw query failed. Code: `40P01`. Message: `ERROR: deadlock detected`');
    tx.flashSalePurchase.updateMany.mockRejectedValueOnce(boom);
    const err = await run(tx, [{ flashSaleItemId: 'fi1', quantity: 1 }, { flashSaleItemId: 'fi2', quantity: 1 }]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FlashQuotaLineError);
    expect((err as FlashQuotaLineError).lineIndex).toBe(1);
    expect((err as FlashQuotaLineError).original).toBe(boom);
  });
});

describe('FlashSaleService.restore', () => {
  it('hoàn soldCount + purchase.quantity (guard gte), khoá dòng suất trước', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      flashSaleItem: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      flashSalePurchase: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    await new FlashSaleService({} as any, config, notifications, lifecycle).restore(tx as any, 'fi1', 'u1', 2);
    expect((tx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?')).toContain('FOR NO KEY UPDATE');
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.flashSaleItem.updateMany.mock.invocationCallOrder[0]!);
    expect(tx.flashSaleItem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { soldCount: { decrement: 2 } } }),
    );
    expect(tx.flashSalePurchase.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { quantity: { decrement: 2 } } }),
    );
  });

  it('khoá phụ của đơn (SĐT, IP) được hoàn cùng số, sau dòng tài khoản', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      flashSaleItem: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      flashSalePurchase: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    await new FlashSaleService({} as any, config, notifications, lifecycle).restore(tx as any, 'fi1', 'u1', 2, ['fsk:i:h', 'fsk:p:x']);
    expect(tx.flashSalePurchase.updateMany.mock.calls.map(([a]) => a.where.userId)).toEqual(['u1', 'fsk:i:h', 'fsk:p:x']);
    for (const [a] of tx.flashSalePurchase.updateMany.mock.calls) expect(a).toMatchObject({ where: { quantity: { gte: 2 } }, data: { quantity: { decrement: 2 } } });
  });
});

describe('FlashSaleService.createSale (ADMINOPS-16)', () => {
  const mk = () => ({ flashSale: { create: jest.fn().mockResolvedValue({ id: 's1' }) } }) as any;

  it('đợt đã kết thúc (năm 2020) → 400, không tạo', async () => {
    const prisma = mk();
    await expect(
      new FlashSaleService(prisma, config, notifications, lifecycle).createSale('a1', {
        title: 'Cũ',
        startAt: '2020-01-01T00:00:00Z',
        endAt: '2020-01-02T00:00:00Z',
      }),
    ).rejects.toThrow('Thời gian kết thúc phải ở tương lai.');
    expect(prisma.flashSale.create).not.toHaveBeenCalled();
  });

  it('ngày không đọc được → 400 nói rõ, không nhầm thành "bắt đầu sau kết thúc"', async () => {
    const prisma = mk();
    await expect(
      new FlashSaleService(prisma, config, notifications, lifecycle).createSale('a1', { title: 'X', startAt: 'abc', endAt: '2099-01-02T00:00:00Z' }),
    ).rejects.toThrow('Thời gian bắt đầu/kết thúc không hợp lệ.');
  });

  // R4-ADMIN-11: gõ nhầm năm (2036 thay 2026) tạo đợt giá flash kéo dài 10 năm.
  it('đợt dài hơn flashsale.max_duration_days (mặc định 31 ngày) → 400 nêu số ngày tối đa, không tạo; đúng 31 ngày thì được', async () => {
    const prisma = mk();
    const svc = new FlashSaleService(prisma, config, notifications, lifecycle);
    await expect(
      svc.createSale('a1', { title: 'Gõ nhầm năm', startAt: '2099-01-01T00:00:00Z', endAt: '2109-01-01T00:00:00Z' }),
    ).rejects.toThrow(/31 ngày/);
    await expect(
      svc.createSale('a1', { title: 'X', startAt: '2099-01-01T00:00:00Z', endAt: '2099-02-01T00:00:01Z' }),
    ).rejects.toThrow(/flashsale\.max_duration_days/);
    expect(prisma.flashSale.create).not.toHaveBeenCalled();
    await svc.createSale('a1', { title: 'Tháng 1', startAt: '2099-01-01T00:00:00Z', endAt: '2099-02-01T00:00:00Z' });
    expect(prisma.flashSale.create).toHaveBeenCalledTimes(1);
  });

  it('tiêu đề toàn khoảng trắng bị cắt; hợp lệ thì tạo', async () => {
    const prisma = mk();
    await new FlashSaleService(prisma, config, notifications, lifecycle).createSale('a1', {
      title: 'Giờ vàng',
      startAt: '2099-01-01T00:00:00Z',
      endAt: '2099-01-02T00:00:00Z',
    });
    expect(prisma.flashSale.create).toHaveBeenCalled();
  });
});

describe('FlashSaleService.updateSale', () => {
  const mkPrisma = (current: Record<string, unknown>, clash: unknown = null) => {
    const prisma = {
      flashSale: {
        findUniqueOrThrow: jest.fn().mockResolvedValue(current),
        update: jest.fn().mockResolvedValue({ id: 's1' }),
      },
      flashSaleItem: { findFirst: jest.fn().mockResolvedValue(clash) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma));
    return prisma;
  };

  it('startAt sau endAt (cả 2 đều truyền) → reject, KHÔNG update', async () => {
    const prisma = mkPrisma({ id: 's1', startAt: new Date('2026-07-01'), endAt: new Date('2026-07-02') }) as any;
    await expect(
      new FlashSaleService(prisma, config, notifications, lifecycle).updateSale('s1', { startAt: '2026-07-10', endAt: '2026-07-08' }),
    ).rejects.toThrow('Thời gian bắt đầu phải trước thời gian kết thúc.');
    expect(prisma.flashSale.update).not.toHaveBeenCalled();
  });

  it('chỉ truyền startAt mới, sau endAt hiện tại → reject', async () => {
    const prisma = mkPrisma({ id: 's1', startAt: new Date('2026-07-01'), endAt: new Date('2026-07-05') }) as any;
    await expect(
      new FlashSaleService(prisma, config, notifications, lifecycle).updateSale('s1', { startAt: '2026-07-10' }),
    ).rejects.toThrow('Thời gian bắt đầu phải trước thời gian kết thúc.');
  });

  it('window hợp lệ → update thành công', async () => {
    const prisma = mkPrisma({ id: 's1', startAt: new Date('2099-07-01'), endAt: new Date('2099-07-05') }) as any;
    const r = await new FlashSaleService(prisma, config, notifications, lifecycle).updateSale('s1', { startAt: '2099-07-02', endAt: '2099-07-08' });
    expect(r).toEqual({ id: 's1' });
    expect(prisma.flashSale.update).toHaveBeenCalled();
  });

  it('R4-ADMIN-11: dời endAt làm đợt dài quá flashsale.max_duration_days → 400, không cập nhật', async () => {
    const prisma = mkPrisma({ id: 's1', startAt: new Date('2099-01-01T00:00:00Z'), endAt: new Date('2099-01-02T00:00:00Z'), items: [] }) as any;
    await expect(
      new FlashSaleService(prisma, config, notifications, lifecycle).updateSale('s1', { endAt: '2109-01-02T00:00:00Z' }),
    ).rejects.toThrow(/31 ngày/);
    expect(prisma.flashSale.update).not.toHaveBeenCalled();
  });

  it('ADMINOPS-16: đổi endAt về quá khứ → 400, không cập nhật', async () => {
    const prisma = mkPrisma({ id: 's1', startAt: new Date('2020-01-01'), endAt: new Date('2099-01-01') }) as any;
    await expect(
      new FlashSaleService(prisma, config, notifications, lifecycle).updateSale('s1', { endAt: '2020-02-01T00:00:00Z' }),
    ).rejects.toThrow('Thời gian kết thúc phải ở tương lai.');
    expect(prisma.flashSale.update).not.toHaveBeenCalled();
  });

  // R3-UI-5: đợt đã bắt đầu mà đổi startAt sang tương lai thì biến mất khỏi khách giữa chừng rồi xoá được như đợt chưa bắt đầu.
  describe('đợt đã bắt đầu không đổi được giờ bắt đầu (R3-UI-5)', () => {
    const running = () => ({ id: 's1', startAt: new Date(Date.now() - 3600_000), endAt: new Date(Date.now() + 3600_000), items: [] });
    const svc = (prisma: unknown) => new FlashSaleService(prisma as any, config, notifications, lifecycle);

    it('startAt sang tương lai → 400, KHÔNG update', async () => {
      const prisma = mkPrisma(running());
      await expect(svc(prisma).updateSale('s1', { startAt: new Date(Date.now() + 1800_000).toISOString() })).rejects.toThrow(
        'Đợt flash sale đã bắt đầu, không đổi được giờ bắt đầu',
      );
      expect(prisma.flashSale.update).not.toHaveBeenCalled();
    });

    it('startAt sang quá khứ khác đi cũng → 400 (đợt đã bán theo giờ cũ)', async () => {
      const prisma = mkPrisma(running());
      await expect(svc(prisma).updateSale('s1', { startAt: new Date(Date.now() - 7200_000).toISOString() })).rejects.toThrow('đã bắt đầu');
      expect(prisma.flashSale.update).not.toHaveBeenCalled();
    });

    it('gửi lại đúng startAt hiện tại kèm endAt mới → vẫn sửa được endAt', async () => {
      const cur = running();
      const prisma = mkPrisma(cur);
      const endAt = new Date(Date.now() + 7200_000).toISOString();
      await svc(prisma).updateSale('s1', { startAt: cur.startAt.toISOString(), endAt });
      expect(prisma.flashSale.update).toHaveBeenCalled();
    });

    it('chỉ đổi endAt, title, isActive → vẫn được', async () => {
      const prisma = mkPrisma(running());
      await svc(prisma).updateSale('s1', { endAt: new Date(Date.now() + 7200_000).toISOString(), title: 'Mới', isActive: false });
      expect(prisma.flashSale.update).toHaveBeenCalled();
    });

    it('đợt chưa bắt đầu vẫn đổi được startAt', async () => {
      const prisma = mkPrisma({ id: 's1', startAt: new Date('2099-07-01'), endAt: new Date('2099-07-05'), items: [] });
      await svc(prisma).updateSale('s1', { startAt: '2099-07-02' });
      expect(prisma.flashSale.update).toHaveBeenCalled();
    });
  });

  // Đổi khung giờ không được lách chặn trùng SKU của addItem (hai giá flash cùng lúc cho một biến thể).
  describe('đổi khung giờ không làm hai đợt trùng giờ cùng một biến thể', () => {
    const svc = (prisma: unknown) => new FlashSaleService(prisma as any, config, notifications, lifecycle);
    const upcoming = () => ({ id: 's1', startAt: new Date('2099-07-01'), endAt: new Date('2099-07-05'), items: [{ variationId: 'v1' }, { variationId: 'v2' }] });

    it('trùng giờ với đợt khác có cùng biến thể → 400, KHÔNG update', async () => {
      const prisma = mkPrisma(upcoming(), { id: 'fi9' });
      await expect(svc(prisma).updateSale('s1', { endAt: '2099-07-20' })).rejects.toThrow('Sản phẩm đã có trong đợt flash khác.');
      expect(prisma.flashSale.update).not.toHaveBeenCalled();
      expect(prisma.flashSaleItem.findFirst.mock.calls[0]![0].where).toMatchObject({
        variationId: { in: ['v1', 'v2'] },
        flashSale: { id: { not: 's1' }, startAt: { lt: new Date('2099-07-20') } },
      });
    });

    it('không trùng → update; đợt không có item thì không truy vấn trùng', async () => {
      const prisma = mkPrisma(upcoming(), null);
      await svc(prisma).updateSale('s1', { endAt: '2099-07-20' });
      expect(prisma.flashSale.update).toHaveBeenCalled();
      const empty = mkPrisma({ ...upcoming(), items: [] });
      await svc(empty).updateSale('s1', { endAt: '2099-07-20' });
      expect(empty.flashSaleItem.findFirst).not.toHaveBeenCalled();
    });
  });

  it('không đổi startAt/endAt (chỉ title/isActive) → KHÔNG cần validate, update thành công', async () => {
    const prisma = mkPrisma({ id: 's1', startAt: new Date('2026-07-01'), endAt: new Date('2026-07-05') }) as any;
    const r = await new FlashSaleService(prisma, config, notifications, lifecycle).updateSale('s1', { title: 'Mới', isActive: false });
    expect(r).toEqual({ id: 's1' });
    expect(prisma.flashSale.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(prisma.flashSale.update).toHaveBeenCalled();
  });
});

describe('FlashSaleService.removeItem', () => {
  it('item không tồn tại → reject "Không tìm thấy sản phẩm flash."', async () => {
    const prisma = { flashSaleItem: { findUnique: jest.fn().mockResolvedValue(null), deleteMany: jest.fn() } } as any;
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).removeItem('fiX'))
      .rejects.toThrow('Không tìm thấy sản phẩm flash.');
    expect(prisma.flashSaleItem.deleteMany).not.toHaveBeenCalled();
  });

  it('item đã có soldCount>0 → reject, KHÔNG xoá', async () => {
    const prisma = {
      flashSaleItem: { findUnique: jest.fn().mockResolvedValue({ soldCount: 3 }), deleteMany: jest.fn() },
    } as any;
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).removeItem('fi1'))
      .rejects.toThrow('Không thể xoá sản phẩm đã phát sinh đơn giờ vàng. Hãy tắt đợt flash thay vì xoá.');
    expect(prisma.flashSaleItem.deleteMany).not.toHaveBeenCalled();
  });

  it('item soldCount===0 → xoá thành công, trả { ok: true }', async () => {
    const prisma = {
      flashSaleItem: {
        findUnique: jest.fn().mockResolvedValue({ soldCount: 0 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    } as any;
    const r = await new FlashSaleService(prisma, config, notifications, lifecycle).removeItem('fi1');
    expect(r).toEqual({ ok: true });
    expect(prisma.flashSaleItem.deleteMany).toHaveBeenCalledWith({ where: { id: 'fi1', soldCount: 0 } });
  });
});

describe('FlashSaleService.deleteSale (R2-ENGAGE-13: xoá đợt chưa bắt đầu)', () => {
  const svc = (prisma: unknown) => new FlashSaleService(prisma as PrismaService, config, notifications, lifecycle);
  const future = new Date(Date.now() + 3 * 864e5);
  const past = new Date(Date.now() - 3600e3);

  it('đợt không tồn tại → reject, không xoá', async () => {
    const prisma = { flashSale: { findUnique: jest.fn().mockResolvedValue(null), delete: jest.fn() } };
    await expect(svc(prisma).deleteSale('sX')).rejects.toThrow('Không tìm thấy đợt flash sale.');
    expect(prisma.flashSale.delete).not.toHaveBeenCalled();
  });

  it('đợt đã bắt đầu → reject, chỉ cho tắt, KHÔNG xoá', async () => {
    const prisma = {
      flashSale: { findUnique: jest.fn().mockResolvedValue({ id: 's1', startAt: past, items: [] }), delete: jest.fn() },
    };
    await expect(svc(prisma).deleteSale('s1')).rejects.toThrow('Đợt flash sale đã bắt đầu, chỉ có thể tắt chứ không xoá.');
    expect(prisma.flashSale.delete).not.toHaveBeenCalled();
  });

  it('đợt chưa bắt đầu nhưng có item đã phát sinh đơn → reject (lưới an toàn)', async () => {
    const prisma = {
      flashSale: { findUnique: jest.fn().mockResolvedValue({ id: 's1', startAt: future, items: [{ soldCount: 2 }] }), delete: jest.fn() },
    };
    await expect(svc(prisma).deleteSale('s1')).rejects.toThrow('đã phát sinh đơn');
    expect(prisma.flashSale.delete).not.toHaveBeenCalled();
  });

  it('đợt chưa bắt đầu, chưa bán gì → xoá (item/nhắc tôi xoá theo cascade), trả { ok: true }', async () => {
    const prisma = {
      flashSale: {
        findUnique: jest.fn().mockResolvedValue({ id: 's1', startAt: future, items: [{ soldCount: 0 }] }),
        delete: jest.fn().mockResolvedValue({}),
      },
    };
    await expect(svc(prisma).deleteSale('s1')).resolves.toEqual({ ok: true });
    expect(prisma.flashSale.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
  });
});

describe('FlashSaleService.addItem (validate)', () => {
  const base = () => {
    const prisma = {
      flashSale: {
        findUnique: jest.fn().mockResolvedValue({ id: 's1', startAt: new Date('2026-07-05T09:00:00Z'), endAt: new Date('2026-07-05T12:00:00Z') }),
      },
      variation: { findUnique: jest.fn().mockResolvedValue({ id: 'v1', retailPrice: 100000, salePrice: null, stock: 10, isActive: true, product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' } }) },
      flashSaleItem: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'fi1' }) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma));
    return prisma;
  };
  it('đợt flash không tồn tại → reject', async () => {
    const prisma = base() as any;
    prisma.flashSale.findUnique.mockResolvedValue(null);
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).addItem('sX', { variationId: 'v1', flashPrice: 80000, quota: 5 }))
      .rejects.toThrow('Đợt flash không tồn tại.');
  });
  it('flashPrice >= giá đang bán (retailPrice khi không có salePrice) → reject', async () => {
    const prisma = base() as any;
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 120000, quota: 5 }))
      .rejects.toThrow('Giá flash phải thấp hơn giá đang bán.');
  });
  it('flashPrice >= salePrice (đang sale) → reject dù < retailPrice', async () => {
    const prisma = base() as any;
    prisma.variation.findUnique.mockResolvedValue({ id: 'v1', retailPrice: 100000, salePrice: 70000, stock: 10, isActive: true, product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' } });
    // 80000 < retailPrice 100000 nhưng >= salePrice 70000 → phải reject
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 }))
      .rejects.toThrow('Giá flash phải thấp hơn giá đang bán.');
  });
  it('biến thể có giá KM >= giá niêm yết → reject dù giá flash thấp hơn cả hai, không ghi gì', async () => {
    const prisma = base() as any;
    prisma.variation.findUnique.mockResolvedValue({ id: 'v1', retailPrice: 100000, salePrice: 120000, stock: 10, isActive: true, product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' } });
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 108000, quota: 5 }))
      .rejects.toThrow('cao hơn hoặc bằng giá niêm yết');
    expect(prisma.flashSaleItem.create).not.toHaveBeenCalled();
  });
  it('biến thể có giá KM BẰNG giá niêm yết → reject', async () => {
    const prisma = base() as any;
    prisma.variation.findUnique.mockResolvedValue({ id: 'v1', retailPrice: 100000, salePrice: 100000, stock: 10, isActive: true, product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' } });
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 }))
      .rejects.toThrow('cao hơn hoặc bằng giá niêm yết');
  });
  it('giá flash nhập >= giá niêm yết → reject', async () => {
    const prisma = base() as any;
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 100000, quota: 5 }))
      .rejects.toThrow('Giá flash phải thấp hơn giá đang bán.');
  });
  it.each([
    ['phân loại đã tắt', { isActive: false }],
  ])('thêm tay: %s → reject, không ghi gì', async (_why, over) => {
    const prisma = base() as any;
    prisma.variation.findUnique.mockResolvedValue(Object.assign({ id: 'v1', retailPrice: 100000, salePrice: null, stock: 10, isActive: true, product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' } }, over));
    const cfg = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'flashsale.max_discount_pct' ? 1 : fb) as T } as unknown as SystemConfigService;
    await expect(new FlashSaleService(prisma, cfg, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 500, quota: 5 }))
      .rejects.toThrow('Phân loại không còn bán');
    expect(prisma.flashSaleItem.create).not.toHaveBeenCalled();
  });
  // Chuẩn bị Giờ vàng cho hàng sắp mở bán (ô chọn admin cố ý hiện hàng ẩn, product-picker.tsx:9-12): thêm tay NHẬN sản phẩm ẩn/chưa duyệt; danh sách và giỏ vẫn lọc
  // SELLABLE_VARIATION_WHERE nên khách không thấy tới khi sản phẩm được duyệt và mở.
  it.each([
    ['sản phẩm đang ẩn', { product: { isActive: false, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' } }],
    ['sản phẩm chưa duyệt', { product: { isActive: true, approvalStatus: 'PENDING_REVIEW', storefrontId: null, fulfilment: 'TUBU' } }],
    ['sản phẩm ẩn và chưa duyệt', { product: { isActive: false, approvalStatus: 'PENDING_REVIEW', storefrontId: null, fulfilment: 'TUBU' } }],
  ])('thêm tay: %s → NHẬN (chuẩn bị Giờ vàng trước ngày mở bán)', async (_why, over) => {
    const prisma = base() as any;
    prisma.variation.findUnique.mockResolvedValue({ id: 'v1', retailPrice: 100000, salePrice: null, stock: 10, isActive: true, ...over });
    await new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 });
    expect(prisma.flashSaleItem.create).toHaveBeenCalledTimes(1);
  });
  it('thêm tay sản phẩm ẩn nhưng giá bất thường (900đ / KM >= niêm yết) → vẫn reject với đúng lý do giá', async () => {
    const hidden = { isActive: false, approvalStatus: 'PENDING_REVIEW', storefrontId: null, fulfilment: 'TUBU' };
    for (const [over, text] of [[{ retailPrice: 900, salePrice: null }, 'Giá đang bán bất thường'], [{ retailPrice: 100000, salePrice: 120000 }, 'cao hơn hoặc bằng giá niêm yết']] as const) {
      const prisma = base() as any;
      prisma.variation.findUnique.mockResolvedValue({ id: 'v1', stock: 10, isActive: true, product: hidden, ...over });
      const cfg = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'flashsale.max_discount_pct' ? 1 : fb) as T } as unknown as SystemConfigService;
      await expect(new FlashSaleService(prisma, cfg, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 500, quota: 5 })).rejects.toThrow(text);
      expect(prisma.flashSaleItem.create).not.toHaveBeenCalled();
    }
  });
  // Thiết kế docs/2026-10-14-merchant-fulfilment-design.md:153-175: "Giá giờ vàng do admin đặt vẫn áp (admin chủ động chọn)" cho hàng đối tác: đường THÊM TAY phải nhận.
  it.each([
    ['hàng gian hàng đối tác (Tubu giao)', { product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: 'st1', fulfilment: 'TUBU' } }],
    ['hàng đối tác tự giao', { product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'MERCHANT' } }],
    ['hàng gian hàng đối tác tự giao', { product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: 'st1', fulfilment: 'MERCHANT' } }],
  ])('thêm tay: %s → NHẬN (admin chủ động chọn giá Giờ vàng)', async (_why, over) => {
    const prisma = base() as any;
    prisma.variation.findUnique.mockResolvedValue({ id: 'v1', retailPrice: 100000, salePrice: null, stock: 10, isActive: true, ...over });
    await new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 });
    expect(prisma.flashSaleItem.create).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['niêm yết 900đ dù mức giảm tối đa 100%', { retailPrice: 900, salePrice: null }],
    ['giá khuyến mãi 500đ còn sót từ đồng bộ', { retailPrice: 100000, salePrice: 500 }],
  ])('thêm tay: %s → nêu ĐÚNG lý do "Giá đang bán bất thường", không phải lý do tắt/ẩn/đối tác', async (_why, over) => {
    const prisma = base() as any;
    prisma.variation.findUnique.mockResolvedValue({ id: 'v1', stock: 10, isActive: true, product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' }, ...over });
    const cfg = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'flashsale.max_discount_pct' ? 1 : fb) as T } as unknown as SystemConfigService;
    const err = await new FlashSaleService(prisma, cfg, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 100, quota: 5 }).catch((e: Error) => e);
    expect((err as Error).message).toContain('Giá đang bán bất thường');
    expect((err as Error).message).not.toContain('không còn bán');
    expect(prisma.flashSaleItem.create).not.toHaveBeenCalled();
  });
  it('W418: sản phẩm đối tác bị TỪ CHỐI duyệt → reject với lý do riêng, không ghi gì (chưa duyệt thì vẫn nhận)', async () => {
    const prisma = base() as any;
    prisma.variation.findUnique.mockResolvedValue({ id: 'v1', retailPrice: 100000, salePrice: null, stock: 10, isActive: true, product: { isActive: true, approvalStatus: 'REJECTED', storefrontId: null, fulfilment: 'MERCHANT' } });
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 59000, quota: 5 }))
      .rejects.toThrow('Sản phẩm bị từ chối duyệt');
    expect(prisma.flashSaleItem.create).not.toHaveBeenCalled();
  });
  it('W418: phân loại đã tắt VÀ KM >= niêm yết → báo "đã tắt" (cùng thứ tự với ô chọn: giá thấp, tắt, từ chối, KM >= niêm yết)', async () => {
    const prisma = base() as any;
    prisma.variation.findUnique.mockResolvedValue({ id: 'v1', retailPrice: 100000, salePrice: 120000, stock: 10, isActive: false, product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' } });
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 }))
      .rejects.toThrow('Phân loại không còn bán (đã tắt).');
  });
  it('quota > stock → reject', async () => {
    const prisma = base() as any;
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 999 }))
      .rejects.toThrow(/Số lượng bán vượt tồn kho/);
  });
  it('variation đã có flash active khác → reject', async () => {
    const prisma = base() as any;
    prisma.flashSaleItem.findFirst.mockResolvedValue({ id: 'other' });
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 }))
      .rejects.toThrow('Sản phẩm đã có trong đợt flash khác.');
  });
  it('ENGAGE-19: chỉ chặn khi đợt khác của cùng SKU TRÙNG khung giờ với đợt này (không chặn đợt kế tiếp)', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-05T08:00:00Z'));
    try {
      const prisma = base() as any;
      prisma.flashSale.findUnique.mockResolvedValue({
        id: 's1', startAt: new Date('2026-07-05T20:00:00Z'), endAt: new Date('2026-07-05T21:00:00Z'),
      });
      await new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 });
      expect(prisma.flashSaleItem.findFirst).toHaveBeenCalledWith({
        where: {
          variationId: 'v1',
          flashSale: { startAt: { lt: new Date('2026-07-05T21:00:00Z') }, endAt: { gt: new Date('2026-07-05T20:00:00Z') } },
        },
      });
      expect(prisma.flashSaleItem.create).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  // R4-ADMIN-11: giá flash 1đ (gõ thiếu số) trước đây vẫn lên bán; chỉ quota giới hạn thiệt hại.
  it('giảm quá flashsale.max_discount_pct (mặc định 90%) → reject nêu giá sàn và khoá cấu hình; đúng sàn thì được', async () => {
    const prisma = base() as any;
    const svc = new FlashSaleService(prisma, config, notifications, lifecycle);
    await expect(svc.addItem('s1', { variationId: 'v1', flashPrice: 1, quota: 5 })).rejects.toThrow(/10\.000đ/);
    await expect(svc.addItem('s1', { variationId: 'v1', flashPrice: 9_999, quota: 5 })).rejects.toThrow(/flashsale\.max_discount_pct/);
    expect(prisma.flashSaleItem.create).not.toHaveBeenCalled();
    await svc.addItem('s1', { variationId: 'v1', flashPrice: 10_000, quota: 5 });
    expect(prisma.flashSaleItem.create).toHaveBeenCalledTimes(1);
  });

  it('admin nâng flashsale.max_discount_pct lên 1 (100%) → giá flash rất thấp được nhận', async () => {
    const prisma = base() as any;
    const cfg = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'flashsale.max_discount_pct' ? 1 : fb) as T } as unknown as SystemConfigService;
    await new FlashSaleService(prisma, cfg, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 1_000, quota: 5 });
    expect(prisma.flashSaleItem.create).toHaveBeenCalled();
  });

  it('hợp lệ → tạo item với perUserLimit default', async () => {
    const prisma = base() as any;
    const r = await new FlashSaleService(prisma, config, notifications, lifecycle).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 });
    expect(r).toEqual({ id: 'fi1' });
    expect(prisma.flashSaleItem.create).toHaveBeenCalled();
  });
});

describe('FlashSaleService — admin lưu Giờ vàng thì bộ lọc "Đang ưu đãi" đọc lại (w25-01)', () => {
  const svc = (prisma: unknown) => new FlashSaleService(prisma as PrismaService, config, notifications, lifecycle);
  const future = new Date(Date.now() + 3 * 864e5);
  const itemPrisma = () => {
    const prisma = {
      flashSale: {
        findUnique: jest.fn().mockResolvedValue({ id: 's1', startAt: future, endAt: new Date(future.getTime() + 3600e3), items: [] }),
        create: jest.fn().mockResolvedValue({ id: 's2' }),
        update: jest.fn().mockResolvedValue({ id: 's1' }),
        delete: jest.fn().mockResolvedValue({}),
      },
      variation: { findUnique: jest.fn().mockResolvedValue({ id: 'v1', retailPrice: 100000, salePrice: null, stock: 10, isActive: true, product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' } }) },
      flashSaleItem: {
        findUnique: jest.fn().mockResolvedValue({ id: 'fi1', soldCount: 0, flashSale: { createdBy: 'admin1' } }),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'fi1' }),
        update: jest.fn().mockResolvedValue({ id: 'fi1' }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma));
    return prisma;
  };

  it('thêm món, bỏ món, sửa đợt, xoá đợt: mỗi lần ghi xong báo một lần', async () => {
    const prisma = itemPrisma();
    const before = cardPriceEpoch();
    await svc(prisma).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 });
    expect(cardPriceEpoch()).toBe(before + 1);
    await svc(prisma).removeItem('fi1');
    expect(cardPriceEpoch()).toBe(before + 2);
    await svc(prisma).updateSale('s1', { isActive: false });
    expect(cardPriceEpoch()).toBe(before + 3);
    await svc(prisma).deleteSale('s1');
    expect(cardPriceEpoch()).toBe(before + 4);
  });

  it('chỉ báo sau khi giao dịch commit, không báo khi bị từ chối hay ghi lỗi', async () => {
    const prisma = itemPrisma();
    let commit!: () => void;
    const committed = new Promise<void>((r) => (commit = r));
    prisma.$transaction.mockImplementationOnce(async (fn: (tx: unknown) => unknown) => {
      const out = await fn(prisma);
      await committed;
      return out;
    });
    const before = cardPriceEpoch();
    const pending = svc(prisma).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 });
    await new Promise((r) => setImmediate(r));
    expect(prisma.flashSaleItem.create).toHaveBeenCalled();
    expect(cardPriceEpoch()).toBe(before);
    commit();
    await pending;
    expect(cardPriceEpoch()).toBe(before + 1);

    await expect(svc(prisma).addItem('s1', { variationId: 'v1', flashPrice: 120000, quota: 5 })).rejects.toThrow('Giá flash phải thấp hơn giá đang bán.');
    prisma.flashSaleItem.findFirst.mockResolvedValueOnce({ id: 'other' });
    await expect(svc(prisma).addItem('s1', { variationId: 'v1', flashPrice: 80000, quota: 5 })).rejects.toThrow('Sản phẩm đã có trong đợt flash khác.');
    prisma.flashSaleItem.findUnique.mockResolvedValueOnce({ id: 'fi1', soldCount: 2, flashSale: { createdBy: 'admin1' } });
    await expect(svc(prisma).removeItem('fi1')).rejects.toThrow('Không thể xoá sản phẩm đã phát sinh đơn giờ vàng.');
    prisma.flashSale.update.mockRejectedValueOnce(new Error('db down'));
    await expect(svc(prisma).updateSale('s1', { title: 'Mới' })).rejects.toThrow('db down');
    expect(cardPriceEpoch()).toBe(before + 1);
  });

  it('tạo đợt rỗng và đổi thứ tự món không đổi giá thẻ nên không báo', async () => {
    const prisma = itemPrisma();
    const before = cardPriceEpoch();
    await svc(prisma).createSale('admin1', { title: 'Giờ vàng', startAt: future.toISOString(), endAt: new Date(future.getTime() + 3600e3).toISOString() });
    await svc(prisma).setItemSortOrder('fi1', 3);
    expect(prisma.flashSale.create).toHaveBeenCalled();
    expect(prisma.flashSaleItem.update).toHaveBeenCalled();
    expect(cardPriceEpoch()).toBe(before);
  });
});

// ============================================================
// "Nhắc tôi" — remind me for upcoming flash sales
// ============================================================

describe('FlashSaleService.setReminder', () => {
  const mkPrisma = (item: unknown) => ({
    flashSaleItem: { findUnique: jest.fn().mockResolvedValue(item) },
    flashSaleReminder: { upsert: jest.fn().mockResolvedValue({ id: 'r1' }) },
  });

  const sellable = { isActive: true, product: { isActive: true, approvalStatus: 'APPROVED' } };

  it('sale chưa bắt đầu (startAt > now) → upsert reminder', async () => {
    const prisma = mkPrisma({ id: 'fi1', flashSale: { startAt: new Date('2026-07-06T00:00:00Z') }, variation: sellable }) as any;
    await new FlashSaleService(prisma, config, notifications, lifecycle).setReminder('u1', 'fi1', NOW);
    expect(prisma.flashSaleReminder.upsert).toHaveBeenCalledWith({
      where: { userId_flashSaleItemId: { userId: 'u1', flashSaleItemId: 'fi1' } },
      update: {},
      create: { userId: 'u1', flashSaleItemId: 'fi1' },
    });
  });

  it('item không tồn tại → reject, KHÔNG upsert', async () => {
    const prisma = mkPrisma(null) as any;
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).setReminder('u1', 'fiX', NOW)).rejects.toThrow();
    expect(prisma.flashSaleReminder.upsert).not.toHaveBeenCalled();
  });

  // Lời này tới tay khách bấm "Nhắc tôi": đúng thuật ngữ "Giờ vàng" (Q5), không "flash".
  it('item không tồn tại hoặc ngừng bán → câu báo khách đọc nói "Giờ vàng", không nói "flash"', async () => {
    const notFound = new FlashSaleService(mkPrisma(null) as any, config, notifications, lifecycle).setReminder('u1', 'fiX', NOW);
    await expect(notFound).rejects.toThrow('Không tìm thấy sản phẩm Giờ vàng.');
    const stopped = mkPrisma({ id: 'fi1', flashSale: { startAt: new Date('2026-07-06T00:00:00Z') }, variation: { ...sellable, isActive: false } });
    await expect(new FlashSaleService(stopped as any, config, notifications, lifecycle).setReminder('u1', 'fi1', NOW)).rejects.toThrow(
      'Không tìm thấy sản phẩm Giờ vàng.',
    );
  });

  it('hàng đã ngừng bán (biến thể/sản phẩm tắt hoặc chưa duyệt) → reject, KHÔNG upsert', async () => {
    for (const variation of [
      { ...sellable, isActive: false },
      { isActive: true, product: { isActive: false, approvalStatus: 'APPROVED' } },
      { isActive: true, product: { isActive: true, approvalStatus: 'PENDING_REVIEW' } },
    ]) {
      const prisma = mkPrisma({ id: 'fi1', flashSale: { startAt: new Date('2026-07-06T00:00:00Z') }, variation }) as any;
      await expect(new FlashSaleService(prisma, config, notifications, lifecycle).setReminder('u1', 'fi1', NOW)).rejects.toThrow();
      expect(prisma.flashSaleReminder.upsert).not.toHaveBeenCalled();
    }
  });

  it('sale ĐÃ bắt đầu (startAt <= now) → reject "Ưu đãi đã bắt đầu.", KHÔNG upsert', async () => {
    const prisma = mkPrisma({ id: 'fi1', flashSale: { startAt: new Date('2026-07-05T09:00:00Z') }, variation: sellable }) as any;
    await expect(new FlashSaleService(prisma, config, notifications, lifecycle).setReminder('u1', 'fi1', NOW))
      .rejects.toThrow('Ưu đãi đã bắt đầu.');
    expect(prisma.flashSaleReminder.upsert).not.toHaveBeenCalled();
  });
});

describe('FlashSaleService.cancelReminder', () => {
  it('xoá reminder theo userId+itemId, trả { ok: true }', async () => {
    const prisma = { flashSaleReminder: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) } } as any;
    const r = await new FlashSaleService(prisma, config, notifications, lifecycle).cancelReminder('u1', 'fi1');
    expect(prisma.flashSaleReminder.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', flashSaleItemId: 'fi1' } });
    expect(r).toEqual({ ok: true });
  });
});

describe('FlashSaleService.listUpcoming', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'fi1', variationId: 'v1', flashPrice: 80000,
    flashSale: { startAt: new Date('2026-07-05T12:00:00Z') },
    variation: { retailPrice: 100000, product: { slug: 'a', name: 'A', thumbnail: null } },
    reminders: [],
    ...over,
  });

  it('L3-12: chỉ lấy đợt bắt đầu trong hôm nay và ngày mai (cùng cửa sổ trang Giờ vàng) và tối đa 200 dòng, thứ tự ổn định', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { flashSaleItem: { findMany } } as any;
    await new FlashSaleService(prisma, config, notifications, lifecycle).listUpcoming('u1', NOW);
    const args = findMany.mock.calls[0][0];
    expect(args.where.flashSale).toEqual({ isActive: true, startAt: { gt: NOW, lt: vnHorizonEnd(NOW) }, endAt: { gt: NOW } });
    expect(args.take).toBe(200);
    expect(args.orderBy).toEqual([{ flashSale: { startAt: 'asc' } }, { id: 'asc' }]);
  });

  it('L3-12: món hết giảm (flashPrice >= giá đang bán) không chiếm chỗ trong 200 món: đọc tiếp trang sau tới khi đủ', async () => {
    const dead = (i: number) => row({ id: `d${i}`, flashPrice: 120000 });
    const page1 = Array.from({ length: 200 }, (_, i) => dead(i));
    const page2 = [row({ id: 'ok1' }), row({ id: 'ok2' })];
    const findMany = jest.fn().mockResolvedValueOnce(page1).mockResolvedValueOnce(page2);
    const prisma = { flashSaleItem: { findMany } } as any;
    const list = await new FlashSaleService(prisma, config, notifications, lifecycle).listUpcoming('u1', NOW);
    expect(list.map((i) => i.itemId)).toEqual(['ok1', 'ok2']);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[1][0]).toMatchObject({ cursor: { id: 'd199' }, skip: 1, take: 200 });
  });

  it('L3-12: đủ 200 món còn giảm thì dừng, không đọc thêm', async () => {
    const page1 = Array.from({ length: 200 }, (_, i) => row({ id: `ok${i}` }));
    const findMany = jest.fn().mockResolvedValue(page1);
    const prisma = { flashSaleItem: { findMany } } as any;
    const list = await new FlashSaleService(prisma, config, notifications, lifecycle).listUpcoming('u1', NOW);
    expect(list).toHaveLength(200);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('trả item sắp diễn ra kèm reminded=false khi user chưa đặt nhắc', async () => {
    const prisma = { flashSaleItem: { findMany: jest.fn().mockResolvedValue([row()]) } } as any;
    const list = await new FlashSaleService(prisma, config, notifications, lifecycle).listUpcoming('u1', NOW);
    expect(list).toEqual([{
      itemId: 'fi1', variationId: 'v1', productSlug: 'a', productName: 'A', thumbnail: null,
      flashPrice: 80000, retailPrice: 100000, startAt: row().flashSale.startAt, reminded: false,
    }]);
  });

  it('user đã đặt nhắc (có reminder) → reminded=true', async () => {
    const prisma = { flashSaleItem: { findMany: jest.fn().mockResolvedValue([row({ reminders: [{ id: 'r1' }] })]) } } as any;
    const list = await new FlashSaleService(prisma, config, notifications, lifecycle).listUpcoming('u1', NOW);
    expect(list[0]?.reminded).toBe(true);
  });

  it('where lọc hàng còn bán, sale isActive+startAt>now+endAt>now, reminders lọc theo userId, sort startAt asc', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { flashSaleItem: { findMany } } as any;
    await new FlashSaleService(prisma, config, notifications, lifecycle).listUpcoming('u1', NOW);
    const arg = findMany.mock.calls[0][0];
    expect(arg.where).toEqual({ variation: { isActive: true, product: { isActive: true, approvalStatus: 'APPROVED' } }, flashSale: { isActive: true, startAt: { gt: NOW, lt: vnHorizonEnd(NOW) }, endAt: { gt: NOW } } });
    expect(arg.include.reminders).toEqual({ where: { userId: 'u1' }, select: { id: true } });
    expect(arg.orderBy).toEqual([{ flashSale: { startAt: 'asc' } }, { id: 'asc' }]);
  });

  it('khách chưa đăng nhập (không userId): không truy vấn reminders, mọi món reminded=false', async () => {
    const findMany = jest.fn().mockResolvedValue([row({ reminders: undefined })]);
    const prisma = { flashSaleItem: { findMany } } as any;
    const list = await new FlashSaleService(prisma, config, notifications, lifecycle).listUpcoming(undefined, NOW);
    expect(findMany.mock.calls[0][0].include).not.toHaveProperty('reminders');
    expect(list).toHaveLength(1);
    expect(list[0]?.reminded).toBe(false);
  });
});

describe('FlashSaleService.notifyStartedFlashSales', () => {
  it('ENGAGE-19: chạy mỗi phút (trước đây mỗi giờ tròn: sale 20:30 tới 21:00 mới nhắc, sale 20:30–21:00 không ai được nhắc)', () => {
    const meta = Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, FlashSaleService.prototype.notifyStartedFlashSales);
    expect(meta).toMatchObject({ cronTime: '* * * * *', timeZone: 'Asia/Ho_Chi_Minh' });
  });

  const now = new Date('2026-07-05T10:00:00Z');
  const reminderRow = (over: Record<string, unknown> = {}) => ({
    id: 'r1', userId: 'u1', notifiedAt: null,
    item: {
      flashSale: { isActive: true, startAt: new Date('2026-07-05T09:00:00Z'), endAt: new Date('2026-07-05T12:00:00Z') },
      variation: { product: { name: 'Dầu gội Visante' } },
    },
    ...over,
  });

  it('reminder cho sale ĐÃ bắt đầu, chưa notify → claim atomic + notify FLASH_STARTING', async () => {
    const findMany = jest.fn().mockResolvedValue([reminderRow()]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    const notify = jest.fn().mockResolvedValue(undefined);
    const notifSvc = { notify } as unknown as NotificationsService;
    await new FlashSaleService(prisma, config, notifSvc, lifecycle).notifyStartedFlashSales(now);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'r1', notifiedAt: null }, data: { notifiedAt: now } });
    expect(notify).toHaveBeenCalledWith('u1', 'FLASH_STARTING', { product: 'Dầu gội Visante' });
  });

  it('có slug sản phẩm → thêm product_slug để nút "Xem ưu đãi giờ vàng" mở thẳng sản phẩm; truy vấn chọn slug', async () => {
    const row = reminderRow({
      item: {
        flashSale: { isActive: true, startAt: new Date('2026-07-05T09:00:00Z'), endAt: new Date('2026-07-05T12:00:00Z') },
        variation: { product: { name: 'Dầu gội Visante', slug: 'dau-goi-visante' } },
      },
    });
    const findMany = jest.fn().mockResolvedValue([row]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    const notify = jest.fn().mockResolvedValue(undefined);
    await new FlashSaleService(prisma, config, { notify } as unknown as NotificationsService, lifecycle).notifyStartedFlashSales(now);
    expect(notify).toHaveBeenCalledWith('u1', 'FLASH_STARTING', { product: 'Dầu gội Visante', product_slug: 'dau-goi-visante' });
    expect(findMany.mock.calls[0][0].include.item.include.variation.include.product.select).toEqual({ name: true, slug: true });
  });

  it('1200 người đăng ký nhắc: một lượt cron gửi đủ 1200 (lặp trang theo id, không đợi lượt phút sau)', async () => {
    const all = Array.from({ length: 1200 }, (_, i) => reminderRow({ id: `r${String(i).padStart(4, '0')}`, userId: `u${i}` }));
    const findMany = jest.fn(async (args: { where: { id?: { gt: string } }; take: number }) => {
      const after = args.where.id?.gt;
      return all.filter((r) => !after || r.id > after).slice(0, args.take);
    });
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    const notify = jest.fn().mockResolvedValue(undefined);
    await new FlashSaleService(prisma, config, { notify } as unknown as NotificationsService, lifecycle).notifyStartedFlashSales(now);
    expect(notify).toHaveBeenCalledTimes(1200);
    expect(new Set(notify.mock.calls.map((c) => c[0])).size).toBe(1200);
    expect(findMany).toHaveBeenCalledTimes(3);
  });

  it('hết ngân sách thời gian giữa chừng: dừng ngay ở dòng đang xét (không đợi hết trang 500), phần còn lại để lượt phút sau', async () => {
    const all = Array.from({ length: 1200 }, (_, i) => reminderRow({ id: `r${String(i).padStart(4, '0')}`, userId: `u${i}` }));
    const findMany = jest.fn(async (args: { where: { id?: { gt: string } }; take: number }) => {
      const after = args.where.id?.gt;
      return all.filter((r) => !after || r.id > after).slice(0, args.take);
    });
    const prisma = { flashSaleReminder: { findMany, updateMany: jest.fn().mockResolvedValue({ count: 1 }) } } as any;
    const notify = jest.fn().mockResolvedValue(undefined);
    const realNow = Date.now.bind(Date);
    // Đồng hồ vượt 50 giây ngay sau dòng thứ 10 được gửi.
    const spy = jest.spyOn(Date, 'now').mockImplementation(() => realNow() + (notify.mock.calls.length >= 10 ? 51_000 : 0));
    try {
      await new FlashSaleService(prisma, config, { notify } as unknown as NotificationsService, lifecycle).notifyStartedFlashSales(now);
    } finally {
      spy.mockRestore();
    }
    expect(notify).toHaveBeenCalledTimes(10);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('lượt khác (replica hay lượt chồng) đang giữ khoá lượt chạy: không đọc nhắc, không gửi', async () => {
    (runExclusive as jest.Mock).mockImplementation(holdsLease(false));
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { flashSaleReminder: { findMany, updateMany: jest.fn() } } as any;
    const notify = jest.fn();
    await new FlashSaleService(prisma, config, { notify } as unknown as NotificationsService, lifecycle).notifyStartedFlashSales(now);
    expect(findMany).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(runExclusive).toHaveBeenCalledWith(prisma, 'flash-sale-started-reminders', expect.any(Function), expect.anything());
  });

  it('hai lượt cron chồng nhau: chỉ lượt giành được khoá làm việc, người nhận nhắc đúng một lần', async () => {
    let held = false;
    (runExclusive as jest.Mock).mockImplementation(async (_p: unknown, _k: string, fn: () => Promise<unknown>) => {
      if (held) return { acquired: false };
      held = true;
      return { acquired: true, value: await fn() };
    });
    const rows = [reminderRow({ id: 'r1', userId: 'u1' })];
    const findMany = jest.fn(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return rows;
    });
    const prisma = { flashSaleReminder: { findMany, updateMany: jest.fn().mockResolvedValue({ count: 1 }) } } as any;
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = new FlashSaleService(prisma, config, { notify } as unknown as NotificationsService, lifecycle);
    await Promise.all([svc.notifyStartedFlashSales(now), svc.notifyStartedFlashSales(now)]);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('claim thất bại (count 0, cron khác đã nhắc) → KHÔNG notify', async () => {
    const findMany = jest.fn().mockResolvedValue([reminderRow()]);
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    const notify = jest.fn().mockResolvedValue(undefined);
    const notifSvc = { notify } as unknown as NotificationsService;
    await new FlashSaleService(prisma, config, notifSvc, lifecycle).notifyStartedFlashSales(now);
    expect(notify).not.toHaveBeenCalled();
  });

  it('sale CHƯA bắt đầu (startAt > now) → bỏ qua, KHÔNG claim/notify', async () => {
    const rowNotStarted = reminderRow({
      item: {
        flashSale: { isActive: true, startAt: new Date('2026-07-05T11:00:00Z'), endAt: new Date('2026-07-05T12:00:00Z') },
        variation: { product: { name: 'X' } },
      },
    });
    const findMany = jest.fn().mockResolvedValue([rowNotStarted]);
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    const notify = jest.fn();
    const notifSvc = { notify } as unknown as NotificationsService;
    await new FlashSaleService(prisma, config, notifSvc, lifecycle).notifyStartedFlashSales(now);
    // Không CLAIM dòng nào (claim nhận diện bằng where.id); lượt dọn sổ cuối hàm thì được phép.
    expect(updateMany.mock.calls.every((c) => c[0].where.id === undefined)).toBe(true);
    expect(notify).not.toHaveBeenCalled();
  });

  it('sale đã kết thúc (endAt <= now) → bỏ qua', async () => {
    const rowEnded = reminderRow({
      item: {
        flashSale: { isActive: true, startAt: new Date('2026-07-05T07:00:00Z'), endAt: new Date('2026-07-05T09:00:00Z') },
        variation: { product: { name: 'X' } },
      },
    });
    const findMany = jest.fn().mockResolvedValue([rowEnded]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    const notify = jest.fn();
    const notifSvc = { notify } as unknown as NotificationsService;
    await new FlashSaleService(prisma, config, notifSvc, lifecycle).notifyStartedFlashSales(now);
    expect(updateMany.mock.calls.every((c) => c[0].where.id === undefined)).toBe(true);
    expect(notify).not.toHaveBeenCalled();
  });

  /**
   * Claim (notifiedAt) được ghi TRƯỚC khi gửi. Nuốt lỗi gửi là mất luôn cơ hội giờ vàng của
   * khách đó — claim chặn mọi lượt sau — và `.catch(() => undefined)` xoá sạch dấu vết.
   */
  it('notify lỗi → không throw, và TRẢ LẠI claim để lượt cron sau thử lại', async () => {
    const findMany = jest.fn().mockResolvedValue([reminderRow()]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    const notify = jest.fn().mockRejectedValue(new Error('boom'));
    const notifSvc = { notify } as unknown as NotificationsService;

    await expect(
      new FlashSaleService(prisma, config, notifSvc, lifecycle).notifyStartedFlashSales(now),
    ).resolves.not.toThrow();

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', notifiedAt: now },
      data: { notifiedAt: null },
    });
  });

  /**
   * Nhắc của sale đã kết thúc/đã tắt nằm lại vĩnh viễn ở notifiedAt = null (không có đường dọn)
   * và tích tụ dần. Truy vấn cũ chỉ lọc notifiedAt và không có orderBy, nên khi số dòng "chết"
   * vượt 500 thì lô lấy ra có thể KHÔNG chứa dòng nào thuộc sale đang chạy — không ai được
   * nhắc, không lỗi, không log.
   */
  it('chỉ lấy nhắc của sale ĐANG CHẠY trên hàng còn bán, có thứ tự ổn định', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { flashSaleReminder: { findMany, updateMany: jest.fn().mockResolvedValue({ count: 0 }) } } as any;
    await new FlashSaleService(prisma, config, notifications, lifecycle).notifyStartedFlashSales(now);
    const args = findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      notifiedAt: null,
      item: { variation: { isActive: true, product: { isActive: true, approvalStatus: 'APPROVED' } }, flashSale: { isActive: true, startAt: { lte: now }, endAt: { gt: now } } },
    });
    expect(args.orderBy).toEqual({ id: 'asc' });
  });

  it('dọn sổ nhắc của sale đã kết thúc/đã tắt để không lấn chỗ lô 500', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const updateMany = jest.fn().mockResolvedValue({ count: 7 });
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    await new FlashSaleService(prisma, config, notifications, lifecycle).notifyStartedFlashSales(now);
    const sweep = updateMany.mock.calls.at(-1)![0];
    expect(sweep.where.notifiedAt).toBeNull();
    expect(sweep.where.item).toEqual({ flashSale: { endAt: { lte: now } } });
  });

  /**
   * `isActive` là cờ admin bật/tắt bất cứ lúc nào. Đóng sổ theo nó nghĩa là: sale chạy 20:00,
   * 18:30 admin tắt để sửa giá, cron 19:00 đánh dấu TOÀN BỘ nhắc là đã-nhắc, 19:30 admin bật
   * lại — tới giờ vàng không một ai được nhắc.
   */
  it('KHÔNG đóng sổ theo isActive (admin tắt sale tạm thời không được giết nhắc)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    await new FlashSaleService(prisma, config, notifications, lifecycle).notifyStartedFlashSales(now);
    const sweep = updateMany.mock.calls.at(-1)![0];
    expect(JSON.stringify(sweep.where)).not.toContain('isActive');
  });
});

// ENGAGE-18: khách yêu thích sản phẩm không được báo khi nó vào flash sale.
describe('FlashSaleService.notifyWishlistOfStartedSales', () => {
  const now = new Date('2026-07-05T10:10:00Z');
  const item = (over: Record<string, unknown> = {}) => ({
    id: 'fi1', flashPrice: 80_000, quota: 10, soldCount: 3,
    variation: { retailPrice: 120_000, salePrice: null, product: { id: 'p1', name: 'Dầu gội Visante' } },
    ...over,
  });
  function setup(sales: unknown[]) {
    const findMany = jest.fn().mockResolvedValue(sales);
    const notifyDrop = jest.fn().mockResolvedValue(undefined);
    const svc = new FlashSaleService(
      { flashSale: { findMany } } as any,
      config,
      notifications,
      { notifyWishlistPriceDrop: notifyDrop } as unknown as LifecycleService,
    );
    return { svc, findMany, notifyDrop };
  }

  it('chỉ xét mặt hàng còn bán: sản phẩm ngừng bán không bị báo "giảm giá"', async () => {
    const { svc, findMany } = setup([]);
    await svc.notifyWishlistOfStartedSales(now);
    expect(findMany.mock.calls[0][0].include.items.where).toEqual({ variation: { isActive: true, product: { isActive: true, approvalStatus: 'APPROVED' } } });
  });

  it('sale vừa bắt đầu → báo wishlist của sản phẩm với giá gốc → giá flash', async () => {
    const { svc, notifyDrop } = setup([{ id: 's1', items: [item()] }]);
    await svc.notifyWishlistOfStartedSales(now);
    expect(notifyDrop).toHaveBeenCalledWith('p1', 'Dầu gội Visante', { oldPrice: 120_000, newPrice: 80_000 });
  });

  it('chỉ lấy sale đang bật, đã bắt đầu trong 2 giờ qua và chưa kết thúc', async () => {
    const { svc, findMany } = setup([]);
    await svc.notifyWishlistOfStartedSales(now);
    const where = findMany.mock.calls[0][0].where;
    expect(where.isActive).toBe(true);
    expect(where.endAt).toEqual({ gt: now });
    expect(where.startAt.lte).toEqual(now);
    expect(now.getTime() - where.startAt.gt.getTime()).toBe(2 * 3600e3);
  });

  it('giá gốc là salePrice nếu biến thể đang có giá sale', async () => {
    const { svc, notifyDrop } = setup([
      { id: 's1', items: [item({ variation: { retailPrice: 120_000, salePrice: 100_000, product: { id: 'p1', name: 'X' } } })] },
    ]);
    await svc.notifyWishlistOfStartedSales(now);
    expect(notifyDrop).toHaveBeenCalledWith('p1', 'X', { oldPrice: 100_000, newPrice: 80_000 });
  });

  it('một sản phẩm nhiều biến thể trong sale → báo MỘT lần, theo biến thể giảm sâu nhất', async () => {
    const { svc, notifyDrop } = setup([
      {
        id: 's1',
        items: [
          item({ id: 'a', flashPrice: 110_000 }),
          item({ id: 'b', flashPrice: 60_000 }),
        ],
      },
    ]);
    await svc.notifyWishlistOfStartedSales(now);
    expect(notifyDrop).toHaveBeenCalledTimes(1);
    expect(notifyDrop).toHaveBeenCalledWith('p1', 'Dầu gội Visante', { oldPrice: 120_000, newPrice: 60_000 });
  });

  it('dòng đã bán hết suất (soldCount >= quota) hoặc giá flash không thấp hơn giá gốc → không báo', async () => {
    const { svc, notifyDrop } = setup([
      { id: 's1', items: [item({ soldCount: 10 }), item({ id: 'c', flashPrice: 130_000 })] },
    ]);
    await svc.notifyWishlistOfStartedSales(now);
    expect(notifyDrop).not.toHaveBeenCalled();
  });

  it('báo lỗi một sản phẩm không chặn sản phẩm khác, và không ném ra ngoài cron', async () => {
    const notifyDrop = jest.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    const svc = new FlashSaleService(
      {
        flashSale: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 's1',
              items: [
                item(),
                item({ id: 'z', flashPrice: 30_000, variation: { retailPrice: 50_000, salePrice: null, product: { id: 'p2', name: 'Y' } } }),
              ],
            },
          ]),
        },
      } as any,
      config,
      notifications,
      { notifyWishlistPriceDrop: notifyDrop } as unknown as LifecycleService,
    );
    await expect(svc.notifyWishlistOfStartedSales(now)).resolves.toBeUndefined();
    expect(notifyDrop).toHaveBeenCalledTimes(2);
  });
});

describe('FlashSaleService.itemProblem / assertWindow / clashingVariationIds (W138: luật dùng chung với sửa hàng loạt)', () => {
  const cfg = (values: Record<string, number>) => ({ get: async <T>(k: string, fb?: T): Promise<T> => (k in values ? (values[k] as unknown as T) : (fb as T)) }) as unknown as SystemConfigService;
  const mk = (prisma: object = {}, values: Record<string, number> = {}) => new FlashSaleService(prisma as PrismaService, cfg(values), notifications, lifecycle);
  const V = { salePrice: null, retailPrice: 100_000, stock: 10 };

  it('hợp lệ → null; giá không thấp hơn giá đang bán → lỗi (ưu tiên giá khuyến mãi)', async () => {
    const s = mk();
    expect(await s.itemProblem(V, 80_000, 5)).toBeNull();
    expect(await s.itemProblem(V, 100_000, 5)).toBe('Giá flash phải thấp hơn giá đang bán.');
    expect(await s.itemProblem({ ...V, salePrice: 90_000 }, 95_000, 5)).toBe('Giá flash phải thấp hơn giá đang bán.');
  });

  it('mức giảm tối thiểu, mức giảm tối đa (chốt chặn gõ nhầm) và tồn kho theo cấu hình', async () => {
    expect(await mk({}, { 'flashsale.min_discount_pct': 0.2 }).itemProblem(V, 90_000, 5)).toBe('Mức giảm phải ≥ 20%.');
    expect(await mk({}, { 'flashsale.min_discount_pct': 0.2 }).itemProblem(V, 80_000, 5)).toBeNull();
    expect(await mk().itemProblem(V, 5_000, 5)).toContain('giảm quá 90%');
    expect(await mk().itemProblem(V, 80_000, 11)).toBe('Số lượng bán vượt tồn kho của biến thể (còn 10).');
  });

  it('assertWindow dùng luật của createSale: sai thứ tự, quá dài, đã kết thúc → BadRequest', async () => {
    const s = mk();
    const future = Date.now() + 86_400_000;
    await expect(s.assertWindow(new Date(future + 1000), new Date(future))).rejects.toThrow('phải trước');
    await expect(s.assertWindow(new Date(future), new Date(future + 40 * 86_400_000))).rejects.toThrow('dài tối đa');
    await expect(s.assertWindow(new Date(Date.now() - 7_200_000), new Date(Date.now() - 3_600_000))).rejects.toThrow('ở tương lai');
    await expect(s.assertWindow(new Date(future), new Date(future + 3_600_000))).resolves.toBeUndefined();
  });

  it('clashingVariationIds: chỉ đợt trùng khung giờ (từ bây giờ nếu đợt đã bắt đầu), rỗng thì không truy vấn', async () => {
    const findMany = jest.fn().mockResolvedValue([{ variationId: 'v2' }]);
    const s = mk({ flashSaleItem: { findMany } });
    expect([...(await s.clashingVariationIds([], new Date(), new Date()))]).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
    const start = new Date(Date.now() + 3_600_000);
    const end = new Date(Date.now() + 7_200_000);
    expect([...(await s.clashingVariationIds(['v1', 'v2'], start, end))]).toEqual(['v2']);
    expect(findMany).toHaveBeenCalledWith({ where: { variationId: { in: ['v1', 'v2'] }, flashSale: { startAt: { lt: end }, endAt: { gt: start } } }, select: { variationId: true } });
  });
});

describe('FlashSaleService.createSaleWithItems (ghi cả đợt một giao dịch, sửa hàng loạt)', () => {
  const soon = () => ({ title: 'Mừng 12.12', startAt: new Date(Date.now() + 3_600_000).toISOString(), endAt: new Date(Date.now() + 3 * 3_600_000).toISOString() });
  const VAR = (id: string, over: Record<string, unknown> = {}) => ({
    id, salePrice: null, retailPrice: 100_000, stock: 50, isActive: true,
    product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' },
    ...over,
  });

  function setup(opts: { variations?: ReturnType<typeof VAR>[]; clash?: boolean; cfg?: Record<string, unknown> } = {}) {
    const calls: string[] = [];
    const tx = {
      $executeRaw: jest.fn(async () => {
        calls.push('lock');
      }),
      // Khoá chia sẻ các phân loại (FOR SHARE) rồi đọc giá/tồn TRONG giao dịch, sau khoá.
      $queryRaw: jest.fn(async () => {
        calls.push('share-variations');
        return [];
      }),
      variation: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        calls.push('read-variations');
        return (opts.variations ?? where.id.in.map((id) => VAR(id))).filter((v) => where.id.in.includes(v.id));
      }) },
      flashSale: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          calls.push('sale');
          return { id: 'sale-1', ...data };
        }),
      },
      flashSaleItem: {
        findFirst: jest.fn(async () => {
          calls.push('clash-check');
          return opts.clash ? { id: 'other' } : null;
        }),
        createMany: jest.fn(async () => {
          calls.push('items');
          return { count: 0 };
        }),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    } as unknown as PrismaService;
    const cfg = { get: async <T>(k: string, fb?: T): Promise<T> => ((opts.cfg ?? {})[k] ?? fb) as T } as unknown as SystemConfigService;
    return { svc: new FlashSaleService(prisma, cfg, notifications, lifecycle), tx, prisma, calls };
  }

  it('giá KM >= niêm yết xuất hiện giữa xem trước và lúc ghi: đọc lại dưới khoá → từ chối cả đợt, không tạo đợt', async () => {
    const { svc, tx } = setup({ variations: [VAR('v1', { salePrice: 120_000 })] });
    await expect(svc.createSaleWithItems('adm', soon(), [{ variationId: 'v1', flashPrice: 80_000, quota: 10 }])).rejects.toThrow('cao hơn hoặc bằng giá niêm yết');
    expect(tx.flashSale.create).not.toHaveBeenCalled();
    expect(tx.flashSaleItem.createMany).not.toHaveBeenCalled();
  });

  it('giữ khoá TRƯỚC khi tạo đợt, kiểm trùng khung giờ dưới khoá, rồi mới ghi mọi dòng; suất mỗi khách mặc định lấy từ cấu hình', async () => {
    const { svc, tx, calls } = setup({ cfg: { 'flashsale.default_per_user_limit': 7 } });
    const sale = await svc.createSaleWithItems('adm', soon(), [
      { variationId: 'v1', flashPrice: 80_000, quota: 10 },
      { variationId: 'v2', flashPrice: 70_000, quota: 5, perUserLimit: 2 },
    ]);
    expect(sale.id).toBe('sale-1');
    expect(calls).toEqual(['lock', 'share-variations', 'read-variations', 'sale', 'clash-check', 'items']);
    expect(tx.flashSale.create.mock.calls[0]![0].data).toMatchObject({ title: 'Mừng 12.12', createdBy: 'adm' });
    const rows = (tx.flashSaleItem.createMany.mock.calls[0] as unknown as [{ data: Record<string, unknown>[] }])[0].data;
    expect(rows).toEqual([
      { flashSaleId: 'sale-1', variationId: 'v1', flashPrice: 80_000, quota: 10, perUserLimit: 7 },
      { flashSaleId: 'sale-1', variationId: 'v2', flashPrice: 70_000, quota: 5, perUserLimit: 2 },
    ]);
  });

  it.each([
    ['phân loại vừa bị tắt', { isActive: false }],
    ['giá niêm yết vừa thành giá lỗi (0đ) dù còn giá khuyến mãi', { retailPrice: 0, salePrice: 80_000 }],
    ['sản phẩm vừa bị ẩn', { product: { isActive: false, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'TUBU' } }],
    ['sản phẩm chưa/không còn được duyệt', { product: { isActive: true, approvalStatus: 'PENDING_REVIEW', storefrontId: null, fulfilment: 'TUBU' } }],
    ['sản phẩm vừa chuyển sang gian hàng đối tác', { product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: 'st1', fulfilment: 'TUBU' } }],
    ['sản phẩm do đối tác tự giao', { product: { isActive: true, approvalStatus: 'APPROVED', storefrontId: null, fulfilment: 'MERCHANT' } }],
  ])('đọc lại dưới khoá: %s → từ chối cả đợt, không tạo đợt, không báo giá đổi', async (_why, over) => {
    const { svc, tx } = setup({ variations: [VAR('v1', over)] });
    const before = cardPriceEpoch();
    await expect(svc.createSaleWithItems('adm', soon(), [{ variationId: 'v1', flashPrice: 80_000, quota: 10 }])).rejects.toThrow('không còn bán');
    expect(tx.flashSale.create).not.toHaveBeenCalled();
    expect(tx.flashSaleItem.createMany).not.toHaveBeenCalled();
    expect(cardPriceEpoch()).toBe(before);
  });

  it('báo giá thẻ đổi đúng một lần sau khi commit', async () => {
    const { svc } = setup();
    const before = cardPriceEpoch();
    await svc.createSaleWithItems('adm', soon(), [{ variationId: 'v1', flashPrice: 80_000, quota: 10 }]);
    expect(cardPriceEpoch()).toBe(before + 1);
  });

  it('hai tab áp cùng lúc: dòng của đợt bên kia đã commit → cả đợt bị từ chối, không ghi dòng nào, không báo giá đổi', async () => {
    const { svc, tx } = setup({ clash: true });
    const before = cardPriceEpoch();
    await expect(svc.createSaleWithItems('adm', soon(), [{ variationId: 'v1', flashPrice: 80_000, quota: 10 }])).rejects.toThrow('đã có trong đợt flash khác');
    expect(tx.flashSaleItem.createMany).not.toHaveBeenCalled();
    expect(cardPriceEpoch()).toBe(before);
  });

  it('luật từng dòng giống addItem, chạy lại trên giá/tồn đọc TRONG giao dịch sau khoá: giá flash không thấp hơn giá bán, vượt tồn kho, hay giảm quá trần trên giá mới → 400, không tạo đợt', async () => {
    const a = setup({ variations: [VAR('v1', { retailPrice: 80_000 })] });
    await expect(a.svc.createSaleWithItems('adm', soon(), [{ variationId: 'v1', flashPrice: 80_000, quota: 1 }])).rejects.toThrow('thấp hơn giá đang bán');
    expect(a.tx.flashSale.create).not.toHaveBeenCalled();
    const b = setup({ variations: [VAR('v1', { stock: 3 })] });
    await expect(b.svc.createSaleWithItems('adm', soon(), [{ variationId: 'v1', flashPrice: 50_000, quota: 4 }])).rejects.toThrow('vượt tồn kho');
    expect(b.tx.flashSale.create).not.toHaveBeenCalled();
    // Pancake vừa đẩy giá lên 400.000đ trong lúc đợi khoá: 80.000đ (kế hoạch giảm 20% trên 100.000đ) nay là giảm 80%, quá trần 90%? dùng trần cấu hình 50%.
    const c = setup({ variations: [VAR('v1', { retailPrice: 400_000 })], cfg: { 'flashsale.max_discount_pct': 0.5 } });
    await expect(c.svc.createSaleWithItems('adm', soon(), [{ variationId: 'v1', flashPrice: 80_000, quota: 1 }])).rejects.toThrow('giảm quá 50%');
    expect(c.tx.flashSaleItem.createMany).not.toHaveBeenCalled();
  });

  it('đầu vào sai: không có dòng, trùng phân loại, khung giờ sai → 400, không mở giao dịch; phân loại không tồn tại → 400, không tạo đợt', async () => {
    const s = setup({ variations: [VAR('v1')] });
    await expect(s.svc.createSaleWithItems('adm', soon(), [])).rejects.toThrow('Không có dòng nào');
    await expect(s.svc.createSaleWithItems('adm', soon(), [{ variationId: 'v1', flashPrice: 1, quota: 1 }, { variationId: 'v1', flashPrice: 1, quota: 1 }])).rejects.toThrow('hai lần');
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
    await expect(s.svc.createSaleWithItems('adm', soon(), [{ variationId: 'zz', flashPrice: 1, quota: 1 }])).rejects.toThrow('không tồn tại');
    expect(s.tx.flashSale.create).not.toHaveBeenCalled();
    const bad = { title: 'x', startAt: new Date(Date.now() + 3 * 3_600_000).toISOString(), endAt: new Date(Date.now() + 3_600_000).toISOString() };
    await expect(s.svc.createSaleWithItems('adm', bad, [{ variationId: 'v1', flashPrice: 80_000, quota: 1 }])).rejects.toBeDefined();
    expect(s.tx.flashSale.create).not.toHaveBeenCalled();
  });

  it('việc trong giao dịch (audit) ném lỗi → cả đợt quay lại, lỗi lan ra, không báo giá đổi; nhận đúng giá trị thực ghi (suất mỗi khách)', async () => {
    const { svc } = setup({ cfg: { 'flashsale.default_per_user_limit': 4 } });
    const seen: unknown[] = [];
    const before = cardPriceEpoch();
    await expect(
      svc.createSaleWithItems('adm', soon(), [{ variationId: 'v1', flashPrice: 80_000, quota: 10 }], async (_tx, sale, effective) => {
        seen.push(sale.id, effective);
        throw new Error('audit hỏng');
      }),
    ).rejects.toThrow('audit hỏng');
    expect(seen).toEqual(['sale-1', [{ variationId: 'v1', flashPrice: 80_000, quota: 10, perUserLimit: 4 }]]);
    expect(cardPriceEpoch()).toBe(before);
  });

  it('500 dòng: một lần đọc phân loại, MỘT giao dịch, MỘT createMany (số truy vấn không tăng theo số dòng)', async () => {
    const ids = Array.from({ length: 500 }, (_, i) => `v${i}`);
    const { svc, prisma, tx } = setup();
    await svc.createSaleWithItems('adm', soon(), ids.map((variationId) => ({ variationId, flashPrice: 80_000, quota: 10 })));
    expect(tx.variation.findMany.mock.calls).toHaveLength(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.flashSaleItem.createMany).toHaveBeenCalledTimes(1);
    expect(tx.flashSaleItem.findFirst).toHaveBeenCalledTimes(1);
    const rows = (tx.flashSaleItem.createMany.mock.calls[0] as unknown as [{ data: unknown[] }])[0].data;
    expect(rows).toHaveLength(500);
  });
});


describe('FlashSaleService.notifyStartedFlashSales: gộp theo (khách, khung) sau cờ (W270, mặc định TẮT)', () => {
  const now = new Date('2026-07-05T10:00:00Z');
  const sale = { isActive: true, startAt: new Date('2026-07-05T09:00:00Z'), endAt: new Date('2026-07-05T12:00:00Z') };
  const row = (id: string, userId: string, flashSaleId: string, name: string, slug: string | null = null) => ({
    id, userId, notifiedAt: null,
    item: { flashSaleId, flashSale: sale, variation: { product: { name, slug } } },
  });
  const groupConfig = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'notify.flash_starting_group_enabled' ? true : fb) as T } as unknown as SystemConfigService;

  function setup(rows: ReturnType<typeof row>[], cfg: SystemConfigService) {
    const findMany = jest.fn(async (args: { where: { userId?: string; id?: { gt: string } | { in: string[] }; notifiedAt?: unknown; item?: { flashSaleId: string } } }) => {
      if (args.where.userId) return rows.filter((r) => r.userId === args.where.userId && r.item.flashSaleId === args.where.item?.flashSaleId && r.notifiedAt === null);
      const w = args.where.id;
      if (w && 'in' in w) return rows.filter((r) => w.in.includes(r.id));
      const after = (w as { gt: string } | undefined)?.gt;
      return rows.filter((r) => !after || r.id > after);
    });
    const updateMany = jest.fn().mockImplementation(async (args: { where: { id?: string | { in: string[] } } }) => ({ count: typeof args.where.id === 'string' ? 1 : (args.where.id?.in.length ?? 0) }));
    const notify = jest.fn().mockResolvedValue(undefined);
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    return { svc: new FlashSaleService(prisma, cfg, { notify } as unknown as NotificationsService, lifecycle), notify, updateMany, findMany };
  }

  const three = [row('r1', 'u1', 's12', 'Dầu gội A', 'dau-goi-a'), row('r2', 'u1', 's12', 'Sữa tắm B', 'sua-tam-b'), row('r3', 'u1', 's12', 'Kem C')];

  it('cờ tắt (mặc định): mỗi món một tin như trước', async () => {
    const { svc, notify } = setup(three, config);
    await svc.notifyStartedFlashSales(now);
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it('cờ bật: 3 món của cùng khách và khung → MỘT tin "<món đầu> và 2 món khác", slug món đầu, claim cả nhóm một câu', async () => {
    const { svc, notify, updateMany } = setup(three, groupConfig);
    await svc.notifyStartedFlashSales(now);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('u1', 'FLASH_STARTING', { product: 'Dầu gội A và 2 món khác', product_slug: 'dau-goi-a' });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ['r1', 'r2', 'r3'] }, notifiedAt: null }, data: { notifiedAt: now } });
  });

  it('cờ bật: khách một món nhận tin y như cũ; hai khách khác nhau mỗi người một tin; hai khung khác nhau hai tin', async () => {
    const rows = [row('r1', 'u1', 's12', 'Dầu gội A', 'dau-goi-a'), row('r2', 'u2', 's12', 'Sữa tắm B'), row('r3', 'u3', 's12', 'Kem C'), row('r4', 'u3', 's20', 'Mặt nạ D')];
    const { svc, notify } = setup(rows, groupConfig);
    await svc.notifyStartedFlashSales(now);
    expect(notify).toHaveBeenCalledWith('u1', 'FLASH_STARTING', { product: 'Dầu gội A', product_slug: 'dau-goi-a' });
    expect(notify).toHaveBeenCalledWith('u2', 'FLASH_STARTING', { product: 'Sữa tắm B' });
    expect(notify.mock.calls.filter((c) => c[0] === 'u3')).toHaveLength(2);
    expect(notify).toHaveBeenCalledWith('u3', 'FLASH_STARTING', { product: 'Kem C' });
    expect(notify).toHaveBeenCalledWith('u3', 'FLASH_STARTING', { product: 'Mặt nạ D' });
  });

  it('cờ bật: truy vấn gom nhóm khoá theo khách, đúng khung (flashSaleId), chưa báo và chỉ món còn bán', async () => {
    const { svc, findMany } = setup(three, groupConfig);
    await svc.notifyStartedFlashSales(now);
    const grouped = findMany.mock.calls.map((c) => c[0]).find((a) => a.where.userId);
    expect(grouped?.where).toMatchObject({ userId: 'u1', notifiedAt: null, item: { flashSaleId: 's12' } });
  });

  it('cờ bật, lượt khác đã báo một phần nhóm: tin nêu đúng các món vừa claim, lỗi gửi chỉ trả cờ đúng các dòng đó', async () => {
    const { svc, notify, updateMany } = setup(three, groupConfig);
    // r1 đã bị lượt khác claim: lượt này claim r2, r3 (count 2); đọc lại theo notifiedAt = now chỉ thấy r2, r3.
    updateMany.mockImplementation(async (args: { where: { id?: { in: string[] } | string } }) => ({ count: typeof args.where.id === 'object' && args.where.id.in.length === 3 ? 2 : 0 }));
    const findManyMock = (svc as unknown as { prisma: { flashSaleReminder: { findMany: jest.Mock } } }).prisma.flashSaleReminder.findMany;
    const base = findManyMock.getMockImplementation()!;
    findManyMock.mockImplementation(async (args: { where: { notifiedAt?: unknown; id?: { in: string[] } } }) => {
      if (args.where.notifiedAt === now) return three.filter((r) => r.id !== 'r1');
      return base(args as never);
    });
    notify.mockRejectedValueOnce(new Error('ZNS timeout'));
    await svc.notifyStartedFlashSales(now);
    expect(notify).toHaveBeenCalledWith('u1', 'FLASH_STARTING', { product: 'Sữa tắm B và 1 món khác', product_slug: 'sua-tam-b' });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ['r2', 'r3'] }, notifiedAt: now }, data: { notifiedAt: null } });
  });

  it('cờ bật, gửi lỗi: trả cờ cả nhóm về null để lượt sau thử lại', async () => {
    const { svc, notify, updateMany } = setup(three, groupConfig);
    notify.mockRejectedValueOnce(new Error('ZNS timeout'));
    await svc.notifyStartedFlashSales(now);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ['r1', 'r2', 'r3'] }, notifiedAt: now }, data: { notifiedAt: null } });
  });

  it('cờ bật, lượt khác đã claim hết (count 0): không gửi', async () => {
    const { svc, notify, updateMany } = setup(three, groupConfig);
    updateMany.mockResolvedValue({ count: 0 });
    await svc.notifyStartedFlashSales(now);
    expect(notify).not.toHaveBeenCalled();
  });
});


describe('FlashSaleService.notifyStartedFlashes: lỗi khi TRẢ cờ nhắc phải để lại dấu vết (P-T-289 A5)', () => {
  const now = new Date('2026-07-05T10:00:00Z');
  const sale = { isActive: true, startAt: new Date('2026-07-05T09:00:00Z'), endAt: new Date('2026-07-05T12:00:00Z') };
  const row = (id: string, userId: string) => ({
    id, userId, notifiedAt: null,
    item: { flashSaleId: 's12', flashSale: sale, variation: { product: { name: 'Dầu gội A', slug: 'dau-goi-a' } } },
  });
  let logError: jest.SpyInstance;
  beforeEach(() => {
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  function build(rows: ReturnType<typeof row>[], cfg: SystemConfigService, releaseError: Error = new Error('db chết lúc trả cờ')) {
    const findMany = jest.fn(async (args: { where: { userId?: string; id?: { gt: string } | { in: string[] } } }) => {
      if (args.where.userId) return rows.filter((r) => r.userId === args.where.userId);
      const w = args.where.id;
      if (w && 'in' in w) return rows.filter((r) => w.in.includes(r.id));
      const after = (w as { gt: string } | undefined)?.gt;
      return rows.filter((r) => !after || r.id > after);
    });
    // Claim thành công, nhưng lần trả cờ (data.notifiedAt = null) thì DB lỗi.
    const updateMany = jest.fn(async (args: { where: { id?: string | { in: string[] } }; data: { notifiedAt: Date | null } }) => {
      if (args.data.notifiedAt === null) throw releaseError;
      return { count: typeof args.where.id === 'string' ? 1 : (args.where.id?.in.length ?? 0) };
    });
    const notify = jest.fn().mockRejectedValue(new Error('ZNS timeout'));
    const prisma = { flashSaleReminder: { findMany, updateMany } } as any;
    return new FlashSaleService(prisma, cfg, { notify } as unknown as NotificationsService, lifecycle);
  }

  const logged = () => logError.mock.calls.map((c) => String(c[0])).join('\n');

  it('gửi lỗi rồi trả cờ cũng lỗi (một nhắc): không throw, log nêu id nhắc và lỗi DB', async () => {
    await expect(build([row('r1', 'u1')], config).notifyStartedFlashSales(now)).resolves.not.toThrow();
    expect(logged()).toContain('Trả cờ nhắc giờ vàng lỗi (reminder=r1)');
    expect(logged()).toContain('db chết lúc trả cờ');
  });

  it('lỗi trả cờ là lỗi Prisma mang SĐT trong message (một nhắc và gộp): log không chứa SĐT', async () => {
    const leak = new Prisma.PrismaClientKnownRequestError('Raw query failed. DETAIL: Key (phone)=(0912345678) already exists.', { code: 'P2010', clientVersion: 'test', meta: { modelName: 'FlashSaleReminder' } });
    await build([row('r1', 'u1')], config, leak).notifyStartedFlashSales(now);
    const groupConfig = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'notify.flash_starting_group_enabled' ? true : fb) as T } as unknown as SystemConfigService;
    await build([row('r1', 'u1'), row('r2', 'u1')], groupConfig, leak).notifyStartedFlashSales(now);
    expect(logged()).not.toContain('0912345678');
    expect(logged()).toContain('P2010');
    expect(logged()).toContain('Trả cờ nhắc giờ vàng lỗi (reminder=r1)');
    expect(logged()).toContain('Trả cờ nhắc giờ vàng gộp lỗi (user=u1, 2 nhắc)');
  });

  it('gộp theo khách (cờ bật): gửi lỗi rồi trả cờ lỗi: log nêu user và số nhắc', async () => {
    const groupConfig = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'notify.flash_starting_group_enabled' ? true : fb) as T } as unknown as SystemConfigService;
    await expect(build([row('r1', 'u1'), row('r2', 'u1')], groupConfig).notifyStartedFlashSales(now)).resolves.not.toThrow();
    expect(logged()).toContain('Trả cờ nhắc giờ vàng gộp lỗi (user=u1, 2 nhắc)');
    expect(logged()).toContain('db chết lúc trả cờ');
  });
});
