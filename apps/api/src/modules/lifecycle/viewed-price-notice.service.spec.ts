import {
  VIEWED_NOTICE_BOUGHT_DAYS,
  VIEWED_NOTICE_MIN_DISCOUNT_PCT,
  VIEWED_NOTICE_SEEN_DAYS,
  VIEWED_NOTICE_VIEW_DAYS,
  VIEWED_PRICE_NOTICE_ENABLED_KEY,
  VIEWED_PRICE_NOTICE_TEMPLATE,
  ViewedPriceNoticeService,
  viewedNoticeDedupeKey,
  type ViewedCandidate,
} from './viewed-price-notice.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { mergedFamilies } from '../../common/merged-family';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';

jest.mock('../../common/cron-leader/run-exclusive');

const NOW = new Date('2026-12-04T04:00:00.000Z'); // 11:00 giờ VN
const DAY = 864e5;
const row = (userId: string, id: string, pct = 20, over: Partial<ViewedCandidate> = {}): ViewedCandidate => ({ userId, productId: id, name: `Món ${id}`, slug: `sp-${id}`, discountPct: pct, ...over });

interface Opts {
  flag?: boolean;
  rows?: ViewedCandidate[];
  logs?: { userId: string; payload: unknown }[];
  lease?: boolean;
  hideRestricted?: boolean;
  facts?: { id: string; slug?: string; brand?: string; categoryIds?: string[] }[];
  notify?: jest.Mock;
  /** nguồn → đích đã gộp (user.mergedIntoId). */
  merged?: Record<string, string>;
  wishlists?: { userId: string; productId: string }[];
  bought?: { userId: string; productId: string }[];
}
function setup(o: Opts = {}) {
  (runExclusive as jest.Mock).mockImplementation(holdsLease(o.lease ?? true));
  const queryRaw = jest.fn(async (..._a: unknown[]) => o.rows ?? []);
  const logFind = jest.fn(async (..._a: unknown[]) => o.logs ?? []);
  const productFind = jest.fn(async (..._a: unknown[]) => (o.facts ?? []).map((f) => ({ slug: 'x', brand: 'Khác', categoryIds: [], mssEnrichment: null, ...f })));
  const prisma = { $queryRaw: queryRaw, notificationLog: { findMany: logFind }, wishlist: { findMany: jest.fn(async () => o.wishlists ?? []) }, variation: { findMany: jest.fn(async () => [...new Set((o.bought ?? []).map((b) => b.productId))].map((productId) => ({ id: `v-${productId}`, productId }))) }, orderItem: { findMany: jest.fn(async () => (o.bought ?? []).map((b) => ({ variationId: `v-${b.productId}`, order: { userId: b.userId } }))) }, user: { findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] }; mergedIntoId?: { in: string[] } } }) => (where.id ? where.id.in.map((id) => ({ id, mergedIntoId: o.merged?.[id] ?? null })) : Object.entries(o.merged ?? {}).filter(([, to]) => where.mergedIntoId!.in.includes(to)).map(([id, to]) => ({ id, mergedIntoId: to })))) }, product: { findMany: productFind } } as unknown as PrismaService;
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k === 'miniapp.hide_restricted_products' ? o.hideRestricted ?? true : o.flag === undefined ? fb : o.flag)) };
  const notify = o.notify ?? jest.fn().mockResolvedValue(undefined);
  const svc = new ViewedPriceNoticeService(prisma, config as unknown as SystemConfigService, { notify } as unknown as NotificationsService);
  return { svc, queryRaw, notify, config, logFind, productFind };
}
const sqlText = (queryRaw: jest.Mock) => (queryRaw.mock.calls[0]![0] as readonly string[]).join('?');

describe('ViewedPriceNoticeService: báo giá món chỉ xem (chỉ trong app)', () => {
  it('cờ tắt hoặc chưa đặt: không đọc DB, không gửi gì, báo DISABLED', async () => {
    for (const flag of [undefined, false]) {
      const { svc, queryRaw, notify, config } = setup({ flag, rows: [row('u1', 'p1')] });
      await expect(svc.sendNotices()).resolves.toEqual({ skipped: 'DISABLED' });
      expect(config.get).toHaveBeenCalledWith(VIEWED_PRICE_NOTICE_ENABLED_KEY, false);
      expect(queryRaw).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    }
    expect(VIEWED_PRICE_NOTICE_ENABLED_KEY).toBe('catalog.viewed_price_notice_enabled');
  });

  it('truy vấn: chỉ sự kiện xem của tài khoản thật, món công khai còn hàng giá thật, mức giảm ở phân loại đại diện, loại yêu thích và món đã mua (không tính đơn huỷ)', async () => {
    const { svc, queryRaw } = setup({ flag: true });
    await svc.processAll(NOW);
    const sql = sqlText(queryRaw);
    expect(sql).toContain(`e."eventName" = 'product_viewed'`);
    expect(sql).toContain('e."userId" IS NOT NULL');
    expect(sql).toContain(`p."approvalStatus"::text = 'APPROVED'`);
    expect(sql).toContain('x.stock > 0');
    expect(sql).toContain('ORDER BY COALESCE(x."salePrice", x."retailPrice") ASC, x.sku ASC, x.id ASC');
    expect(sql).toContain('EXISTS (SELECT 1 FROM users u WHERE u.id = v."userId" AND');
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM wishlists w WHERE w."userId" = v."userId" AND w."productId" = p.id)');
    expect(sql).toContain(`o.status::text <> 'CANCELLED'`);
    const values = queryRaw.mock.calls[0]!.slice(1);
    expect(values).toContainEqual(new Date(NOW.getTime() - VIEWED_NOTICE_VIEW_DAYS * DAY));
    expect(values).toContainEqual(new Date(NOW.getTime() - VIEWED_NOTICE_BOUGHT_DAYS * DAY));
    expect(values).toContain(VIEWED_NOTICE_MIN_DISCOUNT_PCT);
  });

  it('không có món nào: không đọc nhật ký, không gửi', async () => {
    const { svc, logFind, notify } = setup({ flag: true, rows: [] });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 0, notified: 0 });
    expect(logFind).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('MỘT tin cho mỗi khách, nêu món giảm sâu nhất; trong app, khử trùng theo ngày; tên + % + slug', async () => {
    const { svc, notify } = setup({ flag: true, hideRestricted: false, rows: [row('u1', 'a', 12), row('u1', 'b', 31.9), row('u2', 'c', 10)] });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 2, notified: 2 });
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith(
      'u1',
      VIEWED_PRICE_NOTICE_TEMPLATE,
      { product: 'Món b', percent: '31', product_slug: 'sp-b', product_id: 'b' },
      { dedupeKey: viewedNoticeDedupeKey(NOW), inAppOnly: true },
    );
    expect(viewedNoticeDedupeKey(NOW)).toBe('viewed-price-notice:2026-12-04');
  });

  it('hoà mức giảm: chọn theo slug cho ổn định giữa các lần chạy', async () => {
    const { svc, notify } = setup({ flag: true, hideRestricted: false, rows: [row('u1', 'z', 20), row('u1', 'a', 20)] });
    await svc.processAll(NOW);
    expect((notify.mock.calls[0]![2] as Record<string, string>).product_id).toBe('a');
  });

  it('món đã báo cho khách trong 14 ngày thì bỏ, khách chuyển sang món giảm sâu thứ nhì; hết món thì không gửi; log lạ bị bỏ qua', async () => {
    const { svc, notify, logFind } = setup({
      flag: true,
      hideRestricted: false,
      rows: [row('u1', 'a', 40), row('u1', 'b', 15), row('u2', 'a', 40)],
      logs: [{ userId: 'u1', payload: { data: { product_id: 'a' } } }, { userId: 'u2', payload: { data: { product_id: 'a' } } }, { userId: 'u2', payload: null }, { userId: 'u2', payload: { data: { product_id: 5 } } }],
    });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 1, notified: 1 });
    expect(notify.mock.calls[0]![0]).toBe('u1');
    expect((notify.mock.calls[0]![2] as Record<string, string>).product_id).toBe('b');
    const where = (logFind.mock.calls[0] as unknown as [{ where: { templateCode: string; sentAt: { gte: Date } } }])[0].where;
    expect(where.templateCode).toBe(VIEWED_PRICE_NOTICE_TEMPLATE);
    expect(where.sentAt.gte).toEqual(new Date(NOW.getTime() - VIEWED_NOTICE_SEEN_DAYS * DAY));
  });

  it('Mini App ẩn nhóm hạn chế (cờ mặc định bật): bỏ món thuộc thương hiệu bị ẩn; cờ tắt thì không lọc, không đọc dữ kiện', async () => {
    const rows = [row('u1', 'vis', 50), row('u1', 'ok', 20)];
    const on = setup({ flag: true, rows, facts: [{ id: 'vis', brand: 'Visante' }, { id: 'ok', brand: 'Khác' }] });
    await on.svc.processAll(NOW);
    expect((on.notify.mock.calls[0]![2] as Record<string, string>).product_id).toBe('ok');
    const off = setup({ flag: true, rows, hideRestricted: false });
    await off.svc.processAll(NOW);
    expect((off.notify.mock.calls[0]![2] as Record<string, string>).product_id).toBe('vis');
    expect(off.productFind).not.toHaveBeenCalled();
  });

  it('một khách lỗi gửi không dừng cả lô', async () => {
    const notify = jest.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    const { svc } = setup({ flag: true, hideRestricted: false, rows: [row('u1', 'a'), row('u2', 'b')], notify });
    await expect(svc.processAll(NOW)).resolves.toEqual({ users: 2, notified: 1 });
  });

  it('chạy chồng: RUNNING; không giữ được khoá: LOCKED; lỗi DB không nén ra ngoài (ERROR)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = setup({ flag: true, hideRestricted: false, rows: [row('u1', 'a')], notify: jest.fn(() => gate) });
    const first = slow.svc.sendNotices();
    await new Promise((r) => setImmediate(r));
    await expect(slow.svc.sendNotices()).resolves.toEqual({ skipped: 'RUNNING' });
    release();
    await first;
    await expect(setup({ flag: true, lease: false }).svc.sendNotices()).resolves.toEqual({ skipped: 'LOCKED' });
    const bad = setup({ flag: true });
    bad.queryRaw.mockRejectedValueOnce(new Error('db down'));
    await expect(bad.svc.sendNotices()).resolves.toEqual({ skipped: 'ERROR' });
  });

  it('C-T-NOTIFY-FOLLOW-2: dòng xem của NGUỒN đã gộp quy về ĐÍCH: món đã báo cho nguồn không báo lại cho đích, một khách một tin', async () => {
    const { svc, notify } = setup({
      flag: true,
      merged: { S: 'T' },
      rows: [row('S', 'p1', 40), row('T', 'p2', 30), row('S', 'p3', 20)],
      logs: [{ userId: 'S', payload: { data: { product_id: 'p1' } } }],
    });
    await svc.processAll(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toBe('T');
    expect(notify.mock.calls[0]![2]).toMatchObject({ product_id: 'p2' });
  });

  it('seenProducts: log ở NGUỒN tính cho ĐÍCH (ghi nhận về id đích); id không gộp giữ nguyên', async () => {
    const { svc } = setup({ merged: { S: 'T' }, logs: [{ userId: 'S', payload: { data: { product_id: 'p1' } } }, { userId: 'U', payload: { data: { product_id: 'p9' } } }] });
    const families = await mergedFamilies((svc as unknown as { prisma: PrismaService }).prisma, ['T', 'U']);
    const out = await (svc as unknown as { seenProducts: (ids: string[], f: typeof families, now: Date) => Promise<Map<string, Set<string>>> }).seenProducts(['T', 'U'], families, NOW);
    expect([...(out.get('T') ?? [])]).toEqual(['p1']);
    expect([...(out.get('U') ?? [])]).toEqual(['p9']);
  });

  it('C-T-VIEWED-MERGED-SQL: nguồn S (đã gộp vào T) xem p1, đích T vừa mua p1 → không gửi; món khác vẫn gửi', async () => {
    const { svc, notify } = setup({
      merged: { S: 'T' },
      rows: [row('S', 'p1', 40), row('S', 'p2', 20)],
      bought: [{ userId: 'T', productId: 'p1' }],
    });
    await svc.processAll(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toBe('T');
    expect(notify.mock.calls[0]![2]).toMatchObject({ product_id: 'p2' });
  });

  it('nguồn S xem p1, đích T đã yêu thích p1 → không gửi; đơn ở một nguồn khác trong họ cũng tính cho đích', async () => {
    const wish = setup({ merged: { S: 'T' }, rows: [row('S', 'p1')], wishlists: [{ userId: 'T', productId: 'p1' }] });
    await wish.svc.processAll(NOW);
    expect(wish.notify).not.toHaveBeenCalled();
    const sib = setup({ merged: { S: 'T', S2: 'T' }, rows: [row('S', 'p1')], bought: [{ userId: 'S2', productId: 'p1' }] });
    await sib.svc.processAll(NOW);
    expect(sib.notify).not.toHaveBeenCalled();
  });

  it('không có tài khoản gộp: không tra thêm yêu thích/đơn (SQL đã lọc), vẫn gửi', async () => {
    const { svc, notify } = setup({ rows: [row('u1', 'p1')], bought: [{ userId: 'u1', productId: 'p1' }] });
    await svc.processAll(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('C-T-VIEWED-NITS: một lần mergedFamilies cho cả lô; khách không gộp không bị tra yêu thích/đơn, chỉ họ có >1 tài khoản mới bị tra, theo đúng món của họ', async () => {
    const wishFind = jest.fn(async (..._a: unknown[]) => [] as { userId: string; productId: string }[]);
    const ctx = setup({ merged: { S: 'T' }, rows: [row('S', 'p1'), row('U', 'p7')] });
    const prisma = (ctx.svc as unknown as { prisma: { wishlist: { findMany: jest.Mock }; user: { findMany: jest.Mock } } }).prisma;
    prisma.wishlist.findMany = wishFind;
    const userFind = prisma.user.findMany;
    await ctx.svc.processAll(NOW);
    const arg = wishFind.mock.calls[0]![0] as { where: { userId: { in: string[] }; productId: { in: string[] } } };
    expect([...arg.where.userId.in].sort()).toEqual(['S', 'T']);
    expect(arg.where.productId.in).toEqual(['p1']);
    // chỉ một lượt quy id nguồn → đích cho cả processAll (tầng đầu: tra id; các tầng sau tra mergedIntoId): không có lượt tra id lặp lại
    const idLookups = userFind.mock.calls.filter((c: unknown[]) => (c[0] as { where: { id?: unknown } }).where.id !== undefined);
    expect(idLookups.length).toBeLessThanOrEqual(2);
    const solo = setup({ rows: [row('U', 'p7')] });
    const soloWish = jest.fn(async () => []);
    (solo.svc as unknown as { prisma: { wishlist: { findMany: jest.Mock } } }).prisma.wishlist.findMany = soloWish;
    await solo.svc.processAll(NOW);
    expect(soloWish).not.toHaveBeenCalled();
  });
});

