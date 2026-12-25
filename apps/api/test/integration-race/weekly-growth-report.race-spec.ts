import { FUNNEL_UNKNOWN_KEY } from '@tubutree/shared-types';
import { PrismaService } from '../../src/prisma/prisma.service';
import { WeeklyReportService } from '../../src/modules/admin-growth/weekly-report.service';
import { AdminReportsService } from '../../src/modules/admin/admin-reports.service';
import { PILOT_CLEANUP_ACTION } from '../../src/modules/admin/golive/golive-pilot';
import { countFunnelBySource } from '../../src/modules/analytics/purchase-funnel-source';
import { countPurchaseFunnel } from '../../src/modules/analytics/purchase-funnel.service';
import { SearchZeroResultsService } from '../../src/modules/catalog/search-synonyms-zero-results.service';
import { ContentEventsService } from '../../src/modules/clips/content-events.service';
import { createOrder, createUser, randCode, warmPool } from './helpers';

/**
 * Báo cáo tuần trên Postgres THẬT: tuần 31/12/2018 tới 06/01/2019 (vắt qua năm mới, không spec nào khác dùng) phải khớp từng màn gốc với cùng
 * khoảng ngày, và đơn theo đúng luật Doanh thu trừ tài khoản nội bộ.
 */
const NOW = new Date('2019-01-07T05:00:00Z');
const START = new Date('2018-12-30T17:00:00Z');
const END = new Date('2019-01-06T17:00:00Z');
const PREV_START = new Date('2018-12-23T17:00:00Z');
const MIN = 60_000;

describe('WeeklyReportService (real Postgres)', () => {
  let prisma: PrismaService;
  let content: ContentEventsService;
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const auditIds: string[] = [];
  const articleIds: string[] = [];
  const tag = randCode(8).toLowerCase();
  let n = 0;

  // Service mới mỗi lần đọc: bộ đệm 60 giây không được che dữ liệu vừa thêm.
  const weekly = () => new WeeklyReportService(prisma, content).weekly(NOW);
  const ev = (sessionId: string | null, eventName: string, at: Date, extra: Record<string, unknown> = {}) =>
    prisma.analyticsEvent.create({
      data: { eventId: `wgr-${tag}-${++n}`, eventName, occurredAt: at, receivedAt: at, sessionId, platform: 'web', props: {}, ...extra } as never,
    });
  const user = async (over: Parameters<typeof createUser>[1] = {}) => {
    const u = await createUser(prisma, { createdAt: PREV_START, ...over });
    userIds.push(u.id);
    return u;
  };
  const order = async (over: Parameters<typeof createOrder>[1]) => {
    const o = await createOrder(prisma, { status: 'DELIVERED', paymentMethod: 'ZALOPAY', paymentStatus: 'PAID', ...over });
    orderIds.push(o.id);
    return o;
  };
  const article = async (title: string) => {
    const a = await prisma.article.create({ data: { slug: `wgr-${randCode(10).toLowerCase()}`, title, description: 'IT', bodyHtml: '<p>IT</p>' } });
    articleIds.push(a.id);
    return a.id;
  };
  const touches = (contentId: string, count: number, at: Date, kind: 'PRODUCT_TAP' | 'ARTICLE_VIEW' = 'PRODUCT_TAP') =>
    prisma.contentEvent.createMany({
      data: Array.from({ length: count }, () => ({ kind, contentType: 'ARTICLE' as const, contentId, sessionId: `wgr-${tag}`, platform: 'web', createdAt: at })),
    });
  const metric = (r: Awaited<ReturnType<typeof weekly>>, key: string) => r.metrics.find((m) => m.key === key)!;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    content = new ContentEventsService(prisma);
  });

  afterAll(async () => {
    await prisma.analyticsEvent.deleteMany({ where: { eventId: { startsWith: `wgr-${tag}-` } } });
    await prisma.contentEvent.deleteMany({ where: { sessionId: `wgr-${tag}` } });
    await prisma.adminAuditLog.deleteMany({ where: { id: { in: auditIds } } });
    await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.article.deleteMany({ where: { id: { in: articleIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it('tuần không có dữ liệu: mọi số bằng 0, danh sách rỗng, không phần trăm', async () => {
    const r = await weekly();
    expect(r.week).toEqual({ from: '2018-12-31', to: '2019-01-06' });
    expect(r.metrics.map((m) => [m.current, m.previous, m.changePct])).toEqual(Array(6).fill([0, 0, null]));
    expect(r).toMatchObject({ pendingOrders: 0, sources: [], unknownSourceSessions: 0, worstDrop: null, articles: [], zeroResults: [], cancelReasons: [] });
  });

  it('đơn huỷ đếm theo lý do trong tuần huỷ: đơn cũ không có mã là không rõ; bỏ đơn thử đã dọn, tài khoản nội bộ, dòng ghi chú', async () => {
    const at = new Date(START.getTime() + 24 * 60 * MIN);
    const buyer = await user();
    const staff = await user({ role: 'STAFF' });
    // Đặt từ rất lâu để không lẫn vào các ca đếm đơn đặt trong hai tuần báo cáo.
    const placed = new Date('2018-02-01T05:00:00Z');
    const cancelled = async (userId: string, when: Date, reasonCode: string | null, over: Record<string, unknown> = {}) => {
      const o = await order({ userId, status: 'CANCELLED', paymentStatus: 'UNPAID', createdAt: placed, ...over });
      await prisma.orderStatusHistory.create({
        data: { orderId: o.id, fromStatus: 'CONFIRMED', toStatus: 'CANCELLED', actorType: 'ADMIN', reasonCode, createdAt: when },
      });
      return o;
    };
    await cancelled(buyer.id, START, 'OUT_OF_STOCK');
    await cancelled(buyer.id, new Date(END.getTime() - 1), 'OUT_OF_STOCK');
    const old = await cancelled(buyer.id, at, null);
    // Dòng ghi chú trên đơn đã huỷ không phải lần huỷ.
    await prisma.orderStatusHistory.create({
      data: { orderId: old.id, fromStatus: 'CANCELLED', toStatus: 'CANCELLED', actorType: 'ADMIN', reasonCode: 'OTHER', createdAt: at },
    });
    // Một lần mua tách hai kho là một đơn.
    const grp = `wgr-${randCode(8)}`;
    await cancelled(buyer.id, at, 'DUPLICATE', { checkoutGroup: grp });
    await cancelled(buyer.id, at, 'DUPLICATE', { checkoutGroup: grp });
    // Hai đơn con huỷ vì hai lý do: mỗi lý do đếm một, không lý do nào biến mất.
    const mixed = `wgr-${randCode(8)}`;
    await cancelled(buyer.id, at, 'SELLER', { checkoutGroup: mixed });
    await cancelled(buyer.id, new Date(at.getTime() + MIN), 'OUT_OF_STOCK', { checkoutGroup: mixed });
    await cancelled(buyer.id, new Date(START.getTime() - 1), 'UNREACHABLE');
    await cancelled(buyer.id, END, 'UNREACHABLE');
    await cancelled(staff.id, at, 'TEST');
    const pilot = await cancelled(buyer.id, at, 'TEST');
    const log = await prisma.adminAuditLog.create({
      data: { actorId: staff.id, action: PILOT_CLEANUP_ACTION, targetType: 'ORDER', targetIds: [pilot.code], payload: {} },
      select: { id: true },
    });
    auditIds.push(log.id);

    expect((await weekly()).cancelReasons).toEqual([
      { key: 'OUT_OF_STOCK', orders: 3 },
      { key: 'DUPLICATE', orders: 1 },
      { key: 'SELLER', orders: 1 },
      { key: 'UNKNOWN', orders: 1 },
    ]);
  });

  it('phiên, nguồn, bài và cụm tìm khớp màn gốc cùng khoảng ngày; phiên qua 00:00 thứ Hai chỉ vào tuần bắt đầu', async () => {
    for (let i = 0; i < 40; i++) {
      const at = new Date(START.getTime() + (i + 1) * 3 * 60 * MIN);
      const sid = `wgr-${tag}-s${i}`;
      await ev(sid, 'app_open', at, { entrySource: i < 20 ? 'google' : i < 32 ? 'zalo' : null });
      if (i < 30) await ev(sid, 'product_viewed', new Date(at.getTime() + MIN));
      if (i < 6) await ev(sid, 'pdp_action', new Date(at.getTime() + 2 * MIN), { props: { action: 'add_to_cart' } });
      if (i < 4) await ev(sid, 'checkout_started', new Date(at.getTime() + 3 * MIN));
    }
    await ev(`wgr-${tag}-night`, 'product_viewed', new Date(START.getTime() - MIN), { entrySource: 'google' });
    await ev(`wgr-${tag}-night`, 'checkout_started', new Date(START.getTime() + MIN));
    for (let i = 0; i < 31; i++) await ev(`wgr-${tag}-p${i}`, 'app_open', new Date(PREV_START.getTime() + (i + 1) * 60 * MIN), { entrySource: 'google' });

    const search = async (q: string, count: number, at: Date) => {
      for (let i = 0; i < count; i++) await ev(null, 'search_zero_result', at, { props: { q }, anonymousId: `wgr-${i}` });
    };
    await search('nước rửa chén quế', 3, new Date(START.getTime() + MIN));
    await search('xà bông cục', 2, new Date(END.getTime() - 1));
    await search('tuần trước tìm', 9, new Date(START.getTime() - 1));

    const [a, b, viewsOnly] = [await article('Bài A'), await article('Bài B'), await article('Bài chỉ có lượt xem')];
    await touches(a, 2, START);
    await touches(b, 5, new Date(END.getTime() - 1));
    await touches(a, 9, END);
    await touches(viewsOnly, 50, START, 'ARTICLE_VIEW');

    // Màn gốc của cụm tìm nhìn lùi từ "bây giờ": đọc ở đúng cuối tuần, trước khi thêm lượt tìm của tuần sau.
    const zeroScreen = await new SearchZeroResultsService(prisma).report(7, END);
    await search('tuần sau tìm', 9, END);

    const r = await weekly();

    const funnel = await countPurchaseFunnel(prisma, START, END);
    const before = await countPurchaseFunnel(prisma, PREV_START, START);
    expect(metric(r, 'sessions')).toEqual({ key: 'sessions', current: funnel.sessions.total, previous: before.sessions.total, changePct: 25 });
    expect(metric(r, 'sessions').current).toBe(40);
    for (const step of ['product_viewed', 'add_or_buy', 'checkout_started'] as const) {
      expect(metric(r, step).current).toBe(funnel.rows.find((x) => x.step === step)!.total);
      expect(metric(r, step).previous).toBe(before.rows.find((x) => x.step === step)!.total);
    }
    expect(metric(r, 'checkout_started')).toMatchObject({ current: 4, previous: 1 });

    const bySource = await countFunnelBySource(prisma, START, END, 'source');
    expect(r.sources.map((s) => [s.key, s.sessions, s.orderSessions])).toEqual(
      bySource.rows.filter((x) => x.key !== FUNNEL_UNKNOWN_KEY).map((x) => [x.key, x.sessions, x.steps.order_placed]),
    );
    expect(r.unknownSourceSessions).toBe(bySource.rows.find((x) => x.key === FUNNEL_UNKNOWN_KEY)!.sessions);
    expect(r.sources[0]).toMatchObject({ key: 'google', sessions: 20, previousSessions: 32, orderRatePct: null });
    expect(r.worstDrop).toEqual({ from: 'product_viewed', to: 'add_or_buy', entered: 30, lost: 24, lostPct: 80 });

    const stats = await content.stats(r.week.from, r.week.to);
    expect(r.articles).toEqual([
      { id: b, title: 'Bài B', productTaps: 5, orders: 0 },
      { id: a, title: 'Bài A', productTaps: 2, orders: 0 },
    ]);
    for (const x of r.articles) expect(stats.items.find((i) => i.contentId === x.id)!.productTaps).toBe(x.productTaps);

    expect(r.zeroResults).toEqual([
      { term: 'nước rửa chén quế', count: 3, people: 3 },
      { term: 'xà bông cục', count: 2, people: 2 },
    ]);
    // Màn gốc nhìn lùi đúng 7 ngày nên cũng không có cụm của tuần trước.
    expect(zeroScreen.items.map((i) => ({ term: i.term, count: i.count, people: i.people }))).toEqual(r.zeroResults);
  });

  it('đơn theo luật Doanh thu: bỏ đơn huỷ, đơn thử, tài khoản nội bộ; đơn tách kho là một lần mua; khách vãng lai vẫn tính', async () => {
    const inWeek = new Date(START.getTime() + 24 * 60 * MIN);
    const later = new Date(START.getTime() + 48 * 60 * MIN);
    const prevWeek = new Date(PREV_START.getTime() + MIN);
    const back = await user();
    const guest = await user({ zaloId: `guest_${randCode(12)}` });
    const staff = await user({ role: 'STAFF' });
    const ctv = await user({ role: 'AFFILIATE' });
    const once = await user();

    await order({ userId: back.id, createdAt: prevWeek });
    const grp = `wgr-${randCode(8)}`;
    await order({ userId: back.id, createdAt: inWeek, checkoutGroup: grp });
    await order({ userId: back.id, createdAt: inWeek, checkoutGroup: grp });
    await order({ userId: guest.id, createdAt: inWeek });
    await order({ userId: guest.id, createdAt: later, paymentMethod: 'COD', paymentStatus: 'UNPAID', status: 'SHIPPING' });
    await order({ userId: staff.id, createdAt: inWeek });
    // Đơn CTV đặt hộ là đơn, nhưng lần đặt hộ thứ hai không phải khách mua lại.
    await order({ userId: ctv.id, createdAt: inWeek, placedForCustomer: true });
    await order({ userId: ctv.id, createdAt: later, placedForCustomer: true });
    // Đơn trước đã huỷ không biến đơn sau thành mua lần hai.
    await order({ userId: once.id, createdAt: prevWeek, status: 'CANCELLED', paymentStatus: 'REFUNDED' });
    await order({ userId: once.id, createdAt: inWeek });
    // Mua lần đầu từ rất lâu, rồi mua hai lần trong cùng tuần: cả hai là mua lại.
    const old = await user();
    await order({ userId: old.id, createdAt: new Date('2018-03-01T05:00:00Z') });
    await order({ userId: old.id, createdAt: inWeek });
    await order({ userId: old.id, createdAt: later });
    // COD đối tác tự giao và tự thu: không phải doanh thu Tubu, cũng không phải đơn chờ thu.
    await order({ userId: once.id, createdAt: later, paymentMethod: 'COD', paymentStatus: 'UNPAID', fulfiller: 'MERCHANT' });
    const pilot = await order({ userId: once.id, createdAt: later });
    const log = await prisma.adminAuditLog.create({
      data: { actorId: staff.id, action: PILOT_CLEANUP_ACTION, targetType: 'ORDER', targetIds: [pilot.code], payload: {} },
      select: { id: true },
    });
    auditIds.push(log.id);

    const r = await weekly();
    // back (một lần tách 2 đơn) + guest + ctv x2 + once + old x2 = 7; tuần trước chỉ có đơn đầu của back.
    expect(metric(r, 'orders')).toMatchObject({ current: 7, previous: 1 });
    expect(metric(r, 'repeat_orders')).toMatchObject({ current: 3, previous: 0 });
    expect(r.pendingOrders).toBe(1);

    // Báo cáo Doanh thu đếm từng đơn giao và có cả đơn của nhân viên: 7 lần mua + 1 đơn tách thêm + 1 đơn nhân viên.
    const revenue = await new AdminReportsService(prisma).revenueReport({ from: r.week.from, to: r.week.to }, NOW);
    expect(revenue.totals.paidOrders).toBe(9);
  });
});
