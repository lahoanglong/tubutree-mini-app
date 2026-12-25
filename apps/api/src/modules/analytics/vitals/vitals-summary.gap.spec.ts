import type { PrismaService } from '../../../prisma/prisma.service';
import { parseVitalsWindow, VITALS_MAX_ROUTES, VITALS_MIN_SAMPLES, VitalsSummaryService } from './vitals-summary.service';

/**
 * Khoảng trống test của tổng hợp Web Vitals (thẻ admin): cách đọc khung ngày, ánh xạ dòng thô sang dòng hiển thị (làm tròn, đánh giá,
 * đủ mẫu, cần cải thiện), khung thời gian và tham số truy vấn. SQL thật đã có ở test/integration-race/perf-vitals.race-spec.ts.
 */
const NOW = new Date('2026-10-15T03:00:00Z');
const raw = (over: Record<string, unknown> = {}) => ({ platform: 'web', name: 'LCP', route: '/p/:slug', vp: 's', samples: 100, p75: 2400.4, good: 80, poor: 5, ...over });
function setup(rows: unknown[], freezes: unknown[] = [], navs: unknown[] = []) {
  const queryRaw = jest.fn(async (sql: TemplateStringsArray) => {
    const text = sql.join('');
    return text.includes('percentile_cont') ? rows : text.includes("'BLOCK'") ? freezes : navs;
  }) as jest.Mock;
  return { svc: new VitalsSummaryService({ $queryRaw: queryRaw } as unknown as PrismaService), queryRaw };
}

describe('parseVitalsWindow', () => {
  it('chỉ "28" (chuỗi hoặc số) là 28 ngày; mọi giá trị khác về 7', () => {
    expect(parseVitalsWindow('28')).toBe(28);
    expect(parseVitalsWindow(28)).toBe(28);
    for (const v of ['7', '14', '', undefined, null, 'abc', '28 ', '028']) expect(parseVitalsWindow(v)).toBe(7);
  });
});

describe('VitalsSummaryService.summary', () => {
  it('khung thời gian: since = now - số ngày (giờ máy chủ), trả kèm số mẫu tối thiểu', async () => {
    const { svc } = setup([]);
    const s7 = await svc.summary(7, NOW);
    expect(s7).toEqual({ days: 7, since: new Date(NOW.getTime() - 7 * 86_400_000).toISOString(), minSamples: VITALS_MIN_SAMPLES, rows: [], freezes: [], navs: [] });
    expect((await svc.summary(28, NOW)).since).toBe(new Date(NOW.getTime() - 28 * 86_400_000).toISOString());
  });

  it('lượt chuyển trang không xong: số lấy dạng chuỗi hay bigint vẫn ra số', async () => {
    const { svc } = setup([], [], [{ route: '/gio-hang', viewport: 's', samples: '12', unfinished: BigInt(3) }]);
    expect((await svc.summary(7, NOW)).navs).toEqual([{ route: '/gio-hang', viewport: 's', samples: 12, unfinished: 3 }]);
  });

  it('truyền since, now và trần route vào truy vấn', async () => {
    const { svc, queryRaw } = setup([]);
    await svc.summary(7, NOW);
    const params = queryRaw.mock.calls[0]!.slice(1) as unknown[];
    expect(params).toContainEqual(new Date(NOW.getTime() - 7 * 86_400_000));
    expect(params).toContainEqual(NOW);
    expect(params).toContain(VITALS_MAX_ROUTES);
  });

  it('dòng gộp (route null) hiển thị là "*"; platform lạ về web, miniapp giữ nguyên', async () => {
    const { svc } = setup([raw({ route: null }), raw({ platform: 'miniapp' }), raw({ platform: 'lạ' })]);
    const rows = (await svc.summary(7, NOW)).rows;
    expect(rows.map((r) => [r.platform, r.route])).toEqual([['web', '*'], ['miniapp', '/p/:slug'], ['web', '/p/:slug']]);
  });

  it('làm tròn: CLS ba chữ số thập phân, số đo khác làm tròn nguyên; số lấy dạng chuỗi/bigint vẫn ra số', async () => {
    const { svc } = setup([raw({ name: 'CLS', p75: 0.123456 }), raw({ name: 'LCP', p75: 2500.5 }), raw({ name: 'INP', p75: '199.4', samples: '60', good: '50', poor: '2' })]);
    const rows = (await svc.summary(7, NOW)).rows;
    expect(rows.map((r) => r.p75)).toEqual([0.123, 2501, 199]);
    expect(rows[2]).toMatchObject({ samples: 60, good: 50, poor: 2 });
  });

  it('đánh giá theo p75 đã làm tròn và ngưỡng từng số đo, đúng biên', async () => {
    const { svc } = setup([
      raw({ name: 'LCP', p75: 2500 }),
      raw({ name: 'LCP', p75: 2500.6 }),
      raw({ name: 'LCP', p75: 4000 }),
      raw({ name: 'LCP', p75: 4001 }),
      raw({ name: 'CLS', p75: 0.1 }),
      raw({ name: 'CLS', p75: 0.2504 }),
      raw({ name: 'CLS', p75: 0.2506 }),
    ]);
    expect((await svc.summary(7, NOW)).rows.map((r) => r.rating)).toEqual(['good', 'needs-improvement', 'needs-improvement', 'poor', 'good', 'needs-improvement', 'poor']);
  });

  it('cần cải thiện = mẫu - tốt - kém; đủ mẫu từ đúng ngưỡng tối thiểu', async () => {
    const { svc } = setup([raw({ samples: 100, good: 70, poor: 10 }), raw({ samples: VITALS_MIN_SAMPLES - 1 }), raw({ samples: VITALS_MIN_SAMPLES })]);
    const rows = (await svc.summary(7, NOW)).rows;
    expect(rows[0]!.needsImprovement).toBe(20);
    expect(rows.map((r) => r.enoughSamples)).toEqual([true, false, true]);
  });

  it('giữ nguyên thứ tự dòng của truy vấn và khung nhìn', async () => {
    const { svc } = setup([raw({ vp: 'l' }), raw({ vp: 's' })]);
    expect((await svc.summary(7, NOW)).rows.map((r) => r.viewport)).toEqual(['l', 's']);
  });
});
