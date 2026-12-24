import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { PUBLIC_PRODUCT_WHERE } from './public-product';
import { CatalogService } from './catalog.service';
import { ZONE_CUTOFF_KEY, ZONE_JSON_RULES, ZONES_ENABLED_KEY, ZONE_STOREFRONTS_KEY, zoneCardsOf, zoneExclusionWhere, zoneStorefrontIds } from './zone-storefronts';

const ZONES = { food: 'sf_food', gifts: 'sf_gifts' };

describe('shipping.zone_days_off: luật ghi', () => {
  const problem = ZONE_JSON_RULES['shipping.zone_days_off']!;
  const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

  it('nhận giá trị mặc định, một khu, Chủ nhật hằng tuần kèm ngày lễ', () => {
    for (const v of [{}, { food: { dates: [], weekdays: [] }, flower: { dates: [], weekdays: [] } }, { food: { dates: ['2027-01-01'], weekdays: [0] } }, { flower: { dates: ['2027-01-01'] } }]) expect(problem(v)).toBeNull();
  });

  it('từ chối sai dạng, khoá lạ, ngày không có thật, thứ ngoài 0–6, nghỉ cả tuần', () => {
    for (const v of [null, 'x', [], { gifts: {} }, { food: [] }, { food: { date: ['2027-01-01'] } }]) expect(problem(v)).toEqual(expect.any(String));
    expect(problem({ food: { dates: ['01/01/2027'] } })).toMatch('food.dates');
    expect(problem({ food: { dates: ['2027-02-30'] } })).toMatch('food.dates');
    expect(problem({ food: { dates: days('2027-01-01', 61) } })).toMatch('60');
    expect(problem({ flower: { weekdays: [7] } })).toMatch('flower.weekdays');
    expect(problem({ flower: { weekdays: ['0'] } })).toMatch('flower.weekdays');
    expect(problem({ food: { weekdays: [0, 1, 2, 3, 4, 5, 6] } })).toEqual(expect.any(String));
  });

  it('chuỗi nghỉ liền: Thực phẩm tối đa 12 ngày (ERP nhận ngày giao trong 14 ngày), tính cả thứ nghỉ nối hai đầu; Hoa tối đa 28', () => {
    // 08/02/2027 là thứ Hai; 12 ngày tới thứ Sáu 19/02.
    expect(problem({ food: { dates: days('2027-02-08', 12) } })).toBeNull();
    expect(problem({ food: { dates: days('2027-02-08', 13) } })).toMatch('12');
    expect(problem({ food: { dates: days('2027-02-08', 12), weekdays: [0] } })).toMatch('12');
    expect(problem({ flower: { dates: days('2027-02-08', 28) } })).toBeNull();
    expect(problem({ flower: { dates: days('2027-02-08', 29) } })).toMatch('28');
  });
});

function build(cfg: Record<string, unknown> | null, storefronts: Record<string, string> = { sf_food: 'sf_food', 'quà-tặng': 'sf_gifts' }) {
  const findMany = jest.fn().mockResolvedValue([]);
  const count = jest.fn().mockResolvedValue(0);
  const storefrontFindFirst = jest.fn(async ({ where }: { where: { OR: { id?: string; slug?: string }[] } }) => {
    const ref = where.OR[0]!.id!;
    const id = storefronts[ref];
    return id ? { id } : null;
  });
  const prisma = {
    product: { findMany, count, findUnique: jest.fn().mockResolvedValue(null) },
    storefront: { findFirst: storefrontFindFirst, findMany: jest.fn().mockResolvedValue([]) },
    category: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn().mockResolvedValue([[], 0]),
    $queryRaw: jest.fn().mockResolvedValue([]),
  } as unknown as PrismaService;
  const config = cfg ? ({ get: jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb)) } as unknown as SystemConfigService) : undefined;
  return { svc: new CatalogService(prisma, config), findMany, count, storefrontFindFirst };
}

/** Every `where` the list query sent to Prisma, as one comparable value. */
const wheres = (t: ReturnType<typeof build>) => JSON.stringify([...t.findMany.mock.calls, ...t.count.mock.calls].map((c) => (c[0] as { where?: unknown }).where));
const ON = { [ZONES_ENABLED_KEY]: true, [ZONE_STOREFRONTS_KEY]: ZONES };
const HIDE = { OR: [{ storefrontId: null }, { storefrontId: { notIn: ['sf_food', 'sf_gifts'] } }] };

describe('zone-storefronts (pure)', () => {
  it('đọc mã gian hàng từ {food, gifts}; chuỗi, danh sách, rỗng; giá trị hỏng đọc thành không ẩn gì', () => {
    expect(zoneStorefrontIds(ZONES).sort()).toEqual(['sf_food', 'sf_gifts']);
    expect(zoneStorefrontIds({ food: ['a', 'b'], gifts: 'a' }).sort()).toEqual(['a', 'b']);
    expect(zoneStorefrontIds({ food: '', gifts: null })).toEqual([]);
    for (const bad of [null, undefined, 'sf', 5, [], { food: 5 }, { food: 'a b' }, { gifts: ['ok', 'a;b'] }]) expect(zoneStorefrontIds(bad)).toEqual([]);
  });

  it('điều kiện loại giữ hàng không thuộc gian hàng nào (storefrontId null), bỏ gian hàng đang được lọc', () => {
    expect(zoneExclusionWhere([])).toBeNull();
    expect(zoneExclusionWhere(['a'], 'a')).toBeNull();
    expect(zoneExclusionWhere(['a', 'b'], 'a')).toEqual({ OR: [{ storefrontId: null }, { storefrontId: { notIn: ['b'] } }] });
    expect(zoneExclusionWhere(['a'])).toEqual({ OR: [{ storefrontId: null }, { storefrontId: { notIn: ['a'] } }] });
  });

  it('luật ghi: cờ phải boolean; cấu hình là đối tượng chỉ có food/gifts với mã hợp lệ', () => {
    const flag = ZONE_JSON_RULES[ZONES_ENABLED_KEY]!;
    const rule = ZONE_JSON_RULES[ZONE_STOREFRONTS_KEY]!;
    expect(flag(true)).toBeNull();
    expect(flag('true')).not.toBeNull();
    for (const ok of [{}, ZONES, { food: '' }, { food: ['a', 'b'] }]) expect(rule(ok)).toBeNull();
    for (const bad of [null, [], 'x', { drinks: 'a' }, { food: 5 }, { food: 'a b' }, { food: Array.from({ length: 21 }, (_, i) => `s${i}`) }]) expect(rule(bad)).not.toBeNull();
  });
});

describe('khu hoa (chỉ ẩn khỏi catalog chung)', () => {
  it('khoá flower được ghi, được tính vào danh sách gian hàng ẩn, nhưng KHÔNG sinh thẻ lối vào', async () => {
    expect(ZONE_JSON_RULES[ZONE_STOREFRONTS_KEY]!({ flower: 'sf_flower' })).toBeNull();
    expect(zoneStorefrontIds({ food: 'sf_food', flower: 'sf_flower' }).sort()).toEqual(['sf_flower', 'sf_food']);
    const config = { get: async (k: string) => (k === ZONES_ENABLED_KEY ? true : { flower: 'sf_flower' }) } as never;
    const loader = async (ids: string[]) => new Map(ids.map((id) => [id, `slug-${id}`]));
    expect(await zoneCardsOf(config, loader)).toEqual([]);
  });
});

describe('zones.cutoff_time (TB-84): luật ghi', () => {
  const rule = ZONE_JSON_RULES[ZONE_CUTOFF_KEY]!;
  it('nhận rỗng và HH:MM hợp lệ; từ chối còn lại', () => {
    for (const ok of ['', '00:00', '10:00', '23:59']) expect(rule(ok)).toBeNull();
    for (const bad of ['24:00', '9:00', '10:60', '10h', null, 1000, undefined, ' 10:00']) expect(rule(bad)).not.toBeNull();
  });
});

describe('CatalogService.list: gian hàng khu (TB-82)', () => {
  it('cấu hình rỗng, cờ tắt, hoặc không có SystemConfigService: truy vấn y hệt nhau và không có điều kiện khu', async () => {
    const none = build(null);
    await none.svc.list({ page: 1, limit: 10 });
    const baseline = wheres(none);
    expect(baseline).not.toContain('notIn');
    for (const cfg of [{}, { [ZONES_ENABLED_KEY]: true }, { [ZONES_ENABLED_KEY]: true, [ZONE_STOREFRONTS_KEY]: {} }, { [ZONES_ENABLED_KEY]: false, [ZONE_STOREFRONTS_KEY]: ZONES }, { [ZONES_ENABLED_KEY]: 'true', [ZONE_STOREFRONTS_KEY]: ZONES }, { [ZONES_ENABLED_KEY]: true, [ZONE_STOREFRONTS_KEY]: 'sf_food' }]) {
      const t = build(cfg);
      await t.svc.list({ page: 1, limit: 10 });
      expect(wheres(t)).toBe(baseline);
    }
  });

  it('cờ bật và có gian hàng khu: danh sách chung loại chúng, vẫn giữ hàng Tubu (storefrontId null)', async () => {
    const t = build(ON);
    await t.svc.list({ page: 1, limit: 10 });
    const where = t.findMany.mock.calls[0]![0].where as { AND?: unknown[] } & typeof PUBLIC_PRODUCT_WHERE;
    expect(where.AND).toContainEqual(HIDE);
    expect(where).toMatchObject(PUBLIC_PRODUCT_WHERE);
  });

  it('bán chạy và tìm kiếm cùng dùng điều kiện đó (home: best_seller_30d, best_seller)', async () => {
    for (const sort of ['best_seller', 'best_seller_30d'] as const) {
      const t = build(ON);
      await t.svc.list({ page: 1, limit: 24, sort });
      expect(wheres(t)).toContain('notIn');
    }
  });

  it('tra theo slug (dải "Đã xem gần đây"): khu đã mở công khai thì món khu vẫn trả về như trang sản phẩm, không bị ẩn như danh sách chung', async () => {
    const t = build({ ...ON, [ZONE_STOREFRONTS_KEY]: { ...ZONES, flower: 'sf_flower' }, 'zones.food_enabled': true, 'zones.flower_enabled': true });
    await t.svc.list({ page: 1, limit: 20, slugs: 'rau,bo-hong,binh-tre' });
    expect(wheres(t)).not.toContain('sf_food');
    expect(wheres(t)).not.toContain('sf_flower');
  });

  it('tra theo slug: khu đang đóng công khai vẫn bị loại (trang sản phẩm của nó trả 404), khu mở thì không', async () => {
    const t = build({ ...ON, [ZONE_STOREFRONTS_KEY]: { ...ZONES, flower: 'sf_flower' }, 'zones.food_enabled': true });
    await t.svc.list({ page: 1, limit: 20, slugs: 'rau,bo-hong' });
    expect(wheres(t)).toContain('sf_flower');
    expect(wheres(t)).not.toContain('sf_food');
  });

  it('lọc đúng một gian hàng khu: ra hàng của gian hàng đó, gian hàng khu còn lại vẫn bị ẩn', async () => {
    const t = build(ON);
    await t.svc.list({ page: 1, limit: 10, storefront: 'sf_food' });
    const where = t.findMany.mock.calls[0]![0].where as { storefrontId?: unknown; AND?: unknown[] };
    expect(where.storefrontId).toBe('sf_food');
    expect(where.AND).toContainEqual({ OR: [{ storefrontId: null }, { storefrontId: { notIn: ['sf_gifts'] } }] });
    expect(JSON.stringify(where.AND)).not.toContain('sf_food');
  });

  it('lọc bằng slug: tra ra id rồi lọc như trên', async () => {
    const t = build(ON, { 'quà-tặng': 'sf_gifts' });
    await t.svc.list({ page: 1, limit: 10, storefront: 'quà-tặng' });
    expect((t.findMany.mock.calls[0]![0].where as { storefrontId?: unknown }).storefrontId).toBe('sf_gifts');
  });

  it('lọc gian hàng không phải khu, cấu hình rỗng: chỉ lọc theo gian hàng, không thêm điều kiện khu', async () => {
    const t = build({}, { sf_other: 'sf_other' });
    await t.svc.list({ page: 1, limit: 10, storefront: 'sf_other' });
    const where = t.findMany.mock.calls[0]![0].where as { storefrontId?: unknown; AND?: unknown[] };
    expect(where.storefrontId).toBe('sf_other');
    expect(JSON.stringify(where)).not.toContain('notIn');
  });

  it('gian hàng lạ: danh sách rỗng, không rơi về cả catalog', async () => {
    const t = build(ON, {});
    await t.svc.list({ page: 1, limit: 10, storefront: 'khong-co' });
    expect((t.findMany.mock.calls[0]![0].where as { storefrontId?: unknown }).storefrontId).toEqual({ in: [] });
  });

  it('không có tham số storefront thì không tra gian hàng (không thêm truy vấn)', async () => {
    const t = build({ ...ON, 'zones.flower_enabled': true });
    await t.svc.list({ page: 1, limit: 10 });
    expect(t.storefrontFindFirst).not.toHaveBeenCalled();
  });
});
