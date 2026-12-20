import { SHOP_ZONES, ZONE_FUNNEL_STEPS } from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import {
  ORDER_MATCH_GRACE_MINUTES,
  SESSION_LOOKAHEAD_HOURS,
  SESSION_LOOKBACK_HOURS,
} from './purchase-funnel.service';
import { VITAL_EVENT_NAMES } from './vitals/vitals-rules';
import {
  SERVER_ADD_SKEW_MINUTES,
  ZoneCheckoutFunnelService,
  buildZoneMaps,
  countZoneCheckoutFunnel,
  foldZoneFunnel,
  zoneOfProduct,
  zoneOfVariation,
  type CatalogZoneProduct,
  type ZoneMaps,
} from './zone-checkout-funnel';

const CHODELI_SF = 'sf_chodeli';
const product = (over: Partial<CatalogZoneProduct> = {}): CatalogZoneProduct => ({
  slug: 'binh-nuoc',
  brand: 'Tubu',
  storefrontId: null,
  storefront: null,
  variations: [{ id: 'v1', sku: 'TB-001' }],
  ...over,
});
const emptyMaps: ZoneMaps = { slugs: [], slugZones: [], variationIds: [], variationZones: [] };
const sqlOf = (call: unknown[]) => {
  const [strings, ...values] = call as [TemplateStringsArray, ...unknown[]];
  return { sql: strings.join('?').replace(/\s+/g, ' '), values };
};

describe('luật khu của hàng (cùng luật máy chủ gắn flowerLine/foodLine cho dòng giỏ)', () => {
  it('gian hàng hoa là Hoa, thắng cả SKU Chợ Deli', () => {
    const p = product({
      storefront: { slug: 'la-vie-est-belle' },
      variations: [{ id: 'v1', sku: 'CDL-HOA1' }],
    });
    expect(zoneOfVariation(p, 'CDL-HOA1', CHODELI_SF)).toBe('flower');
    expect(zoneOfProduct(p, CHODELI_SF)).toBe('flower');
  });

  it('Thực phẩm: SKU CDL-, thương hiệu Chodeli (không phân biệt hoa thường, bỏ khoảng trắng), hoặc gian hàng Chợ Deli theo cấu hình', () => {
    expect(zoneOfVariation(product(), 'CDL-RAU01', '')).toBe('food');
    expect(zoneOfVariation(product({ brand: ' chodeli ' }), 'X-1', '')).toBe('food');
    expect(zoneOfVariation(product({ storefrontId: CHODELI_SF }), 'X-1', CHODELI_SF)).toBe('food');
  });

  it('Gia dụng: SKU "CDL-" trống, thương hiệu chứa chữ Chodeli nhưng không đúng, gian hàng khác; cấu hình trống không khớp sản phẩm không có gian hàng', () => {
    expect(zoneOfVariation(product(), 'CDL-', '')).toBe('household');
    expect(zoneOfVariation(product({ brand: 'Chodeli Partner' }), 'X-1', '')).toBe('household');
    expect(zoneOfVariation(product({ storefrontId: 'sf_khac' }), 'X-1', CHODELI_SF)).toBe(
      'household',
    );
    expect(zoneOfVariation(product({ storefrontId: null }), 'X-1', '')).toBe('household');
    expect(zoneOfProduct(product(), CHODELI_SF)).toBe('household');
  });

  it('sản phẩm là Thực phẩm khi có một phân loại Thực phẩm; sản phẩm chưa có phân loại xét theo thương hiệu', () => {
    const mixed = product({
      variations: [
        { id: 'a', sku: 'TB-1' },
        { id: 'b', sku: 'CDL-GAO5' },
      ],
    });
    expect(zoneOfProduct(mixed, '')).toBe('food');
    expect(zoneOfProduct(product({ brand: 'Chodeli', variations: [] }), '')).toBe('food');
    expect(zoneOfProduct(product({ variations: [] }), '')).toBe('household');
  });

  it('buildZoneMaps chỉ giữ hàng Thực phẩm, Hoa (Gia dụng là mặc định), phân loại xét riêng từng SKU', () => {
    const maps = buildZoneMaps(
      [
        product({
          slug: 'lveb-hong-do',
          storefront: { slug: 'la-vie-est-belle' },
          variations: [{ id: 'f1', sku: 'LV-1' }],
        }),
        product({
          slug: 'gao-st25',
          variations: [
            { id: 'g1', sku: 'TB-9' },
            { id: 'g2', sku: 'CDL-GAO5' },
          ],
        }),
        product({ slug: 'binh-nuoc', variations: [{ id: 'h1', sku: 'TB-001' }] }),
      ],
      '',
    );
    expect(maps).toEqual({
      slugs: ['lveb-hong-do', 'gao-st25'],
      slugZones: ['flower', 'food'],
      variationIds: ['f1', 'g2'],
      variationZones: ['flower', 'food'],
    });
  });
});

describe('foldZoneFunnel', () => {
  it('đủ ba khu theo thứ tự cố định, bigint thành number, khu thiếu ra 0, khu lạ bị bỏ', () => {
    const rows = foldZoneFunnel([
      {
        zone: 'flower',
        pdp_view: BigInt(9),
        add_to_cart: BigInt(4),
        address_ok: BigInt(3),
        order_placed: BigInt(2),
      },
      { zone: 'household', pdp_view: 20, add_to_cart: 10, address_ok: 6, order_placed: 5 },
      { zone: 'lạ', pdp_view: 99, add_to_cart: 99, address_ok: 99, order_placed: 99 },
    ]);
    expect(rows.map((r) => r.zone)).toEqual([...SHOP_ZONES]);
    expect(rows[0]!.steps).toEqual({
      pdp_view: 20,
      add_to_cart: 10,
      address_ok: 6,
      order_placed: 5,
    });
    expect(rows[1]!.steps).toEqual({ pdp_view: 0, add_to_cart: 0, address_ok: 0, order_placed: 0 });
    expect(rows[2]!.steps).toEqual({ pdp_view: 9, add_to_cart: 4, address_ok: 3, order_placed: 2 });
    expect(Object.keys(rows[0]!.steps)).toEqual([...ZONE_FUNNEL_STEPS]);
  });
});

describe('countZoneCheckoutFunnel: truy vấn', () => {
  const since = new Date('2026-12-11T03:00:00.000Z');
  const until = new Date('2026-12-18T03:00:00.000Z');
  const maps: ZoneMaps = {
    slugs: ['lveb-a', 'gao'],
    slugZones: ['flower', 'food'],
    variationIds: ['v-a', 'v-g'],
    variationZones: ['flower', 'food'],
  };

  it('bảng khu đi vào SQL dạng tham số mảng (không ghép chuỗi), cùng định nghĩa phiên với Phễu mua', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([]);
    await countZoneCheckoutFunnel({ $queryRaw } as unknown as PrismaService, since, until, maps);
    const { sql, values } = sqlOf($queryRaw.mock.calls[0]);
    expect(sql).toContain('unnest(?::text[], ?::text[]) AS t(slug, zone)');
    expect(values.slice(0, 4)).toEqual([
      maps.slugs,
      maps.slugZones,
      maps.variationIds,
      maps.variationZones,
    ]);
    expect(sql).toContain('e."receivedAt" >= ?::timestamp - make_interval(hours => ?::int)');
    expect(sql).toContain(
      'HAVING min(e."receivedAt") >= ?::timestamp AND min(e."receivedAt") < ?::timestamp',
    );
    expect(values.slice(4, 8)).toEqual([
      since.toISOString(),
      SESSION_LOOKBACK_HOURS,
      until.toISOString(),
      SESSION_LOOKAHEAD_HOURS,
    ]);
    expect((values[8] as { values: unknown[] }).values).toEqual([...VITAL_EVENT_NAMES]);
    expect(values).toContain(SERVER_ADD_SKEW_MINUTES);
    expect(values).toContain(ORDER_MATCH_GRACE_MINUTES);
    // Prisma.join ra đối tượng Sql có `values` là mảng; mảng tham số thường cũng có hàm `.values()` nên phải soát đúng kiểu.
    const joined = values.filter(
      (v): v is { values: unknown[] } =>
        !Array.isArray(v) && Array.isArray((v as { values?: unknown })?.values),
    );
    expect(joined.map((v) => v.values)).toContainEqual([...SHOP_ZONES]);
  });

  it('bốn bước: trang SP, thêm giỏ (client + máy chủ), báo giá có khu, đơn có hàng của khu (bỏ dòng quà, buộc bấm Đặt hàng)', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([]);
    await countZoneCheckoutFunnel(
      { $queryRaw } as unknown as PrismaService,
      since,
      until,
      emptyMaps,
    );
    const { sql } = sqlOf($queryRaw.mock.calls[0]);
    expect(sql).toContain(`e."eventName" = 'product_viewed'`);
    expect(sql).toContain(
      `e."eventName" = 'pdp_action' AND e.props->>'action' IN ('add_to_cart', 'buy_now')`,
    );
    expect(sql).toContain(`a."eventName" = 'add_to_cart'`);
    expect(sql).toContain(`e."eventName" = 'checkout_started' AND e.props->>'zones' IS NOT NULL`);
    expect(sql).toContain(`unnest(string_to_array(c.v, '+'))`);
    expect(sql).toContain(`o."eventName" = 'order_placed' AND o.platform = s.platform`);
    expect(sql).toContain(
      'JOIN "order_items" oi ON oi."orderId" = o.props->>\'orderId\' AND NOT oi."isGift"',
    );
    expect(sql).toContain('WHERE s.poc');
  });

  it('hai phép ghép sự kiện máy chủ có mốc cố định theo cửa sổ, không chỉ theo phiên (planner đoán sai cũng không quét cả bảng)', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([]);
    await countZoneCheckoutFunnel({ $queryRaw } as unknown as PrismaService, since, until, emptyMaps);
    const { sql } = sqlOf($queryRaw.mock.calls[0]);
    expect(sql).toContain(
      'a."occurredAt" >= ?::timestamp - make_interval(hours => ?::int, mins => ?::int) AND a."occurredAt" < ?::timestamp + make_interval(hours => ?::int, mins => ?::int)',
    );
    expect(sql).toContain(
      'o."occurredAt" >= ?::timestamp AND o."occurredAt" < ?::timestamp + make_interval(hours => ?::int, mins => ?::int)',
    );
  });

  it('phễu đóng: mỗi phiên lấy bước xa nhất theo khu, bước k đếm phiên tới k trở lên', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([]);
    await countZoneCheckoutFunnel(
      { $queryRaw } as unknown as PrismaService,
      since,
      until,
      emptyMaps,
    );
    const { sql } = sqlOf($queryRaw.mock.calls[0]);
    expect(sql).toContain('SELECT zone, max(step) AS step FROM hit GROUP BY sid, platform, zone');
    expect(sql).toContain('count(*) FILTER (WHERE step >= 2) AS add_to_cart');
    expect(sql).toContain('count(*) FILTER (WHERE step >= 3) AS address_ok');
    expect(sql).toContain('count(*) FILTER (WHERE step >= 4) AS order_placed');
  });

  it('kết quả chỉ có số đếm theo khu', async () => {
    const $queryRaw = jest
      .fn()
      .mockResolvedValue([
        { zone: 'food', pdp_view: 3, add_to_cart: 2, address_ok: 1, order_placed: 1 },
      ]);
    const rows = await countZoneCheckoutFunnel(
      { $queryRaw } as unknown as PrismaService,
      since,
      until,
      emptyMaps,
    );
    expect(JSON.stringify(rows)).not.toMatch(/userId|sessionId|anonymousId|slug|orderId/);
  });
});

describe('ZoneCheckoutFunnelService', () => {
  const now = new Date('2026-12-18T03:00:00.000Z');
  const setup = (opts: { chodeliId?: unknown; hcmOnly?: unknown; queryRaw?: jest.Mock } = {}) => {
    const $queryRaw = opts.queryRaw ?? jest.fn().mockResolvedValue([]);
    const findMany = jest
      .fn()
      .mockResolvedValue([product({ slug: 'gao', variations: [{ id: 'g', sku: 'CDL-GAO' }] })]);
    const get = jest.fn(async (key: string, fallback: unknown) =>
      key === 'zones.hcm_only_enabled' ? ('hcmOnly' in opts ? opts.hcmOnly : fallback) : (opts.chodeliId ?? CHODELI_SF),
    );
    const svc = new ZoneCheckoutFunnelService(
      { $queryRaw, product: { findMany } } as unknown as PrismaService,
      { get } as unknown as SystemConfigService,
    );
    return { svc, $queryRaw, findMany, get };
  };

  it('cửa sổ 7 ngày tính từ `now`, trả đủ ba khu kèm cửa sổ và thời điểm', async () => {
    const { svc, $queryRaw } = setup();
    const dto = await svc.get('d7', now);
    expect(dto).toMatchObject({ generatedAt: now.toISOString(), window: 'd7', hcmOnly: true });
    expect(dto.rows.map((r) => r.zone)).toEqual([...SHOP_ZONES]);
    const { values } = sqlOf($queryRaw.mock.calls[0]);
    expect(values[4]).toBe('2026-12-11T03:00:00.000Z');
    expect(values[6]).toBe(now.toISOString());
    expect(values.slice(0, 2)).toEqual([['gao'], ['food']]);
  });

  it('đệm 60 giây riêng từng cửa sổ; bảng khu đọc một lần cho mọi cửa sổ trong 10 phút', async () => {
    const { svc, $queryRaw, findMany } = setup();
    await svc.get('d7', now);
    await svc.get('d7', new Date(now.getTime() + 59_000));
    expect($queryRaw).toHaveBeenCalledTimes(1);
    await svc.get('d30', now);
    await svc.get('h72', now);
    expect($queryRaw).toHaveBeenCalledTimes(3);
    await svc.get('d7', new Date(now.getTime() + 61_000));
    expect($queryRaw).toHaveBeenCalledTimes(4);
    expect(findMany).toHaveBeenCalledTimes(1);
    await svc.get('d7', new Date(now.getTime() + 11 * 60_000));
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('hcmOnly theo zones.hcm_only_enabled, cùng mặc định với hàng rào thanh toán: chỉ false mới là tắt', async () => {
    expect((await setup({ hcmOnly: false }).svc.get('d7', now)).hcmOnly).toBe(false);
    expect((await setup({ hcmOnly: 'false' }).svc.get('d7', now)).hcmOnly).toBe(true);
    expect((await setup().svc.get('d7', now)).hcmOnly).toBe(true);
    const noConfig = new ZoneCheckoutFunnelService({
      $queryRaw: jest.fn().mockResolvedValue([]),
      product: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService);
    expect((await noConfig.get('d7', now)).hcmOnly).toBe(true);
  });

  it('lỗi DB không bị đệm: lần sau tính lại', async () => {
    const queryRaw = jest.fn().mockRejectedValueOnce(new Error('db')).mockResolvedValue([]);
    const { svc } = setup({ queryRaw });
    await expect(svc.get('d7', now)).rejects.toThrow('db');
    await expect(svc.get('d7', now)).resolves.toMatchObject({ window: 'd7' });
  });

  it('đọc sản phẩm có thể là Thực phẩm/Hoa, có gian hàng Chợ Deli khi đã cấu hình; cấu hình sai kiểu thì bỏ điều kiện gian hàng', async () => {
    const a = setup();
    await a.svc.get('d7', now);
    expect(a.get).toHaveBeenCalledWith('food.chodeli_storefront_id', '');
    expect(a.findMany.mock.calls[0][0].where.OR).toContainEqual({ storefrontId: CHODELI_SF });
    expect(a.findMany.mock.calls[0][0].where.OR).toContainEqual({
      storefront: { slug: 'la-vie-est-belle' },
    });
    expect(a.findMany.mock.calls[0][0].where.OR).toContainEqual({
      variations: { some: { sku: { startsWith: 'CDL-' } } },
    });

    const b = setup({ chodeliId: 42 });
    await b.svc.get('d7', now);
    expect(b.findMany.mock.calls[0][0].where.OR).not.toContainEqual(
      expect.objectContaining({ storefrontId: expect.anything() }),
    );
  });
});
