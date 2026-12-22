import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { CatalogService } from './catalog.service';
import { ZONES_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY, ZONE_STOREFRONTS_KEY } from './zone-storefronts';

const ZONES = { food: 'sf_food', gifts: 'sf_gifts' };
const ON = { [ZONES_ENABLED_KEY]: true, [ZONE_STOREFRONTS_KEY]: ZONES };
const HIDE = { OR: [{ storefrontId: null }, { storefrontId: { notIn: ['sf_food', 'sf_gifts'] } }] };

function build(cfg: Record<string, unknown> | null) {
  const findMany = jest.fn().mockResolvedValue([]);
  const groupBy = jest.fn().mockResolvedValue([]);
  const prisma = {
    product: { findMany, groupBy, count: jest.fn().mockResolvedValue(0) },
    category: { findMany: jest.fn().mockResolvedValue([]) },
    brand: { findMany: jest.fn().mockResolvedValue([]) },
    brandFollow: { findMany: jest.fn().mockResolvedValue([{ brandId: 'b1' }]) },
    orderItem: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'p1' }]),
  } as unknown as PrismaService;
  const config = cfg ? ({ get: jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb)) } as unknown as SystemConfigService) : undefined;
  return { svc: new CatalogService(prisma, config), findMany, groupBy };
}

const hasHide = (calls: unknown[][]) => calls.some((c) => JSON.stringify(c[0]).includes(JSON.stringify(HIDE)));
const OFF_CASES = [null, {}, { [ZONES_ENABLED_KEY]: true }, { [ZONES_ENABLED_KEY]: false, [ZONE_STOREFRONTS_KEY]: ZONES }];

describe('gian hàng khu: gợi ý tìm kiếm, facets, đếm danh mục/thương hiệu, getForYou (W360b)', () => {
  it('suggest: cờ bật thì loại gian hàng khu; cờ tắt/cấu hình rỗng thì truy vấn y cũ', async () => {
    const on = build(ON);
    await on.svc.suggest('nuoc rua');
    expect(on.findMany.mock.calls[0]![0].where.AND).toEqual([{ id: { in: ['p1'] } }, HIDE]);
    for (const cfg of OFF_CASES) {
      const t = build(cfg);
      await t.svc.suggest('nuoc rua');
      expect(t.findMany.mock.calls[0]![0].where).toEqual({ isActive: true, approvalStatus: 'APPROVED', AND: [{ id: { in: ['p1'] } }] });
    }
  });

  it('generalShelfWhere: cờ bật thì trả điều kiện loại gian hàng khu, còn lại là điều kiện rỗng', async () => {
    expect(await build(ON).svc.generalShelfWhere()).toEqual(HIDE);
    for (const cfg of OFF_CASES) expect(await build(cfg).svc.generalShelfWhere()).toEqual({});
  });

  it('suggest: tìm lỗi rơi về contains vẫn kèm điều kiện khu', async () => {
    const t = build(ON);
    (t.svc as unknown as { prisma: { $queryRaw: jest.Mock } }).prisma.$queryRaw.mockRejectedValue(new Error('x'));
    await t.svc.suggest('nuoc rua');
    expect(hasHide(t.findMany.mock.calls)).toBe(true);
  });

  it('facets: chỉ đếm sản phẩm ngoài gian hàng khu; khoá cache tách theo cấu hình', async () => {
    const t = build(ON);
    await t.svc.facets();
    expect(hasHide(t.findMany.mock.calls)).toBe(true);
    const off = build(null);
    await off.svc.facets();
    expect(JSON.stringify(off.findMany.mock.calls)).not.toContain('notIn');
  });

  it('facets: đổi cấu hình trong 60 giây không dùng lại chỉ mục cũ', async () => {
    const cfg: Record<string, unknown> = { ...ON };
    const t = build(cfg);
    await t.svc.facets();
    cfg[ZONES_ENABLED_KEY] = false;
    await t.svc.facets();
    expect(t.findMany).toHaveBeenCalledTimes(2);
    expect(hasHide([t.findMany.mock.calls[0]!])).toBe(true);
    expect(hasHide([t.findMany.mock.calls[1]!])).toBe(false);
  });

  it('danh mục: số đếm loại gian hàng khu; cờ tắt thì where y cũ', async () => {
    const on = build(ON);
    await on.svc.categories();
    expect(hasHide(on.findMany.mock.calls)).toBe(true);
    for (const cfg of OFF_CASES) {
      const t = build(cfg);
      await t.svc.categories();
      expect(JSON.stringify(t.findMany.mock.calls)).not.toContain('notIn');
    }
  });

  it('thương hiệu: groupBy và đếm nhãn suy từ tên đều loại gian hàng khu', async () => {
    const on = build(ON);
    on.groupBy.mockResolvedValue([{ brand: 'Tubu Tree', _count: { _all: 2 } }]);
    const idx = (id: string) => ({ id, name: id, brand: 'Tubu Tree', slug: id, categoryIds: [], mssEnrichment: null });
    on.findMany.mockImplementation(async (a: { select: Record<string, unknown> }) => (Object.keys(a.select).length === 1 ? [{ id: 'a' }] : [idx('a'), idx('b')]));
    const out = (await on.svc.brands()) as { count: number }[];
    expect(hasHide(on.groupBy.mock.calls)).toBe(true);
    expect(out.reduce((n: number, b: { count: number }) => n + b.count, 0)).toBe(1);
    for (const cfg of OFF_CASES) {
      const t = build(cfg);
      await t.svc.brands();
      expect(JSON.stringify(t.groupBy.mock.calls)).not.toContain('notIn');
    }
  });

  it('getForYou: nhánh theo lịch sử/nhãn theo dõi và nhánh isFeatured đều loại gian hàng khu', async () => {
    const on = build(ON);
    await on.svc.getForYou('u1', { hasOrders: false });
    const wheres = on.findMany.mock.calls.map((c) => JSON.stringify(c[0].where));
    expect(wheres.filter((w) => w.includes('notIn')).length).toBe(2);
    expect(wheres.some((w) => w.includes('isFeatured') && w.includes('notIn'))).toBe(true);
    const off = build(null);
    await off.svc.getForYou('u1', { hasOrders: false });
    expect(JSON.stringify(off.findMany.mock.calls)).not.toContain('notIn');
  });
});

describe('gian hàng hoa: ẩn khỏi catalog chung khi zones.flower_enabled chưa bật', () => {
  const FLOWER_HIDE = { OR: [{ storefrontId: null }, { storefrontId: { notIn: ['sf_flower'] } }] };
  const withFlower = (cfg: Record<string, unknown> | null) => {
    const t = build(cfg);
    const prisma = (t.svc as unknown as { prisma: { storefront: { findFirst: jest.Mock } } }).prisma;
    prisma.storefront = { findFirst: jest.fn().mockResolvedValue({ id: 'sf_flower' }) };
    return { ...t, findFirst: prisma.storefront.findFirst };
  };

  it('cờ hoa tắt/thiếu: suggest loại gian hàng hoa dù zones.enabled tắt', async () => {
    for (const cfg of [{}, { [ZONE_FLOWER_ENABLED_KEY]: false }, { [ZONE_FLOWER_ENABLED_KEY]: 'true' }]) {
      const t = withFlower(cfg);
      await t.svc.suggest('hoa hong');
      expect(t.findMany.mock.calls[0]![0].where.AND).toEqual([{ id: { in: ['p1'] } }, FLOWER_HIDE]);
    }
  });

  it('cờ hoa bật: không hỏi DB, không ẩn gì', async () => {
    const t = withFlower({ [ZONE_FLOWER_ENABLED_KEY]: true });
    await t.svc.suggest('hoa hong');
    expect(t.findFirst).not.toHaveBeenCalled();
    expect(JSON.stringify(t.findMany.mock.calls)).not.toContain('notIn');
  });

  it('cờ hoa tắt + khu food bật: ẩn cả hai gian hàng', async () => {
    const t = withFlower(ON);
    await t.svc.suggest('hoa hong');
    expect(t.findMany.mock.calls[0]![0].where.AND).toEqual([{ id: { in: ['p1'] } }, { OR: [{ storefrontId: null }, { storefrontId: { notIn: ['sf_food', 'sf_gifts', 'sf_flower'] } }] }]);
  });

  it('lọc đúng gian hàng hoa khi cờ tắt: vẫn ẩn (Mini/vãng lai không có ô người nhận)', async () => {
    const t = withFlower({});
    t.findFirst.mockResolvedValue({ id: 'sf_flower' });
    await t.svc.list({ page: 1, limit: 10, storefront: 'la-vie-est-belle' } as never);
    expect(JSON.stringify(t.findMany.mock.calls)).toContain(JSON.stringify(FLOWER_HIDE));
  });

  it('chưa có gian hàng hoa hoặc đọc lỗi: không ẩn, không ném lỗi', async () => {
    const t = withFlower({});
    t.findFirst.mockRejectedValue(new Error('db'));
    await expect(t.svc.suggest('hoa hong')).resolves.toBeDefined();
    t.findFirst.mockResolvedValue(null);
    await t.svc.suggest('hoa hong');
    expect(JSON.stringify(t.findMany.mock.calls)).not.toContain('notIn');
  });
});

describe('gian hàng hoa: nhớ id 60 giây', () => {
  it('hai lần suggest liền chỉ tra gian hàng hoa một lần', async () => {
    const t = build({});
    const prisma = (t.svc as unknown as { prisma: { storefront: { findFirst: jest.Mock } } }).prisma;
    prisma.storefront = { findFirst: jest.fn().mockResolvedValue({ id: 'sf_flower' }) };
    await t.svc.suggest('hoa hong');
    await t.svc.suggest('hoa hong');
    expect(prisma.storefront.findFirst).toHaveBeenCalledTimes(1);
  });
});
