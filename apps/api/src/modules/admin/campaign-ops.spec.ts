import { NOT_PILOT_CLEANED_SQL } from './admin-revenue';
import { CAMPAIGN_OPS_LIST_MAX, CAMPAIGN_OPS_STUCK_MINUTES, couponLevel, loadCampaignOps } from './campaign-ops';

const NOW = new Date('2026-12-12T03:00:00Z'); // 10:00 giờ VN

interface Fixtures {
  hours?: { hour: number; n: number; amount: bigint | null }[];
  bundles?: unknown[];
  coupons?: { code: string; usedCount: number; usageLimit: number | null; endAt: Date }[];
  stuck?: { code: string; total: number; method: string; at: Date; n: number }[];
}
function fakeDb(f: Fixtures) {
  // Hai truy vấn thô: đơn theo giờ và đơn chờ quá hạn; phân biệt bằng nội dung SQL.
  const queryRaw = jest.fn(async (strings: TemplateStringsArray) => (strings.join('?').includes("'CONFIRMED'") ? f.stuck ?? [] : f.hours ?? []));
  const bundleFind = jest.fn(async () => f.bundles ?? []);
  const couponFind = jest.fn(async () => f.coupons ?? []);
  return { db: { $queryRaw: queryRaw, bundle: { findMany: bundleFind }, coupon: { findMany: couponFind } } as never, queryRaw, bundleFind, couponFind };
}

const END = new Date('2027-02-05T16:45:00Z');
const bundle = (title: string, items: unknown[], isActive = true) => ({ id: title, title, isActive, endAt: END, items });
const item = (stock: number, maxQty = 1, over: Record<string, unknown> = {}) => ({
  maxQty,
  variation: null,
  product: { name: `SP ${stock}`, fulfilment: 'TUBU', variations: [{ sku: `S${stock}`, name: 'Chai', stock }] },
  ...over,
});

describe('couponLevel', () => {
  it('ngưỡng 80% / 95% / hết lượt, dưới 80% là null', () => {
    expect(couponLevel(79, 100)).toBeNull();
    expect(couponLevel(80, 100)).toBe('warn');
    expect(couponLevel(95, 100)).toBe('critical');
    expect(couponLevel(100, 100)).toBe('out');
    expect(couponLevel(120, 100)).toBe('out');
    expect(couponLevel(1, 0)).toBeNull();
  });
});

describe('loadCampaignOps (thẻ Vận hành 12.12, chỉ đọc)', () => {
  it('đơn theo giờ: đủ 24 dòng, cộng đúng, giờ cao điểm là giờ nhiều đơn nhất', async () => {
    const { db } = fakeDb({ hours: [{ hour: 9, n: 3, amount: 600_000n }, { hour: 20, n: 7, amount: 1_400_000n }, { hour: 21, n: 7, amount: null }] });
    const r = await loadCampaignOps(db, NOW);
    expect(r.hourly).toHaveLength(24);
    expect(r.hourly[20]).toEqual({ hour: 20, orders: 7, amount: 1_400_000 });
    expect(r.hourly[21]).toEqual({ hour: 21, orders: 7, amount: 0 });
    expect(r.hourly[0]).toEqual({ hour: 0, orders: 0, amount: 0 });
    expect(r.hourlyTotal).toEqual({ orders: 17, amount: 2_000_000 });
    expect(r.peakHour).toBe(20); // hoà số đơn thì giữ giờ sớm hơn
  });

  it('chưa có đơn: peakHour null; giờ lạ từ DB bị bỏ qua', async () => {
    const { db } = fakeDb({ hours: [{ hour: 30, n: 5, amount: 1n }] });
    const r = await loadCampaignOps(db, NOW);
    expect(r.peakHour).toBeNull();
    expect(r.hourlyTotal.orders).toBe(0);
  });

  it('truy vấn giờ lấy đúng cửa sổ ngày VN, loại đơn thử/huỷ, đổi giờ bằng +7 chứ không dùng AT TIME ZONE', async () => {
    const { db, queryRaw } = fakeDb({});
    await loadCampaignOps(db, NOW);
    const call = queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    const sql = call[0].join('?');
    expect(sql).toContain("NOT IN ('CANCELLED', 'RETURNED')");
    expect(sql).toContain("NOT IN ('REFUNDED', 'FAILED')");
    expect(sql).toContain('make_interval(hours =>');
    expect(sql).not.toContain('AT TIME ZONE');
    const values = call.slice(1);
    expect(values).toContainEqual(new Date('2026-12-11T17:00:00Z')); // 00:00 12/12 VN
    expect(values).toContainEqual(new Date('2026-12-12T17:00:00Z'));
  });

  it('combo: bán được = món ít tồn nhất ÷ số đơn vị mỗi bộ; món ≤ 5 vào lowItems, combo có món sắp hết lên đầu', async () => {
    const { db } = fakeDb({ bundles: [bundle('An Khang', [item(40), item(30, 2)]), bundle('Sum Vầy', [item(50), item(3)], false)] });
    const r = await loadCampaignOps(db, NOW);
    expect(r.combos.total).toBe(2);
    expect(r.combos.items.map((c) => c.title)).toEqual(['Sum Vầy', 'An Khang']);
    const sum = r.combos.items[0]!;
    expect(sum.sellable).toBe(3);
    expect(sum.isActive).toBe(false);
    expect(sum.lowItems).toEqual([{ sku: 'S3', productName: 'SP 3', variationName: null, stock: 3 }]);
    expect(r.combos.items[1]!.sellable).toBe(15); // 30 ÷ 2 < 40
    expect(r.combos.items[1]!.lowItems).toEqual([]);
  });

  it('combo: phân loại ghim chỉ tính phân loại đó; phân loại ghim đã tắt = 0; tồn âm tính là 0; hàng gian hàng tự giao không đếm', async () => {
    const pinned = { maxQty: 1, variation: { sku: 'P1', name: 'Lớn', stock: 9, isActive: true }, product: { name: 'Ghim', fulfilment: 'TUBU', variations: [{ sku: 'X', name: 'x', stock: 999 }] } };
    const off = { maxQty: 1, variation: { sku: 'P2', name: 'Nhỏ', stock: 50, isActive: false }, product: { name: 'Tắt', fulfilment: 'TUBU', variations: [] } };
    const neg = item(-4);
    const merchant = item(0, 1, { product: { name: 'Đối tác', fulfilment: 'MERCHANT', variations: [{ sku: 'M', name: 'm', stock: 0 }] } });
    const { db } = fakeDb({ bundles: [bundle('A', [pinned]), bundle('B', [off]), bundle('C', [neg]), bundle('D', [merchant])] });
    const r = await loadCampaignOps(db, NOW);
    const by = Object.fromEntries(r.combos.items.map((c) => [c.title, c]));
    expect(by.A!.sellable).toBe(9);
    expect(by.A!.lowItems).toEqual([]);
    expect(by.B!.sellable).toBe(0);
    expect(by.C!.sellable).toBe(0);
    expect(by.D!.sellable).toBeNull();
    expect(by.D!.lowItems).toEqual([]);
  });

  it(`liệt kê tối đa ${CAMPAIGN_OPS_LIST_MAX} combo nhưng total đếm đủ`, async () => {
    const many = Array.from({ length: 14 }, (_, i) => bundle(`C${i}`, [item(100 + i)]));
    const { db } = fakeDb({ bundles: many });
    const r = await loadCampaignOps(db, NOW);
    expect(r.combos.total).toBe(14);
    expect(r.combos.items).toHaveLength(CAMPAIGN_OPS_LIST_MAX);
  });

  it('mã giảm giá: chỉ báo mã ≥ 80% lượt, ít lượt còn lại lên trước; đếm số mã theo dõi', async () => {
    const end = new Date('2026-12-12T16:59:59Z');
    const { db, couponFind } = fakeDb({
      coupons: [
        { code: 'ONLY50', usedCount: 50, usageLimit: 100, endAt: end },
        { code: 'TUBU1212', usedCount: 285, usageLimit: 300, endAt: end },
        { code: 'XANH1212', usedCount: 500, usageLimit: 500, endAt: end },
        { code: 'WARN', usedCount: 410, usageLimit: 500, endAt: end },
      ],
    });
    const r = await loadCampaignOps(db, NOW);
    expect(r.coupons.monitored).toBe(4);
    expect(r.coupons.warnings.map((w) => [w.code, w.level, w.remaining, w.pctUsed])).toEqual([
      ['XANH1212', 'out', 0, 100],
      ['TUBU1212', 'critical', 15, 95],
      ['WARN', 'warn', 90, 82],
    ]);
    // Chỉ đọc mã đang bật, không thuộc lô thẻ in, có giới hạn lượt, còn hạn.
    expect(couponFind).toHaveBeenCalledWith(expect.objectContaining({ where: { isActive: true, batch: null, usageLimit: { not: null }, endAt: { gt: NOW } } }));
  });

  it('không ghi gì: chỉ dùng $queryRaw, bundle.findMany, coupon.findMany', async () => {
    const f = fakeDb({});
    await loadCampaignOps(f.db, NOW);
    expect(f.queryRaw).toHaveBeenCalledTimes(2);
    expect(f.bundleFind).toHaveBeenCalledTimes(1);
    expect(f.couponFind).toHaveBeenCalledTimes(1);
  });

  it('đơn chờ xử lý quá hạn: đếm tổng từ cột n của dòng đầu, liệt kê đơn cũ nhất trước, nêu ngưỡng', async () => {
    const { db } = fakeDb({
      stuck: [
        { code: 'TB0101', total: 250_000, method: 'COD', at: new Date(NOW.getTime() - 410 * 60_000), n: 3 },
        { code: 'TB0102', total: 90_000, method: 'BANK_TRANSFER', at: new Date(NOW.getTime() - 150 * 60_000), n: 3 },
        { code: 'TB0103', total: 120_000, method: 'COD', at: new Date(NOW.getTime() - 121 * 60_000), n: 3 },
      ],
    });
    const r = await loadCampaignOps(db, NOW);
    expect(r.stuckOrders.thresholdMinutes).toBe(CAMPAIGN_OPS_STUCK_MINUTES);
    expect(r.stuckOrders.total).toBe(3);
    expect(r.stuckOrders.items.map((o) => [o.code, o.ageMinutes, o.total, o.paymentMethod])).toEqual([
      ['TB0101', 410, 250_000, 'COD'],
      ['TB0102', 150, 90_000, 'BANK_TRANSFER'],
      ['TB0103', 121, 120_000, 'COD'],
    ]);
  });

  it('không có đơn quá hạn: total 0, danh sách rỗng', async () => {
    const { db } = fakeDb({});
    const r = await loadCampaignOps(db, NOW);
    expect(r.stuckOrders).toEqual({ thresholdMinutes: CAMPAIGN_OPS_STUCK_MINUTES, total: 0, items: [] });
  });

  it('truy vấn đơn quá hạn: chỉ đơn CONFIRMED kho Tubu, bỏ đơn thử, mốc 2 giờ tính từ lúc đặt hoặc lúc thanh toán (muộn hơn), cửa sổ 7 ngày, giới hạn dòng', async () => {
    const { db, queryRaw } = fakeDb({});
    await loadCampaignOps(db, NOW);
    const call = queryRaw.mock.calls.map((c) => c as unknown as [TemplateStringsArray, ...unknown[]]).find((c) => c[0].join('?').includes("'CONFIRMED'"))!;
    const sql = call[0].join('?');
    expect(sql).toContain("o.status = 'CONFIRMED'");
    expect(sql).toContain("o.fulfiller = 'TUBU'");
    expect(sql).toContain('GREATEST(o."createdAt", o."paidAt")');
    expect(sql).not.toMatch(/\b(UPDATE|INSERT|DELETE)\b/i);
    const values = call.slice(1);
    expect(values).toContainEqual(new Date('2026-12-12T01:00:00Z')); // 2 giờ trước 03:00Z
    expect(values).toContainEqual(new Date('2026-12-05T03:00:00Z')); // 7 ngày trước
    expect(values).toContain(CAMPAIGN_OPS_LIST_MAX);
    expect(values).toContain(NOT_PILOT_CLEANED_SQL);
  });
});
