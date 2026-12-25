import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { DataRetentionService } from '../../src/modules/data-retention/data-retention.service';
import { VITALS_MAX_ROUTES, VitalsSummaryService } from '../../src/modules/analytics/vitals/vitals-summary.service';
import { OpsHealthService } from '../../src/modules/ops/ops-health.service';
import { randCode, warmPool } from './helpers';

/**
 * Thẻ "Tốc độ trên máy khách" trên Postgres THẬT: p75 (nội suy như percentile_cont), số mẫu tốt / cần cải thiện / kém theo ngưỡng Core Web
 * Vitals, cửa sổ 7/28 ngày theo `receivedAt`, dòng `*` gộp mọi route; luật dọn chỉ xoá số đo quá 90 ngày, không đụng sự kiện khác.
 * Mỗi lần chạy dùng một mẫu route riêng nên không lẫn dòng của lần chạy trước trong DB race dùng chung.
 */
const DAY = 86_400_000;
const NOW = new Date();
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

describe('Số đo tốc độ trên máy khách (real Postgres)', () => {
  let prisma: PrismaService;
  const tag = randCode(8).toLowerCase().replace(/[^a-z]/g, 'x');
  const route = `/w405-${tag}/:slug`;

  const vital = (eventName: 'web_vital' | 'mini_vital', name: string, value: number, receivedAt: Date, vp = 's', r = route) => ({
    eventId: randomUUID(),
    eventName,
    occurredAt: receivedAt,
    receivedAt,
    platform: eventName === 'web_vital' ? 'web' : 'miniapp',
    props: { name, value, route: r, vp },
  });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });

  afterAll(async () => {
    await prisma.analyticsEvent.deleteMany({ where: { eventName: { in: ['web_vital', 'mini_vital'] }, props: { path: ['route'], equals: route } } });
    await prisma?.$disconnect();
  });

  it('p75, tốt / cần cải thiện / kém và cửa sổ 7/28 ngày', async () => {
    const lcp = [1000, 2000, 2500, 3000, 3900, 4000, 4100, 5000];
    await prisma.analyticsEvent.createMany({
      data: [
        ...lcp.map((v, i) => vital('web_vital', 'LCP', v, ago(1 + i * 0.1))),
        // Ngoài cửa sổ 7 ngày, trong cửa sổ 28 ngày.
        vital('web_vital', 'LCP', 100, ago(10)),
        vital('web_vital', 'LCP', 100, ago(10)),
        ...[0.01, 0.05, 0.2, 0.3].map((v) => vital('web_vital', 'CLS', v, ago(2), 'l')),
        ...[1200, 2400, 9000].map((v) => vital('mini_vital', 'READY', v, ago(3))),
        // Quá 28 ngày: không vào cửa sổ nào.
        vital('web_vital', 'LCP', 99_000 / 10, ago(40)),
      ],
    });

    const svc = new VitalsSummaryService(prisma);
    const week = await svc.summary(7, NOW);
    const row = (rows: typeof week.rows, platform: string, name: string, vp: string) =>
      rows.find((r) => r.platform === platform && r.name === name && r.route === route && r.viewport === vp);

    // p75 của 8 giá trị: vị trí 0,75 × 7 = 5,25 → 4000 + 0,25 × (4100 − 4000) = 4025.
    expect(row(week.rows, 'web', 'LCP', 's')).toEqual(
      expect.objectContaining({ samples: 8, p75: 4025, good: 3, needsImprovement: 3, poor: 2, rating: 'poor', enoughSamples: false }),
    );
    // CLS giữ 3 số lẻ: vị trí 2,25 → 0,2 + 0,25 × 0,1 = 0,225.
    expect(row(week.rows, 'web', 'CLS', 'l')).toEqual(expect.objectContaining({ samples: 4, p75: 0.225, good: 2, needsImprovement: 1, poor: 1, rating: 'needs-improvement' }));
    expect(row(week.rows, 'miniapp', 'READY', 's')).toEqual(expect.objectContaining({ samples: 3, p75: 5700, good: 2, poor: 1 }));
    const all = week.rows.find((r) => r.platform === 'web' && r.name === 'LCP' && r.route === '*' && r.viewport === 's');
    expect(all?.samples).toBeGreaterThanOrEqual(8);
    expect(week).toEqual(expect.objectContaining({ days: 7, minSamples: 50 }));

    const month = await svc.summary(28, NOW);
    expect(row(month.rows, 'web', 'LCP', 's')).toEqual(expect.objectContaining({ samples: 10, good: 5, poor: 2 }));
  });

  it(`bảng chỉ giữ ${VITALS_MAX_ROUTES} route nhiều mẫu nhất mỗi nền tảng; dòng * vẫn gộp mọi route`, async () => {
    // Cửa sổ đặt ở tương lai để không lẫn số đo thật hay của bài khác trong DB race dùng chung.
    const future = new Date(NOW.getTime() + 1000 * DAY);
    const at = new Date(future.getTime() - DAY);
    const kept = Array.from({ length: VITALS_MAX_ROUTES }, (_, i) => `/w405-${tag}-cap${String(i).padStart(2, '0')}`);
    const dropped = `/w405-${tag}-cap-it`;
    const data = [...kept.flatMap((r) => [vital('web_vital', 'LCP', 1000, at, 's', r), vital('web_vital', 'LCP', 3000, at, 's', r)]), vital('web_vital', 'LCP', 9000, at, 's', dropped)];
    try {
      await prisma.analyticsEvent.createMany({ data });
      const { rows } = await new VitalsSummaryService(prisma).summary(7, future);
      const mine = rows.filter((r) => r.platform === 'web' && r.name === 'LCP' && r.route.startsWith(`/w405-${tag}-cap`));
      expect(mine.map((r) => r.route).sort()).toEqual(kept);
      const all = rows.find((r) => r.platform === 'web' && r.name === 'LCP' && r.route === '*' && r.viewport === 's');
      // Route bị bỏ khỏi bảng (mẫu 9000 ms duy nhất là "kém") vẫn được tính trong dòng gộp.
      expect(all).toEqual(expect.objectContaining({ samples: 2 * VITALS_MAX_ROUTES + 1, good: VITALS_MAX_ROUTES, needsImprovement: VITALS_MAX_ROUTES, poor: 1 }));
    } finally {
      await prisma.analyticsEvent.deleteMany({ where: { eventId: { in: data.map((d) => d.eventId) } } });
    }
  });

  it('lượt khoá quá 2 giây theo trang: đúng 2 giây không tính, chỉ BLOCK, tách lượt đã đăng nhập; cảnh báo cần từ 3 lượt trong 24 giờ và bỏ trang quản trị', async () => {
    const future = new Date(NOW.getTime() + 2000 * DAY);
    const hours = (h: number) => new Date(future.getTime() - h * 3_600_000);
    const block = (r: string, value: number, at: Date, auth?: boolean) => {
      const v = vital('web_vital', 'BLOCK', value, at, 's', r);
      return auth === undefined ? v : { ...v, props: { ...v.props, auth } };
    };
    const [home, shop, admin, adminLike] = [`/w405-${tag}-home`, `/w405-${tag}-shop`, '/admin/w405', '/administrators'];
    const data = [
      block(home, 26_800, hours(1), true),
      block(home, 2_001, hours(2), false),
      block(home, 3_000, hours(23)),
      block(home, 2_000, hours(1), true),
      block(home, 10, hours(1), true),
      block(shop, 5_000, hours(1), true),
      block(shop, 5_000, hours(2), true),
      block(shop, 5_000, hours(25), true),
      vital('web_vital', 'LCP', 9_000, hours(1), 's', shop),
      ...[1, 2, 3].map((h) => block(admin, 8_000, hours(h), true)),
      ...[1, 2, 3, 4].map((h) => block(adminLike, 2_500, hours(h), true)),
      ...[1, 2, 3].map((h) => block('/merchant', 2_500, hours(h), true)),
    ];
    try {
      await prisma.analyticsEvent.createMany({ data });
      const { freezes, rows } = await new VitalsSummaryService(prisma).summary(7, future);
      expect(freezes[0]).toEqual({ route: adminLike, samples: 4, frozen: 4, frozenSignedIn: 4, worstMs: 2_500 });
      expect(freezes).toHaveLength(5);
      expect(freezes).toEqual(
        expect.arrayContaining([
          { route: home, samples: 5, frozen: 3, frozenSignedIn: 1, worstMs: 26_800 },
          { route: shop, samples: 3, frozen: 3, frozenSignedIn: 3, worstMs: 5_000 },
          { route: admin, samples: 3, frozen: 3, frozenSignedIn: 3, worstMs: 8_000 },
        ]),
      );
      expect(rows.find((r) => r.name === 'BLOCK' && r.route === home)).toEqual(expect.objectContaining({ samples: 5, good: 1, poor: 3 }));

      const on = new OpsHealthService(prisma, { get: () => '' } as never, [], { get: async () => true } as never);
      expect((await on.pageFreezeProblems(future)).map((p) => p.key)).toEqual([`web.freeze:${adminLike}`, `web.freeze:${home}`]);
    } finally {
      await prisma.analyticsEvent.deleteMany({ where: { eventId: { in: data.map((d) => d.eventId) } } });
    }
  });

  it('từ chạm tới trang mới: lượt không xong đếm riêng theo trang và loại máy, không lẫn vào p75', async () => {
    const future = new Date(NOW.getTime() + 3000 * DAY);
    const at = new Date(future.getTime() - 3_600_000);
    const nav = (r: string, value: number, done: boolean, vp = 's') => {
      const v = vital('web_vital', 'NAV', value, at, vp, r);
      return { ...v, props: { ...v.props, done } };
    };
    const [cart, deals] = [`/w405-${tag}-cart`, `/w405-${tag}-deals`];
    const data = [
      ...[1000, 2000, 3000, 5000].map((v) => nav(cart, v, true)),
      nav(cart, 15_010, false),
      nav(cart, 300, false),
      nav(cart, 900, true, 'l'),
      nav(deals, 15_020, false),
      vital('web_vital', 'LCP', 9_000, at, 's', deals),
    ];
    try {
      await prisma.analyticsEvent.createMany({ data });
      const { rows, navs } = await new VitalsSummaryService(prisma).summary(7, future);
      expect(navs).toEqual([
        { route: cart, viewport: 's', samples: 6, unfinished: 2 },
        { route: deals, viewport: 's', samples: 1, unfinished: 1 },
      ]);
      // Vị trí 0,75 × 3 = 2,25 → 3000 + 0,25 × 2000 = 3500.
      expect(rows.find((r) => r.name === 'NAV' && r.route === cart && r.viewport === 's')).toEqual(expect.objectContaining({ samples: 4, p75: 3500, good: 2, poor: 1 }));
      expect(rows.some((r) => r.name === 'NAV' && r.route === deals)).toBe(false);
    } finally {
      await prisma.analyticsEvent.deleteMany({ where: { eventId: { in: data.map((d) => d.eventId) } } });
    }
  });

  it('dọn dữ liệu: số đo quá 90 ngày bị xoá, số đo còn hạn và sự kiện khác cùng tuổi ở lại', async () => {
    const old = vital('web_vital', 'LCP', 1500, ago(91));
    const fresh = vital('mini_vital', 'LCP', 1500, ago(89));
    const otherOld = { ...vital('web_vital', 'LCP', 1, ago(91)), eventName: 'screen_viewed', props: { route } };
    await prisma.analyticsEvent.createMany({ data: [old, fresh, otherOld] });

    const res = await new DataRetentionService(prisma, new SystemConfigService(prisma)).runAll({ now: NOW, batchSize: 1000, pauseMs: 0 });
    expect(res).toEqual(expect.objectContaining({ deleted: expect.objectContaining({ 'analytics_events.perf_vitals': expect.any(Number) }) }));
    const left = await prisma.analyticsEvent.findMany({ where: { eventId: { in: [old.eventId, fresh.eventId, otherOld.eventId] } }, select: { eventId: true } });
    expect(new Set(left.map((r) => r.eventId))).toEqual(new Set([fresh.eventId, otherOld.eventId]));
  });
});
