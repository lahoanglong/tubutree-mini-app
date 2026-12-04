import { ServerErrorWindow } from '../ops/server-error-window';
import { CAMPAIGN_WATCH_ENABLED_KEY, CAMPAIGN_WATCH_MIN_SAMPLE, loadCampaignWatch } from './campaign-watch';

const NOW = new Date('2026-12-12T05:30:00Z'); // 12:30 giờ VN

function sqlText(strings: unknown): string {
  return Array.isArray(strings) ? strings.join('?') : String((strings as { sql?: string }).sql ?? strings);
}

function setup(over: { enabled?: boolean; pay?: unknown; errors?: number; routes?: { route: string | null; n: number }[] } = {}) {
  const queries: string[] = [];
  const $queryRaw = jest.fn(async (strings: unknown) => {
    const t = sqlText(strings);
    queries.push(t);
    if (t.includes('EXTRACT(HOUR')) return [{ hour: 12, n: 4, amount: BigInt(900_000) }, { hour: 9, n: 2, amount: BigInt(300_000) }];
    if (t.includes("IN ('ZALOPAY', 'VNPAY')")) return [over.pay ?? { a_hour: 20, f_hour: 3, a_day: 50, f_day: 4 }];
    if (t.includes('FROM order_items')) return [{ name: 'Nước rửa chén 1L', qty: BigInt(40), n: 25 }, { name: 'Túi giặt', qty: BigInt(12), n: 12 }];
    if (t.includes('SELECT v.sku')) return [{ sku: 'SKU1', product_name: 'Nước lau sàn', variation_name: '1L', stock: 2 }];
    if (t.includes('(COUNT(*) FILTER (WHERE v.stock <= 0))')) return [{ n: 7, out: 1 }];
    if (t.includes('LEFT(COALESCE(props')) return over.routes ?? [{ route: '/gio-hang', n: 3 }, { route: null, n: 1 }];
    if (t.includes('FROM analytics_events')) return [{ n: over.errors ?? 4 }];
    return []; // đơn kẹt của loadCampaignOps
  });
  const db = { $queryRaw, bundle: { findMany: jest.fn(async () => []) }, coupon: { findMany: jest.fn(async () => []) } };
  const get = jest.fn(async (k: string, d?: unknown) => (k === CAMPAIGN_WATCH_ENABLED_KEY ? (over.enabled ?? true) : d));
  return { db, config: { get } as never, queries, get };
}

describe('loadCampaignWatch (trang Theo dõi 12.12, chỉ đọc)', () => {
  it('cờ tắt: trả { enabled: false } và KHÔNG chạy truy vấn nào', async () => {
    const { db, config, queries } = setup({ enabled: false });
    expect(await loadCampaignWatch(db as never, config, NOW)).toEqual({ enabled: false });
    expect(queries).toEqual([]);
    expect(db.bundle.findMany).not.toHaveBeenCalled();
  });

  it('mặc định của cờ là tắt (đọc với giá trị dự phòng false)', async () => {
    const { db, config, get } = setup({ enabled: false });
    await loadCampaignWatch(db as never, config, NOW);
    expect(get).toHaveBeenCalledWith(CAMPAIGN_WATCH_ENABLED_KEY, false);
  });

  it('chỉ SELECT: không câu nào ghi (INSERT/UPDATE/DELETE)', async () => {
    const { db, config, queries } = setup();
    await loadCampaignWatch(db as never, config, NOW);
    expect(queries.length).toBeGreaterThanOrEqual(8);
    for (const q of queries) expect(q).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP)\b/i);
  });

  it('đơn theo giờ: đủ 24 dòng, tổng và giờ cao điểm lấy từ thẻ Vận hành 12.12', async () => {
    const { db, config } = setup();
    const r = await loadCampaignWatch(db as never, config, NOW);
    if (!r.enabled) throw new Error('phải bật');
    expect(r.hourly).toHaveLength(24);
    expect(r.hourly[12]).toEqual({ hour: 12, orders: 4, amount: 900_000 });
    expect(r.hourlyTotal).toEqual({ orders: 6, amount: 1_200_000 });
    expect(r.peakHour).toBe(12);
  });

  it('thanh toán lỗi: tỉ lệ làm tròn 1 chữ số, kèm số lượt và ngưỡng mẫu', async () => {
    const { db, config } = setup();
    const r = await loadCampaignWatch(db as never, config, NOW);
    if (!r.enabled) throw new Error('phải bật');
    expect(r.paymentFailure.lastHour).toEqual({ attempts: 20, failed: 3, failedPct: 15 });
    expect(r.paymentFailure.today).toEqual({ attempts: 50, failed: 4, failedPct: 8 });
    expect(r.paymentFailure.minSample).toBe(CAMPAIGN_WATCH_MIN_SAMPLE);
  });

  it('chưa có lượt thanh toán cổng nào: tỉ lệ null (không chia cho 0)', async () => {
    const { db, config } = setup({ pay: { a_hour: 0, f_hour: 0, a_day: 0, f_day: 0 } });
    const r = await loadCampaignWatch(db as never, config, NOW);
    if (!r.enabled) throw new Error('phải bật');
    expect(r.paymentFailure.lastHour.failedPct).toBeNull();
    expect(r.paymentFailure.today.failedPct).toBeNull();
  });

  it('món bán nhiều (số lượng là số thường, không BigInt) và hàng sắp hết', async () => {
    const { db, config } = setup();
    const r = await loadCampaignWatch(db as never, config, NOW);
    if (!r.enabled) throw new Error('phải bật');
    expect(r.topProducts).toEqual([{ name: 'Nước rửa chén 1L', quantity: 40, orders: 25 }, { name: 'Túi giặt', quantity: 12, orders: 12 }]);
    expect(r.lowStock).toMatchObject({ threshold: 5, count: 7, outOfStock: 1, items: [{ sku: 'SKU1', productName: 'Nước lau sàn', variationName: '1L', stock: 2 }] });
    expect(() => JSON.stringify(r)).not.toThrow();
  });

  it('lỗi báo từ khách: chỉ đường dẫn và số đếm; đường dẫn rỗng gọi là "không rõ"; không đọc nội dung lỗi', async () => {
    const { db, config, queries } = setup();
    const r = await loadCampaignWatch(db as never, config, NOW);
    if (!r.enabled) throw new Error('phải bật');
    expect(r.clientErrors).toEqual({ windowMinutes: 5, total: 4, routes: [{ route: '/gio-hang', count: 3 }, { route: '(không rõ đường dẫn)', count: 1 }] });
    const errQuery = queries.find((q) => q.includes('LEFT(COALESCE(props'))!;
    expect(errQuery).not.toMatch(/messageHash/);
  });

  it('truy vấn tính thanh toán lỗi chỉ cho đơn cổng ZaloPay/VNPay (không COD); top món bỏ dòng quà', async () => {
    const { db, config, queries } = setup();
    await loadCampaignWatch(db as never, config, NOW);
    const pay = queries.find((q) => q.includes("IN ('ZALOPAY', 'VNPAY')"))!;
    expect(pay).not.toMatch(/'COD'/);
    // Cổng hỏng không ghi FAILED: đơn kẹt UNPAID rồi bị cron huỷ; chỉ đếm FAILED thì luôn ra 0.
    expect(pay).toMatch(/status = 'CANCELLED' AND o\."paymentStatus" = 'UNPAID'/);
    const top = queries.find((q) => q.includes('FROM order_items'))!;
    expect(top).toMatch(/isGift" = false/);
  });

  it('lỗi 5xx của máy chủ (W238): lấy từ bộ đếm cửa sổ, chỉ khuôn route + mã; không chạm DB thêm; cờ tắt thì không đọc bộ đếm', async () => {
    const w = new ServerErrorWindow(new Date(NOW.getTime() - 3_600_000));
    w.record('POST /api/orders', 500, new Date(NOW.getTime() - 60_000));
    w.record('POST /api/orders', 503, new Date(NOW.getTime() - 30_000));
    w.record('GET /api/cart', 500, new Date(NOW.getTime() - 10 * 60_000)); // ngoài cửa sổ 5 phút
    const { db, config } = setup();
    const r = await loadCampaignWatch(db as never, config, NOW, w);
    if (!r.enabled) throw new Error('phải bật');
    expect(r.serverErrors).toMatchObject({ windowMinutes: 5, partial: false, total: 2 });
    expect(r.serverErrors.routes).toEqual([{ route: 'POST /api/orders', count: 2, statuses: [{ status: 500, count: 1 }, { status: 503, count: 1 }] }]);
    const spy = { snapshot: jest.fn() };
    const off = setup({ enabled: false });
    expect(await loadCampaignWatch(off.db as never, off.config, NOW, spy)).toEqual({ enabled: false });
    expect(spy.snapshot).not.toHaveBeenCalled();
  });
});
