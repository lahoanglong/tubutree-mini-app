import { FLOWER_STOREFRONT_SLUG } from '@tubutree/shared-types';
import { DISCOVER_SEARCH_FLAG } from './cross-zone-discover';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { runInClientChannel } from '../../common/client-channel';
import { CatalogService } from './catalog.service';
import { foldVietnamese } from './search-text';
import { ZONES_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY, ZONE_FOOD_ENABLED_KEY, ZONE_STOREFRONTS_KEY } from './zone-storefronts';

type Row = { id: string; storefrontId: string | null; name: string; stock: number };

/** Hàng giả: tên quyết định từ khoá nào khớp (khớp chứa, không dấu), gian hàng quyết định khu. */
const ROWS: Row[] = [
  { id: 'f1', storefrontId: 'sf_flower', name: 'Bó hoa sinh nhật hồng', stock: 0 },
  { id: 'f2', storefrontId: 'sf_flower', name: 'Hộp hoa sinh nhật', stock: 3 },
  { id: 'f3', storefrontId: 'sf_flower', name: 'Bó hoa hồng đỏ', stock: 2 },
  { id: 'd1', storefrontId: 'sf_food', name: 'Thịt heo ba rọi', stock: 5 },
  { id: 'd2', storefrontId: 'sf_food', name: 'Cá basa phi lê', stock: 5 },
  { id: 'd3', storefrontId: 'sf_food', name: 'Rau muống', stock: 5 },
  { id: 'd4', storefrontId: 'sf_food', name: 'Hoa hồng ăn được', stock: 5 },
  // "cá" gấp dấu là "ca": khớp chuỗi con "Cà rốt", nhưng không phải nguyên từ "cá".
  { id: 'd5', storefrontId: 'sf_food', name: 'Cà rốt Đà Lạt', stock: 5 },
  { id: 'd6', storefrontId: 'sf_food', name: 'Sườn nướng mật ong', stock: 5 },
  { id: 'd7', storefrontId: 'sf_food', name: 'Hộp quà Tết Chợ Deli', stock: 5 },
  { id: 't1', storefrontId: null, name: 'Hộp quà xanh Tubu', stock: 4 },
  { id: 'g1', storefrontId: 'sf_gifts', name: 'Hộp quà khu quà', stock: 4 },
];

const BASE_CFG = {
  [DISCOVER_SEARCH_FLAG]: true,
  [ZONES_ENABLED_KEY]: true,
  [ZONE_FLOWER_ENABLED_KEY]: true,
  [ZONE_FOOD_ENABLED_KEY]: true,
  [ZONE_STOREFRONTS_KEY]: { food: 'sf_food', gifts: 'sf_gifts' },
};

const listIn = (json: string, field: string) => json.match(new RegExp(`"${field}":\\{"in":\\[([^\\]]*)\\]`))?.[1]?.replace(/"/g, '').split(',');

function build(cfg: Record<string, unknown>, opts: { failTerm?: string; rows?: Row[] } = {}) {
  const catalogRows = opts.rows ?? ROWS;
  const active = { now: 0, max: 0 };
  const queryRaw = jest.fn(async (sql: Prisma.Sql) => {
    active.now++;
    active.max = Math.max(active.max, active.now);
    await new Promise((r) => setTimeout(r, 1));
    active.now--;
    // textMatchSql: mỗi từ đã gấp dấu là một mẫu LIKE `%từ%` (nối AND); mẫu xếp hạng cả cụm nối từ bằng `_` nên bỏ qua.
    const words = [...new Set(sql.values.filter((v): v is string => typeof v === 'string' && /^%[^%_]+%$/.test(v)).map((v) => v.replace(/%/g, '')))];
    if (opts.failTerm && words.join(' ') === foldVietnamese(opts.failTerm)) throw new Error('db down');
    return catalogRows.filter((r) => words.every((w) => foldVietnamese(r.name).includes(w))).map((r) => ({ id: r.id }));
  });
  // Giả `findMany` đọc điều kiện thật: lọc theo `id in`, `storefrontId in`, và giữ điều kiện để test soi (công khai, kênh Mini).
  const findMany = jest.fn(async (args: { where: unknown }) => {
    const json = JSON.stringify(args.where);
    const ids = listIn(json, 'id');
    const sfs = listIn(json, 'storefrontId');
    return catalogRows.filter((r) => (!ids || ids.includes(r.id)) && (!sfs || (r.storefrontId !== null && sfs.includes(r.storefrontId)))).map((r) => ({
      id: r.id,
      storefrontId: r.storefrontId,
      name: r.name,
    }));
  });
  const prisma = {
    product: { findMany },
    storefront: {
      // Gian hàng Thực phẩm khai trong cấu hình đã bị gỡ: vẫn là hàng của khu, nhưng không có slug "Xem tất cả".
      findMany: jest.fn(async () => [
        { id: 'sf_flower', slug: FLOWER_STOREFRONT_SLUG, isPublished: true, takenDownAt: null },
        { id: 'sf_food', slug: 'food-old', isPublished: true, takenDownAt: new Date('2026-12-01T00:00:00Z') },
      ]),
      findFirst: jest.fn(async () => ({ id: 'sf_flower' })),
    },
    $queryRaw: queryRaw,
  } as unknown as PrismaService;
  const get = jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb));
  const svc = new CatalogService(prisma, { get } as unknown as SystemConfigService);
  // Thẻ giả cùng thứ tự đầu vào: `toCards` thật đọc nhiều bảng phụ (ảnh, gian hàng, nhãn) đã có spec riêng.
  const toCards = jest
    .spyOn(svc as unknown as { toCards: (rows: { id: string }[]) => Promise<unknown[]> }, 'toCards')
    .mockImplementation(async (rows) => rows.map((r) => ({ id: r.id, inStock: (catalogRows.find((x) => x.id === r.id)?.stock ?? 0) > 0 })));
  return { svc, queryRaw, findMany, toCards, active, cfg };
}

const railIds = (out: { rails: { zone: string; items: unknown[] }[] }) => out.rails.map((r) => [r.zone, (r.items as { id: string }[]).map((c) => c.id)]);

describe('CatalogService.discover: tìm theo nhu cầu liên khu', () => {
  it('từ ngắn chỉ trùng chuỗi con ("trà" trong "Tràn", "Astral") không dựng kệ Hoa; trọn từ thì vẫn có kệ', async () => {
    const rows: Row[] = [
      { id: 'x1', storefrontId: 'sf_flower', name: 'Bó hoa Tràn Đầy', stock: 3 },
      { id: 'x2', storefrontId: 'sf_flower', name: 'Hộp hoa Astral', stock: 3 },
      { id: 'x3', storefrontId: 'sf_food', name: 'Trà gạo lứt', stock: 3 },
    ];
    for (const q of ['trà', 'tra']) expect(railIds(await build(BASE_CFG, { rows }).svc.discover(q))).toEqual([['food', ['x3']]]);
  });

  it('cờ catalog.discover_search_enabled chưa là boolean true: rỗng, không đọc DB', async () => {
    for (const flag of [undefined, false, 'true', 1]) {
      const t = build({ ...BASE_CFG, [DISCOVER_SEARCH_FLAG]: flag });
      await expect(t.svc.discover('quà sinh nhật')).resolves.toEqual({ intent: null, rails: [] });
      expect(t.queryRaw).not.toHaveBeenCalled();
      expect(t.findMany).not.toHaveBeenCalled();
    }
  });

  it('"quà sinh nhật": kệ Hoa (còn hàng trước) rồi Hộp quà xanh; hàng khu quà đang ẩn và hàng thực phẩm không lọt', async () => {
    const out = await build(BASE_CFG).svc.discover('quà sinh nhật');
    expect(out.intent).toBe('birthday');
    expect(railIds(out)).toEqual([
      // Xen kẽ từ khoá: f1 ("hoa sinh nhật"), f3 ("bó hoa"), f2 ("hộp hoa"); rồi đẩy f1 hết hàng xuống cuối.
      ['flower', ['f3', 'f2', 'f1']],
      ['gift', ['t1']],
    ]);
    // "Xem tất cả" của Mini: gian hàng Hoa theo slug cố định; kệ Hộp quà xanh không có gian hàng.
    expect(out.rails.map((r) => r.storefrontSlug)).toEqual([FLOWER_STOREFRONT_SLUG, null]);
  });

  it('"bữa tối nhanh": một kệ Thực phẩm xen kẽ thịt, cá, rau; "cá" không kéo "Cà rốt" vào (khớp nguyên từ giữ dấu)', async () => {
    const out = await build(BASE_CFG).svc.discover('bữa tối nhanh');
    expect(out.intent).toBe('quick_dinner');
    expect(railIds(out)).toEqual([['food', ['d1', 'd2', 'd3']]]);
    expect(out.rails[0]!.storefrontSlug).toBeNull();
  });

  it('nhu cầu không nuốt tên món: "sườn nướng" (nhu cầu tiệc) vẫn ra đúng món sườn nướng của khu Thực phẩm, đứng đầu', async () => {
    const out = await build(BASE_CFG).svc.discover('sườn nướng');
    expect(out.intent).toBe('party');
    expect(railIds(out)).toEqual([['food', ['d6', 'd3']]]);
  });

  it('khu Thực phẩm đang đóng: "Hộp quà Tết Chợ Deli" khớp từ khoá quà nhưng không lọt vào kệ Hộp quà xanh', async () => {
    const out = await build({ ...BASE_CFG, [ZONE_FOOD_ENABLED_KEY]: false }).svc.discover('hộp quà');
    expect(out.intent).toBe('gift');
    expect(railIds(out)[0]).toEqual(['gift', ['t1']]);
    expect(railIds(out).flatMap(([, ids]) => ids)).not.toContain('d7');
  });

  it('khu Hoa nhận ra theo slug cố định khi chưa khai trong catalog.zone_storefronts; tên món không có nhu cầu ra kệ từng khu', async () => {
    const out = await build(BASE_CFG).svc.discover('hoa hồng');
    expect(out.intent).toBeNull();
    expect(railIds(out)).toEqual([
      ['flower', ['f3', 'f1']],
      ['food', ['d4']],
    ]);
  });

  it('queryHit: chữ khách gõ có món trong khu thì true ("Xem tất cả" mang từ khoá); kệ chỉ ra từ bảng nhu cầu thì false', async () => {
    const hits = async (q: string) => (await build(BASE_CFG).svc.discover(q)).rails.map((r) => [r.zone, r.queryHit]);
    expect(await hits('hoa hồng')).toEqual([
      ['flower', true],
      ['food', true],
    ]);
    expect(await hits('sườn nướng')).toEqual([['food', true]]);
    expect(await hits('bữa tối nhanh')).toEqual([['food', false]]);
    expect(await hits('quà sinh nhật')).toEqual([
      ['flower', false],
      ['gift', false],
    ]);
  });

  it('khu đóng công khai (cờ khu tắt): không có kệ của khu đó', async () => {
    const out = await build({ ...BASE_CFG, [ZONE_FLOWER_ENABLED_KEY]: false }).svc.discover('quà sinh nhật');
    expect(railIds(out)).toEqual([['gift', ['t1']]]);
    const food = await build({ ...BASE_CFG, [ZONE_FOOD_ENABLED_KEY]: false }).svc.discover('bữa tối nhanh');
    expect(food.rails).toEqual([]);
  });

  it('một từ khoá lỗi chỉ làm kệ thiếu món, không ném lỗi ra trang tìm', async () => {
    const out = await build(BASE_CFG, { failTerm: 'thịt' }).svc.discover('bữa tối nhanh');
    expect(railIds(out)).toEqual([['food', ['d2', 'd3']]]);
  });

  it('đệm 30 giây theo từ khoá (không phân biệt hoa thường): gõ lại không truy vấn lại', async () => {
    const t = build(BASE_CFG);
    const a = await t.svc.discover('bữa tối nhanh');
    const calls = t.queryRaw.mock.calls.length;
    const b = await t.svc.discover('Bữa Tối Nhanh');
    expect(b).toBe(a);
    expect(t.queryRaw.mock.calls.length).toBe(calls);
  });

  it('thêm đuôi ngẫu nhiên không né được đệm: từ khoá của bảng nhu cầu đệm riêng, lượt sau chỉ tìm thêm đúng chữ khách gõ', async () => {
    const t = build(BASE_CFG);
    await t.svc.discover('bữa tối nhanh');
    const calls = t.queryRaw.mock.calls.length;
    await t.svc.discover('bữa tối nhanh a1');
    expect(t.queryRaw.mock.calls.length).toBe(calls + 1);
  });

  it('một lượt tìm chạy tối đa 2 câu khớp chữ cùng lúc; hai lượt trùng đang chạy dùng chung một lần tính', async () => {
    const t = build(BASE_CFG);
    const [a, b] = await Promise.all([t.svc.discover('bữa tối nhanh'), t.svc.discover('bữa tối nhanh')]);
    expect(a).toBe(b);
    expect(t.active.max).toBeLessThanOrEqual(2);
    // 6 từ khoá Thực phẩm (chữ khách gõ + 5 từ của bảng); Hoa chỉ tìm lại chữ khách gõ, đã có.
    expect(t.queryRaw).toHaveBeenCalledTimes(6);
  });

  it('đóng khu là lượt sau hết kệ khu ngay, không chờ hết hạn đệm (khu đang mở nằm trong khoá đệm)', async () => {
    const t = build({ ...BASE_CFG });
    expect(railIds(await t.svc.discover('hoa hồng')).map(([z]) => z)).toEqual(['flower', 'food']);
    t.cfg[ZONE_FLOWER_ENABLED_KEY] = false;
    expect(railIds(await t.svc.discover('hoa hồng')).map(([z]) => z)).toEqual(['food']);
  });

  it('bảng hàng khu đệm riêng mỗi kênh: lượt web, Mini, web xen kẽ chỉ đọc bảng một lần mỗi kênh', async () => {
    const t = build(BASE_CFG);
    const zoneReads = () => t.findMany.mock.calls.filter(([a]) => JSON.stringify((a as { where: unknown }).where).includes('"storefrontId":{"in"')).length;
    const mini = { miniapp: true, hideRestricted: true };
    await t.svc.discover('hoa hồng');
    await runInClientChannel(mini, () => t.svc.discover('bữa tối nhanh'));
    await t.svc.discover('sườn nướng');
    await runInClientChannel(mini, () => t.svc.discover('quà sinh nhật'));
    expect(zoneReads()).toBe(2);
  });

  it('kênh Mini: mọi câu đọc hàng có điều kiện công khai và loại nhóm hạn chế; đệm tách theo kênh', async () => {
    const t = build(BASE_CFG);
    await runInClientChannel({ miniapp: true, hideRestricted: true }, () => t.svc.discover('hoa hồng'));
    expect(t.findMany.mock.calls.length).toBeGreaterThan(0);
    for (const [args] of t.findMany.mock.calls) {
      const where = JSON.stringify((args as { where: unknown }).where);
      expect(where).toContain('"isActive":true');
      expect(where).toContain('"approvalStatus":"APPROVED"');
      expect(where).toContain('"NOT"');
    }
    const miniCalls = t.queryRaw.mock.calls.length;
    t.findMany.mockClear();
    await t.svc.discover('hoa hồng');
    expect(t.queryRaw.mock.calls.length).toBeGreaterThan(miniCalls);
    for (const [args] of t.findMany.mock.calls) expect(JSON.stringify((args as { where: unknown }).where)).not.toContain('"NOT"');
  });

  it('không có món nào khớp: rails rỗng, không dựng thẻ', async () => {
    const t = build(BASE_CFG);
    const out = await t.svc.discover('xyzxyz');
    expect(out.rails).toEqual([]);
    expect(t.toCards).not.toHaveBeenCalled();
  });
});
