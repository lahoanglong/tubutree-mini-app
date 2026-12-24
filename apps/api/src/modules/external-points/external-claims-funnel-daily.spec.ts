import { DAILY_FUNNEL_DAYS, ExternalClaimDailyFunnelCache, dailyFunnelDays, loadExternalClaimDailyFunnel } from './external-claims-funnel-daily';

// 13/12/2026 02:00 giờ VN = 12/12 19:00 UTC: ngày VN khác ngày UTC.
const NOW = new Date('2026-12-12T19:00:00.000Z');

function fakePrisma(rows: { attempts?: object[]; review?: object[]; photoSubmitted?: object[]; photoDecided?: object[]; top?: object[] }) {
  const $queryRaw = jest.fn((strings: TemplateStringsArray) => {
    const sql = strings.join('?');
    if (sql.includes('"analytics_events"')) return Promise.resolve(rows.top ?? []);
    if (sql.includes('"external_claim_attempts"')) return Promise.resolve(rows.attempts ?? []);
    if (sql.includes('"external_claim_events"')) return Promise.resolve(rows.review ?? []);
    if (sql.includes('p."decidedAt"')) return Promise.resolve(rows.photoDecided ?? []);
    if (sql.includes('"external_photo_claims"')) return Promise.resolve(rows.photoSubmitted ?? []);
    return Promise.reject(new Error(`truy vấn lạ: ${sql}`));
  });
  return { $queryRaw } as unknown as { $queryRaw: jest.Mock } & Parameters<typeof loadExternalClaimDailyFunnel>[0];
}

describe('dailyFunnelDays', () => {
  it('14 ngày giờ VN, cũ trước, ngày cuối là ngày VN của now', () => {
    const d = dailyFunnelDays(NOW);
    expect(d).toHaveLength(DAILY_FUNNEL_DAYS);
    expect(d[13]).toBe('2026-12-13');
    expect(d[0]).toBe('2026-11-30');
  });
});

describe('loadExternalClaimDailyFunnel: phần trên của phễu (scan_funnel)', () => {
  it('gom số phiên theo ngày và bước; bỏ bước lạ và ngày ngoài khung; không có dữ liệu thì toàn 0', async () => {
    const out = await loadExternalClaimDailyFunnel(
      fakePrisma({
        top: [
          { day: '2026-12-13', step: 'view', n: 40n },
          { day: '2026-12-13', step: 'form', n: 30n },
          { day: '2026-12-13', step: 'camera', n: 12n },
          { day: '2026-12-13', step: 'manual', n: 9n },
          { day: '2026-12-13', step: 'decoded', n: 8n },
          { day: '2026-12-13', step: 'khong-ton-tai', n: 99n },
          { day: '2026-01-01', step: 'view', n: 99n },
          { day: '2026-12-12', step: 'view', n: 5n },
        ],
      }),
      NOW,
    );
    expect(out.days[13]!.top).toEqual({ view: 40, form: 30, camera: 12, manual: 9, decoded: 8 });
    expect(out.days[12]!.top).toEqual({ view: 5, form: 0, camera: 0, manual: 0, decoded: 0 });
    expect(out.days[0]!.top).toEqual({ view: 0, form: 0, camera: 0, manual: 0, decoded: 0 });
  });

  it('bước mua sau quét nằm ở `shop`, chỉ có khoá khi ngày đó có số liệu; `top` không đổi', async () => {
    const out = await loadExternalClaimDailyFunnel(
      fakePrisma({
        top: [
          { day: '2026-12-13', step: 'view', n: 9n },
          { day: '2026-12-13', step: 'shelf', n: 6n },
          { day: '2026-12-13', step: 'add', n: 3n },
          { day: '2026-12-13', step: 'order', n: 1n },
        ],
      }),
      NOW,
    );
    expect(out.days[13]!.shop).toEqual({ shelf: 6, add: 3, order: 1 });
    expect(out.days[13]!.top).toEqual({ view: 9, form: 0, camera: 0, manual: 0, decoded: 0 });
    expect('shop' in out.days[12]!).toBe(false);
  });

  it('truy vấn đếm phiên khác nhau, chỉ đọc sự kiện scan_funnel và chỉ lấy cột step: không có SĐT hay mã đơn', async () => {
    const prisma = fakePrisma({});
    await loadExternalClaimDailyFunnel(prisma, NOW);
    const sql = prisma.$queryRaw.mock.calls.map((c) => (c[0] as unknown as string[]).join('?')).find((q) => q.includes('"analytics_events"'))!;
    expect(sql).toContain("e.\"eventName\" = 'scan_funnel'");
    expect(sql).toContain('count(DISTINCT');
    expect(sql).toContain("e.props->>'step'");
    expect(sql).not.toMatch(/phone|userId|props->>'code'|e\.props\b(?!->>'step')/);
  });
});

describe('loadExternalClaimDailyFunnel', () => {
  it('đủ 14 ngày kể cả ngày không có dữ liệu; gộp theo mã kết quả; bỏ ngày ngoài khung', async () => {
    const out = await loadExternalClaimDailyFunnel(
      fakePrisma({
        attempts: [
          { day: '2026-12-13', result: 'MATCHED', n: 5n },
          { day: '2026-12-13', result: 'UNMATCHED', n: 2n },
          { day: '2026-12-13', result: 'REJECTED_PHONE_MISMATCH', n: 1n },
          { day: '2026-12-12', result: 'MATCHED', n: 3n },
          { day: '2026-01-01', result: 'MATCHED', n: 99n },
        ],
        review: [{ day: '2026-12-13', n: 2n }],
        photoSubmitted: [{ day: '2026-12-12', n: 4n }],
        photoDecided: [
          { day: '2026-12-12', state: 'CREDITED', n: 2n },
          { day: '2026-12-12', state: 'HELD', n: 1n },
          { day: '2026-12-12', state: 'VOIDED', n: 1n },
        ],
      }),
      NOW,
    );
    expect(out.days).toHaveLength(14);
    const last = out.days[13];
    expect(last).toEqual({
      date: '2026-12-13',
      submissions: 8,
      matched: 5,
      review: 2,
      errors: { UNMATCHED: 2, REJECTED_PHONE_MISMATCH: 1 },
      photoSubmitted: 0,
      photoApproved: 0,
      photoRejected: 0,
      top: { view: 0, form: 0, camera: 0, manual: 0, decoded: 0 },
    });
    expect(out.days[12]).toMatchObject({ date: '2026-12-12', submissions: 3, matched: 3, photoSubmitted: 4, photoApproved: 3, photoRejected: 1 });
    expect(out.days[0]).toMatchObject({ submissions: 0, errors: {} });
    expect(out.to).toBe(NOW.toISOString());
  });

  it('DTO chỉ có số đếm: không khoá nào chứa SĐT/tên/mã/userId', async () => {
    const out = await loadExternalClaimDailyFunnel(fakePrisma({ attempts: [{ day: '2026-12-13', result: 'MATCHED', n: 1n }] }), NOW);
    expect(JSON.stringify(out)).not.toMatch(/phone|userId|code"|name/i);
  });
});

describe('ExternalClaimDailyFunnelCache', () => {
  it('giữ kết quả trong TTL, tính lại sau đó, bỏ cache khi lỗi', async () => {
    const cache = new ExternalClaimDailyFunnelCache(1000);
    const v = { from: 'a', to: 'b', days: [] };
    const compute = jest.fn().mockResolvedValue(v);
    await cache.get(new Date(0), compute);
    await cache.get(new Date(500), compute);
    expect(compute).toHaveBeenCalledTimes(1);
    await cache.get(new Date(1500), compute);
    expect(compute).toHaveBeenCalledTimes(2);
    const bad = new ExternalClaimDailyFunnelCache(1000);
    const fail = jest.fn().mockRejectedValue(new Error('x'));
    await expect(bad.get(new Date(0), fail)).rejects.toThrow('x');
    await expect(bad.get(new Date(10), fail)).rejects.toThrow('x');
    expect(fail).toHaveBeenCalledTimes(2);
  });
});
