import {
  BRAND_DIGEST_MIN_DISCOUNT_PCT,
  BRAND_DIGEST_NEW_DAYS,
  BRAND_DIGEST_SEEN_DAYS,
  BRAND_FOLLOW_DIGEST_ENABLED_KEY,
  BRAND_FOLLOW_DIGEST_TEMPLATE,
  BRAND_FOLLOW_VOUCHER_CODES_KEY,
  BrandFollowDigestService,
  brandDigestDedupeKey,
  type DigestCandidate,
} from './brand-follow-digest.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';

jest.mock('../../common/cron-leader/run-exclusive');

const NOW = new Date('2026-12-04T03:15:00.000Z'); // 10:15 giờ VN
const DAY = 864e5;
const cand = (id: string, brand: 'A' | 'B', over: Partial<DigestCandidate> = {}): DigestCandidate => ({
  id,
  brandId: `brand${brand}`,
  brandName: brand === 'A' ? 'Visante' : 'Hector',
  brandSlug: brand === 'A' ? 'visante' : 'hector',
  slug: `sp-${id}`,
  createdAt: new Date(NOW.getTime() - 30 * DAY),
  discountPct: 0,
  ...over,
});
const fresh = (id: string, brand: 'A' | 'B' = 'A') => cand(id, brand, { createdAt: new Date(NOW.getTime() - DAY) });
const onSale = (id: string, brand: 'A' | 'B' = 'A', pct = 20) => cand(id, brand, { discountPct: pct });

interface Opts {
  flag?: boolean;
  candidates?: DigestCandidate[];
  followerPages?: { userId: string; brandIds: string[] }[][];
  logs?: { userId: string; payload: unknown; sentAt?: Date }[];
  notify?: jest.Mock;
  lease?: boolean;
  /** Mặc định cờ ẩn hàng hạn chế của Mini App bật (như PROD); đặt false để tắt. */
  hideRestricted?: boolean;
  /** Dữ kiện hạn chế (slug, brand, categoryIds) của các món, theo id. */
  /** Cấu hình mã theo nhãn (`{slug: mã}`), thương hiệu đã xuất bản, mã đọc được, ví/lượt dùng của khách. */
  voucherCfg?: unknown;
  brands?: { id: string; name: string; slug: string }[];
  coupons?: Record<string, unknown>[];
  claims?: { userId: string; couponId: string }[];
  /** Số người đã nhận mỗi mã (coupon_claims) để so với usageLimit. */
  claimCounts?: { couponId: string; _count: { _all: number } }[];
  redemptions?: { userId: string; couponId: string; _count: { _all: number } }[];
  /** Tài khoản đã gộp (nguồn → đích) cho mergedFamilies. */
  merged?: { id: string; mergedIntoId: string }[];
  facts?: { id: string; slug?: string; brand?: string; categoryIds?: string[]; mssEnrichment?: { categoryIds: string[] } | null }[];
}
function setup(o: Opts = {}) {
  (runExclusive as jest.Mock).mockImplementation(holdsLease(o.lease ?? true));
  const pages = [...(o.followerPages ?? [[]])];
  const queryRaw = jest.fn(async (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const text = strings.join('?');
    if (text.includes('FROM products p')) return o.candidates ?? [];
    if (text.includes('FROM brand_follows bf')) return pages.shift() ?? [];
    return [];
  });
  const logFind = jest.fn(async (...args: unknown[]) => {
    const since = (args[0] as { where?: { sentAt?: { gte?: Date } } } | undefined)?.where?.sentAt?.gte;
    return (o.logs ?? []).map((l) => ({ sentAt: new Date(NOW.getTime() - DAY), ...l })).filter((l) => !since || l.sentAt >= since);
  });
  const productFind = jest.fn(async (..._args: unknown[]) => (o.facts ?? []).map((f) => ({ slug: 'x', brand: 'Khác', categoryIds: [], mssEnrichment: null, ...f })));
  const brandFind = jest.fn(async (..._args: unknown[]) => o.brands ?? []);
  const couponFind = jest.fn(async (..._args: unknown[]) => o.coupons ?? []);
  const claimFind = jest.fn(async (..._args: unknown[]) => o.claims ?? []);
  const redemptionGroup = jest.fn(async (..._args: unknown[]) => o.redemptions ?? []);
  const prisma = {
    $queryRaw: queryRaw,
    notificationLog: { findMany: logFind },
    user: {
      findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] }; mergedIntoId?: { in: string[] } } }) => {
        const all = o.merged ?? [];
        if (where.id) return where.id.in.map((id) => ({ id, mergedIntoId: all.find((m) => m.id === id)?.mergedIntoId ?? null }));
        return all.filter((m) => where.mergedIntoId!.in.includes(m.mergedIntoId)).map((m) => ({ id: m.id, mergedIntoId: m.mergedIntoId }));
      }),
    },
    product: { findMany: productFind },
    brand: { findMany: brandFind },
    coupon: { findMany: couponFind },
    couponClaim: { findMany: claimFind, groupBy: jest.fn(async (..._a: unknown[]) => o.claimCounts ?? []) },
    couponRedemption: { groupBy: redemptionGroup },
  } as unknown as PrismaService;
  const config = {
    get: jest.fn(async (k: string, fb?: unknown) => {
      if (k === 'miniapp.hide_restricted_products') return o.hideRestricted ?? true;
      if (k === BRAND_FOLLOW_VOUCHER_CODES_KEY) return o.voucherCfg ?? fb;
      return o.flag === undefined ? fb : o.flag;
    }),
  };
  const notify = o.notify ?? jest.fn().mockResolvedValue(undefined);
  const svc = new BrandFollowDigestService(prisma, config as unknown as SystemConfigService, { notify } as unknown as NotificationsService);
  return { svc, queryRaw, notify, config, logFind, productFind, couponFind, claimFind, redemptionGroup };
}
const sqlOf = (queryRaw: jest.Mock, needle: string) => queryRaw.mock.calls.map((c) => (c[0] as readonly string[]).join('?')).find((t) => t.includes(needle))!;

describe('BrandFollowDigestService: bản tin nhãn đã theo dõi (chỉ trong app)', () => {
  it('cờ tắt hoặc chưa đặt: không đọc DB, không gửi gì, báo DISABLED', async () => {
    for (const flag of [undefined, false]) {
      const { svc, queryRaw, notify, config } = setup({ flag, candidates: [fresh('p1')], followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]] });
      await expect(svc.sendDigests()).resolves.toEqual({ skipped: 'DISABLED' });
      expect(config.get).toHaveBeenCalledWith(BRAND_FOLLOW_DIGEST_ENABLED_KEY, false);
      expect(queryRaw).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    }
    expect(BRAND_FOLLOW_DIGEST_ENABLED_KEY).toBe('brands.follow_digest_enabled');
  });

  it('chọn món: chỉ công khai, nhãn đã xuất bản, còn hàng giá thật; người theo dõi chỉ tài khoản thật', async () => {
    const { svc, queryRaw } = setup({ flag: true, candidates: [fresh('p1')], followerPages: [[]] });
    await svc.processAll(NOW);
    const products = sqlOf(queryRaw, 'FROM products p');
    expect(products).toContain('b."isPublished" = true');
    expect(products).toContain("p.\"approvalStatus\"::text = 'APPROVED'");
    expect(products).toContain('p."isActive" = true');
    expect(products).toContain('v.stock > 0');
    // Mức giảm tính trên phân loại ĐẠI DIỆN của thẻ (giá đang bán thấp nhất còn hàng, hoà thì sku rồi id); điều kiện "mới hoặc giảm" nằm trong SQL.
    expect(products).toContain('JOIN LATERAL');
    expect(products).toContain('ORDER BY COALESCE(v."salePrice", v."retailPrice") ASC, v.sku ASC, v.id ASC');
    expect(products).toContain('p."createdAt" >=');
    expect(products).toContain('EXISTS (SELECT 1 FROM brand_follows bf WHERE bf."brandId" = p."brandId")');
    const followers = sqlOf(queryRaw, 'GROUP BY bf');
    expect(followers).toContain('EXISTS (SELECT 1 FROM users u WHERE u.id = bf."userId" AND');
  });

  it('không có món nào để nêu: không đọc người theo dõi, không gửi', async () => {
    const { svc, queryRaw, notify } = setup({ flag: true, candidates: [] });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 0, notified: 0 });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('gom một nhãn: "N món mới và M món đang giảm giá", dẫn tới trang nhãn, MỘT tin trong app khử trùng theo ngày', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [fresh('p1'), fresh('p2'), onSale('p3'), cand('p4', 'A')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
    });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 1 });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      'u1',
      BRAND_FOLLOW_DIGEST_TEMPLATE,
      { summary: 'Visante có 2 món mới và 1 món đang giảm giá', product_ids: 'p1,p2,p3', brand_slug: 'visante' },
      { dedupeKey: brandDigestDedupeKey(NOW), inAppOnly: true },
    );
    expect(brandDigestDedupeKey(NOW)).toBe('brand-follow-digest:2026-12-04');
  });

  it('món cũ không giảm (dưới ngưỡng) hoặc đã cũ không nêu; món mới cũng đang giảm chỉ đếm là mới', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [cand('old', 'A'), onSale('low', 'A', BRAND_DIGEST_MIN_DISCOUNT_PCT - 1), onSale('edge', 'A', BRAND_DIGEST_MIN_DISCOUNT_PCT), cand('newsale', 'A', { createdAt: new Date(NOW.getTime() - DAY), discountPct: 30 })],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
    });
    await svc.processAll(NOW);
    const data = notify.mock.calls[0]![2] as Record<string, string>;
    expect(data.summary).toBe('Visante có 1 món mới và 1 món đang giảm giá');
    expect(data.product_ids).toBe('newsale,edge');
    expect(BRAND_DIGEST_NEW_DAYS).toBe(3);
  });

  it('biên "mới": tạo đúng 3 ngày trước còn là mới, quá 3 ngày thì không', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [cand('edge', 'A', { createdAt: new Date(NOW.getTime() - BRAND_DIGEST_NEW_DAYS * DAY) }), cand('late', 'A', { createdAt: new Date(NOW.getTime() - BRAND_DIGEST_NEW_DAYS * DAY - 1) })],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
    });
    await svc.processAll(NOW);
    expect((notify.mock.calls[0]![2] as Record<string, string>).product_ids).toBe('edge');
  });

  it('món vừa được nối bù không tính là món mới; đang giảm giá thì vẫn nêu là đang giảm', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [{ ...fresh('p1'), backfilled: true }, { ...fresh('p2'), backfilled: true, discountPct: 20 }],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
    });
    await svc.processAll(NOW);
    expect(notify.mock.calls[0]![2]).toMatchObject({ summary: 'Visante có 1 món đang giảm giá', product_ids: 'p2' });
  });

  it('nhiều nhãn: nêu tối đa hai tên + "và N thương hiệu khác", không có brand_slug (tin về Trang chủ, không chọn thay khách)', async () => {
    const c = [fresh('p1', 'A'), fresh('p2', 'B'), { ...fresh('p3', 'A'), brandId: 'brandC', brandName: 'Third', brandSlug: 'third' }];
    const { svc, notify } = setup({ flag: true, candidates: c, followerPages: [[{ userId: 'u1', brandIds: ['brandA', 'brandB', 'brandC'] }]] });
    await svc.processAll(NOW);
    const data = notify.mock.calls[0]![2] as Record<string, string>;
    expect(data.summary).toBe('Visante, Hector và 1 thương hiệu khác có 3 món mới');
    expect(data).not.toHaveProperty('brand_slug');
  });

  it('đúng hai nhãn: nối bằng "và" ("A và B có …"), không để hai tên dính nhau bằng dấu phẩy', async () => {
    const c = [fresh('p1', 'A'), { ...fresh('p2', 'A'), brandId: 'brandB', brandName: 'Hector', brandSlug: 'hector' }];
    const { svc, notify } = setup({ flag: true, candidates: c, followerPages: [[{ userId: 'u1', brandIds: ['brandA', 'brandB'] }]] });
    await svc.processAll(NOW);
    expect((notify.mock.calls[0]![2] as Record<string, string>).summary).toBe('Visante và Hector có 2 món mới');
  });

  it('log cũ hơn 7 ngày không còn chặn món (nhưng mã thì chặn mãi)', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [onSale('p1')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
      logs: [{ userId: 'u1', sentAt: new Date(NOW.getTime() - (BRAND_DIGEST_SEEN_DAYS * DAY + 1)), payload: { data: { product_ids: 'p1' } } }],
    });
    await svc.processAll(NOW);
    expect((notify.mock.calls[0]![2] as Record<string, string>).product_ids).toBe('p1');
  });

  it('chỉ nêu món của nhãn khách theo dõi: khách theo dõi nhãn B không thấy món của A', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [fresh('pa', 'A'), fresh('pb', 'B')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandB'] }, { userId: 'u2', brandIds: ['brandA'] }]],
    });
    await svc.processAll(NOW);
    expect(notify.mock.calls.map((c) => [c[0], (c[2] as Record<string, string>).product_ids])).toEqual([['u1', 'pb'], ['u2', 'pa']]);
  });

  it('món đã nêu trong bản tin của chính khách trong 7 ngày không nêu lại (món đang giảm kéo dài không lặp); hết món thì không gửi', async () => {
    const { svc, notify, logFind } = setup({
      flag: true,
      candidates: [onSale('p1'), onSale('p2')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }, { userId: 'u2', brandIds: ['brandA'] }]],
      logs: [
        { userId: 'u1', payload: { body: 'x', data: { product_ids: 'p1,p2' } } },
        { userId: 'u2', payload: { body: 'x', data: { product_ids: 'p1' } } },
      ],
    });
    await svc.processAll(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toBe('u2');
    expect((notify.mock.calls[0]![2] as Record<string, string>).product_ids).toBe('p2');
    const where = (logFind.mock.calls[0] as unknown as [{ where: { templateCode: string; userId: { in: string[] } } }])[0].where;
    expect(where.templateCode).toBe(BRAND_FOLLOW_DIGEST_TEMPLATE);
    expect(where.userId.in).toEqual(['u1', 'u2']);
  });

  it('log của tài khoản NGUỒN đã gộp tính cho khách đích: món đã nêu cho nguồn không nêu lại', async () => {
    const { svc, notify, logFind } = setup({
      flag: true,
      candidates: [onSale('p1'), onSale('p2')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
      merged: [{ id: 'old1', mergedIntoId: 'u1' }],
      logs: [{ userId: 'old1', payload: { body: 'x', data: { product_ids: 'p1' } } }],
    });
    await svc.processAll(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toBe('u1');
    expect((notify.mock.calls[0]![2] as Record<string, string>).product_ids).toBe('p2');
    const where = (logFind.mock.calls[0] as unknown as [{ where: { userId: { in: string[] } } }])[0].where;
    expect([...where.userId.in].sort()).toEqual(['old1', 'u1']);
  });

  it('payload log lạ (thiếu data, product_ids không phải chuỗi) bị bỏ qua, không làm hỏng lô', async () => {
    const { svc, notify } = setup({
      flag: true,
      candidates: [fresh('p1')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
      logs: [{ userId: 'u1', payload: null }, { userId: 'u1', payload: { data: { product_ids: 5 } } }, { userId: 'u1', payload: 'x' }],
    });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 1 });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('một khách lỗi gửi không dừng cả lô', async () => {
    const notify = jest.fn().mockRejectedValueOnce(new Error('DB chậm')).mockResolvedValue(undefined);
    const { svc } = setup({
      flag: true,
      candidates: [fresh('p1')],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }, { userId: 'u2', brandIds: ['brandA'] }, { userId: 'u3', brandIds: ['brandA'] }]],
      notify,
    });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 3, notified: 2 });
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it('phân trang người theo dõi theo userId: đủ 200 thì lấy tiếp với con trỏ là userId cuối; trần 100 trang', async () => {
    const page = (from: number) => Array.from({ length: 200 }, (_, i) => ({ userId: `u${String(from + i).padStart(5, '0')}`, brandIds: ['brandA'] }));
    const two = setup({ flag: true, candidates: [fresh('p1')], followerPages: [page(0), [{ userId: 'u99999', brandIds: ['brandA'] }]] });
    await expect(two.svc.processAll(NOW)).resolves.toEqual({ users: 201, notified: 201 });
    const followerCalls = two.queryRaw.mock.calls.filter((c) => (c[0] as readonly string[]).join('?').includes('GROUP BY bf'));
    expect(followerCalls).toHaveLength(2);
    expect(followerCalls[1]!.slice(1)).toContain('u00199');
    // Trần 100 trang × 200 = 20.000 khách; chạm trần thì dừng (và ghi cảnh báo), không chạy vô hạn.
    const many = setup({ flag: true, candidates: [fresh('p1')], followerPages: Array.from({ length: 120 }, (_, k) => page(k * 200)) });
    const res = await many.svc.processAll(NOW);
    expect(res.users).toBe(20_000);
    expect(many.queryRaw.mock.calls.filter((c) => (c[0] as readonly string[]).join('?').includes('GROUP BY bf'))).toHaveLength(100);
  });

  it('chạy chồng trong cùng tiến trình: lượt sau báo RUNNING; không giữ được khoá lượt chạy: LOCKED; lỗi DB không ném ra ngoài cron: ERROR', async () => {
    // sendDigests() dùng đồng hồ thật; món "mới" của ca này tính theo NOW cố định nên phải cố định cả đồng hồ, nếu không ca đỏ khi quá 3 ngày sau NOW.
    jest.useFakeTimers({ now: NOW, doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      await runOverlapCase();
    } finally {
      jest.useRealTimers();
    }
  });

  async function runOverlapCase() {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const slow = setup({ flag: true, candidates: [fresh('p1')], followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]], notify: jest.fn(async () => gate) });
    const first = slow.svc.sendDigests();
    await new Promise((r) => setImmediate(r));
    await expect(slow.svc.sendDigests()).resolves.toEqual({ skipped: 'RUNNING' });
    release();
    await expect(first).resolves.toEqual({ users: 1, notified: 1 });

    const locked = setup({ flag: true, lease: false, candidates: [fresh('p1')] });
    await expect(locked.svc.sendDigests()).resolves.toEqual({ skipped: 'LOCKED' });
    expect(locked.queryRaw).not.toHaveBeenCalled();

    const broken = setup({ flag: true });
    broken.queryRaw.mockRejectedValueOnce(new Error('mất kết nối'));
    await expect(broken.svc.sendDigests()).resolves.toEqual({ skipped: 'ERROR' });
  }

  it('Mini App đang ẩn nhóm hạn chế (cờ mặc định bật): bỏ món thuộc thương hiệu/danh mục/slug bị ẩn; thương hiệu Visante không có tin nào (trang của nó 404 ở Mini)', async () => {
    const { svc, notify, productFind } = setup({
      flag: true,
      candidates: [fresh('visante-1'), fresh('skin-1'), fresh('mss-1'), fresh('slug-1'), fresh('ok-1')],
      facts: [
        { id: 'visante-1', brand: 'visante' },
        { id: 'skin-1', categoryIds: ['cat-skincare'] },
        { id: 'mss-1', mssEnrichment: { categoryIds: ['cat-personal'] } },
        { id: 'slug-1', slug: 'dau-goi-fuselab-hoa-cam-50g-04e0e6' },
        { id: 'ok-1' },
      ],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
    });
    await svc.processAll(NOW);
    expect(productFind).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect((notify.mock.calls[0]![2] as Record<string, string>).product_ids).toBe('ok-1');

    const onlyRestricted = setup({ flag: true, candidates: [fresh('v1')], facts: [{ id: 'v1', brand: 'Visante' }], followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]] });
    await expect(onlyRestricted.svc.processAll(NOW)).resolves.toEqual({ users: 0, notified: 0 });
    expect(onlyRestricted.notify).not.toHaveBeenCalled();
  });

  it('cờ ẩn hàng hạn chế của Mini App tắt (Zalo đã duyệt hồ sơ): không lọc, không đọc dữ kiện hạn chế', async () => {
    const { svc, notify, productFind } = setup({ flag: true, hideRestricted: false, candidates: [fresh('v1')], facts: [{ id: 'v1', brand: 'Visante' }], followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]] });
    await svc.processAll(NOW);
    expect(productFind).not.toHaveBeenCalled();
    expect((notify.mock.calls[0]![2] as Record<string, string>).product_ids).toBe('v1');
  });

  it('hơn 30 món chưa nêu: lời tin chỉ đếm 30 món được ghi vào product_ids; ngày sau 15 món còn lại được nêu nốt, không lặp món đã nêu', async () => {
    const items = Array.from({ length: 45 }, (_, i) => onSale(`s${String(i).padStart(2, '0')}`));
    const day1 = setup({ flag: true, candidates: items, followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]] });
    await day1.svc.processAll(NOW);
    const d1 = day1.notify.mock.calls[0]![2] as Record<string, string>;
    expect(d1.summary).toBe('Visante có 30 món đang giảm giá');
    const saved = d1.product_ids!.split(',');
    expect(saved).toHaveLength(30);
    const day2 = setup({ flag: true, candidates: items, followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]], logs: [{ userId: 'u1', payload: { data: { product_ids: d1.product_ids! } } }] });
    await day2.svc.processAll(new Date(NOW.getTime() + DAY));
    const d2 = day2.notify.mock.calls[0]![2] as Record<string, string>;
    expect(d2.summary).toBe('Visante có 15 món đang giảm giá');
    expect(d2.product_ids!.split(',').filter((id) => saved.includes(id))).toEqual([]);
  });
});

describe('Mã giảm giá cho người theo dõi nhãn (W193)', () => {
  const coupon = (over: Record<string, unknown> = {}) => ({ id: 'cp1', code: 'VISANTE10', type: 'PERCENT', value: 10, minOrder: null, maxDiscount: null, usageLimit: 100, usedCount: 0, perUserLimit: 1, ...over });
  const base = {
    flag: true,
    candidates: [] as DigestCandidate[],
    voucherCfg: { visante: 'VISANTE10' },
    brands: [{ id: 'brandA', name: 'Visante', slug: 'visante' }],
    coupons: [coupon()],
    followerPages: [[{ userId: 'u1', brandIds: ['brandA'] }]],
    // Visante nằm trong nhóm Mini App ẩn; các ca khác tắt cờ ẩn để tách riêng ca hạn chế.
    hideRestricted: false,
  };

  it('chưa đặt mã (mặc định) hoặc cấu hình sai kiểu: không có mã, không đọc bảng mã, hành vi cũ', async () => {
    for (const voucherCfg of [undefined, {}, [], 'VISANTE10', null, { visante: 5 }, { visante: '  ' }]) {
      const { svc, notify, couponFind } = setup({ ...base, voucherCfg });
      await expect(svc.processAll(NOW)).resolves.toEqual({ users: 0, notified: 0 });
      expect(couponFind).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    }
  });

  it('chỉ có mã (không món mới): một tin "có mã ..." nêu mã bằng chữ, KHÔNG tự cấp mã vào ví, dẫn tới trang nhãn', async () => {
    const { svc, notify, claimFind } = setup(base);
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 1 });
    expect(notify).toHaveBeenCalledWith(
      'u1',
      BRAND_FOLLOW_DIGEST_TEMPLATE,
      { summary: 'Visante có mã VISANTE10 giảm 10% cho người theo dõi (nhập ở giỏ hàng)', product_ids: '', coupon_ids: 'cp1', brand_slug: 'visante' },
      { dedupeKey: brandDigestDedupeKey(NOW), inAppOnly: true },
    );
    expect(claimFind).toHaveBeenCalledTimes(1); // chỉ đọc ví, không ghi
  });

  it('có cả món mới và mã: gộp một câu "..., kèm mã ..."; mã tiền mặt ghi theo kiểu vi-VN; freeship dùng tên mã', async () => {
    const a = setup({ ...base, candidates: [fresh('p1')], coupons: [coupon({ type: 'AMOUNT', value: 20000 })] });
    await a.svc.processAll(NOW);
    expect((a.notify.mock.calls[0]![2] as Record<string, string>).summary).toBe('Visante có 1 món mới, kèm mã VISANTE10 giảm 20.000đ cho người theo dõi (nhập ở giỏ hàng)');
    const b = setup({ ...base, coupons: [coupon({ type: 'FREESHIP', value: 0 })] });
    await b.svc.processAll(NOW);
    expect((b.notify.mock.calls[0]![2] as Record<string, string>).summary).toContain('mã VISANTE10 miễn phí vận chuyển cho');
    // Điều kiện khách cần biết: đơn tối thiểu và mức giảm tối đa, để tin không hứa hơn mã cho.
    const c = setup({ ...base, coupons: [coupon({ minOrder: 300000, maxDiscount: 20000 })] });
    await c.svc.processAll(NOW);
    expect((c.notify.mock.calls[0]![2] as Record<string, string>).summary).toContain('mã VISANTE10 giảm 10%, tối đa 20.000đ, đơn từ 300.000đ cho');
  });

  it('chỉ nêu mã đang dùng được: lọc bật/hạn/scope/khách mới trong truy vấn; hết lượt dùng chung thì bỏ; nhãn chưa xuất bản thì bỏ', async () => {
    const q = setup(base);
    await q.svc.processAll(NOW);
    expect(q.couponFind.mock.calls[0]![0]).toMatchObject({
      where: { code: { in: ['VISANTE10'] }, isActive: true, startAt: { lte: NOW }, endAt: { gt: NOW }, newCustomerOnly: false, scope: 'CLAIM', batch: null },
    });
    const full = setup({ ...base, coupons: [coupon({ usageLimit: 5, usedCount: 5 })] });
    await expect(full.svc.processAll(NOW)).resolves.toEqual({ users: 0, notified: 0 });
    // Mã CLAIM: usageLimit là số người được NHẬN. Đủ người nhận (dù mới dùng ít) thì ai gõ cũng bị từ chối, không nêu; không đặt usageLimit cũng không nhận được.
    const claimedOut = setup({ ...base, coupons: [coupon({ usageLimit: 100, usedCount: 5 })], claimCounts: [{ couponId: 'cp1', _count: { _all: 100 } }] });
    await expect(claimedOut.svc.processAll(NOW)).resolves.toEqual({ users: 0, notified: 0 });
    const stillOpen = setup({ ...base, coupons: [coupon({ usageLimit: 100 })], claimCounts: [{ couponId: 'cp1', _count: { _all: 99 } }] });
    await expect(stillOpen.svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 1 });
    const noLimit = setup({ ...base, coupons: [coupon({ usageLimit: null })] });
    await expect(noLimit.svc.processAll(NOW)).resolves.toEqual({ users: 0, notified: 0 });
    const noBrand = setup({ ...base, brands: [] });
    await expect(noBrand.svc.processAll(NOW)).resolves.toEqual({ users: 0, notified: 0 });
    const noCoupon = setup({ ...base, coupons: [] });
    await expect(noCoupon.svc.processAll(NOW)).resolves.toEqual({ users: 0, notified: 0 });
  });

  it('cấu hình mã viết thường vẫn khớp mã lưu in hoa; truy vấn loại mã lô thẻ in và mã giới hạn theo món', async () => {
    const q = setup({ ...base, voucherCfg: { visante: ' visante10 ' } });
    await expect(q.svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 1 });
    const where = (q.couponFind.mock.calls[0]![0] as { where: Record<string, unknown> }).where;
    expect(where.code).toEqual({ in: ['VISANTE10'] });
    expect(where).toHaveProperty('applyTo');
    expect(where.batch).toBeNull();
  });

  it('khách đã nhận mã vào ví hoặc đã dùng hết lượt: không nêu mã (vẫn nêu món nếu có)', async () => {
    const claimed = setup({ ...base, claims: [{ userId: 'u1', couponId: 'cp1' }] });
    await expect(claimed.svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 0 });
    const used = setup({ ...base, redemptions: [{ userId: 'u1', couponId: 'cp1', _count: { _all: 1 } }] });
    await expect(used.svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 0 });
    const usedLess = setup({ ...base, coupons: [coupon({ perUserLimit: 2 })], redemptions: [{ userId: 'u1', couponId: 'cp1', _count: { _all: 1 } }] });
    await expect(usedLess.svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 1 });
    const withProduct = setup({ ...base, candidates: [fresh('p1')], claims: [{ userId: 'u1', couponId: 'cp1' }] });
    await withProduct.svc.processAll(NOW);
    const data = withProduct.notify.mock.calls[0]![2] as Record<string, string>;
    expect(data.summary).toBe('Visante có 1 món mới');
    expect(data.coupon_ids).toBeUndefined();
  });

  it('mỗi khách chỉ được nêu một mã MỘT lần: log cũ (bất kể bao lâu) có coupon_ids thì không nêu lại', async () => {
    const old = new Date(NOW.getTime() - 90 * DAY);
    const { svc, notify, logFind } = setup({ ...base, logs: [{ userId: 'u1', sentAt: old, payload: { data: { coupon_ids: 'cp1', product_ids: 'x' } } }] });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 0 });
    expect(notify).not.toHaveBeenCalled();
    // Log mã đọc bằng truy vấn riêng, không giới hạn ngày, chỉ log có coupon_ids; log món vẫn giới hạn 7 ngày.
    const wheres = logFind.mock.calls.map((c) => (c[0] as { where: Record<string, unknown> }).where);
    expect(wheres[0]).toHaveProperty('sentAt');
    expect(wheres[1]).not.toHaveProperty('sentAt');
    expect(wheres[1]).toMatchObject({ payload: { path: ['data', 'coupon_ids'] } });
  });

  it('thương hiệu thuộc nhóm hạn chế của Mini App: không nêu mã khi cờ ẩn bật; cờ tắt thì nêu', async () => {
    const hidden = { ...base, brands: [{ id: 'brandA', name: 'Visante', slug: 'visante' }] };
    const on = setup({ ...hidden, hideRestricted: true });
    await expect(on.svc.processAll(NOW)).resolves.toEqual({ users: 0, notified: 0 });
    const off = setup({ ...hidden, hideRestricted: false });
    await expect(off.svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 1 });
  });

  it('nhiều nhãn có mã: mỗi tin nêu một mã (mã còn lại ngày sau), tin ghi đúng coupon_ids của mã đã nêu', async () => {
    const two = setup({
      ...base,
      voucherCfg: { visante: 'VISANTE10', hector: 'HECTOR5' },
      brands: [{ id: 'brandA', name: 'Visante', slug: 'visante' }, { id: 'brandB', name: 'Hector', slug: 'hector' }],
      coupons: [coupon(), coupon({ id: 'cp2', code: 'HECTOR5', value: 5 })],
      followerPages: [[{ userId: 'u1', brandIds: ['brandA', 'brandB'] }]],
    });
    await two.svc.processAll(NOW);
    const data = two.notify.mock.calls[0]![2] as Record<string, string>;
    expect(data.coupon_ids).toBe('cp1');
    expect(data.summary).toContain('mã VISANTE10');
    expect(data.summary).not.toContain('HECTOR5');
  });
});
