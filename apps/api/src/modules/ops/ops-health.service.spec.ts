import { Logger } from '@nestjs/common';
import { OpsHealthService } from './ops-health.service';
import { recordWebhookDelivery, WEBHOOK_STATE_KEY } from './ops-state';
import { opsAlertSummary, type OpsProblem } from './ops-alerts';

const HOOK_URL = 'https://hooks.slack.com/services/T0/B0/SECRETTOKEN';

interface Row {
  key: string;
  lastOkAt: Date | null;
  lastErrorAt: Date | null;
  lastError: string | null;
  detail: unknown;
  alertSince: Date | null;
  alertedAt: Date | null;
}

/** Hàng ops_health_states trong bộ nhớ: đủ findUnique/upsert cho kênh webhook và trí nhớ chống báo lặp. */
function fakePrisma() {
  const rows = new Map<string, Row>();
  return {
    rows,
    opsHealthState: {
      findUnique: async ({ where }: { where: { key: string } }) => rows.get(where.key) ?? null,
      upsert: async ({ where, create, update }: { where: { key: string }; create: Partial<Row>; update: Partial<Row> }) => {
        const cur = rows.get(where.key);
        const base: Row = { key: where.key, lastOkAt: null, lastErrorAt: null, lastError: null, detail: null, alertSince: null, alertedAt: null };
        rows.set(where.key, { ...(cur ?? { ...base, ...create }), ...(cur ? update : {}) });
      },
    },
  };
}

const problem: OpsProblem = { key: 'queue.failed', message: 'Hàng đợi có job lỗi', severity: 'warning' } as unknown as OpsProblem;

function build(env: Record<string, string>, send: jest.Mock) {
  const prisma = fakePrisma();
  const svc = new OpsHealthService(prisma as never, { get: (k: string) => env[k] ?? '' } as never, [], undefined, undefined, undefined, send as never);
  jest.spyOn(svc, 'snapshot').mockImplementation(
    async (now = new Date()) =>
      ({
        generatedAt: now.toISOString(),
        thresholds: { repeatHours: 6 },
        problems: [problem],
      }) as never,
  );
  return { svc, prisma };
}

describe('OpsHealthService — kênh webhook báo động (R6-ADMIN-4)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  const channel = async (svc: OpsHealthService) =>
    (await (svc as unknown as { webhookChannel(): Promise<Record<string, unknown>> }).webhookChannel()) as Record<string, unknown>;

  it('chưa đặt OPS_ALERT_WEBHOOK_URL: kênh DISABLED, không lỗi, không ghi gì', async () => {
    const send = jest.fn();
    const { svc, prisma } = build({}, send);
    await svc.checkAndAlert(new Date());
    expect(send).not.toHaveBeenCalled();
    expect(await channel(svc)).toMatchObject({ state: 'DISABLED', lastOkAt: null, lastErrorAt: null, lastErrorKind: null, lastErrorHint: null });
    expect(prisma.rows.has(WEBHOOK_STATE_KEY)).toBe(false);
  });

  it('gửi được: READY, ghi lastOkAt, không có lỗi', async () => {
    const send = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    const { svc } = build({ OPS_ALERT_WEBHOOK_URL: HOOK_URL }, send);
    const t0 = new Date('2026-10-15T10:00:00Z');
    await svc.checkAndAlert(t0);
    expect(await channel(svc)).toMatchObject({ state: 'READY', lastOkAt: t0.toISOString(), lastErrorAt: null, lastErrorKind: null, lastErrorHint: null });
  });

  it('HTTP 410: ghi lỗi PERMANENT kèm gợi ý kiểm tra OPS_ALERT_WEBHOOK_URL, không gửi lại ở lượt sau, không lộ URL', async () => {
    const send = jest.fn().mockResolvedValue({ ok: false, status: 410 });
    const { svc, prisma } = build({ OPS_ALERT_WEBHOOK_URL: HOOK_URL }, send);
    const t0 = new Date('2026-10-15T10:00:00Z');
    await svc.checkAndAlert(t0);
    const ch = await channel(svc);
    expect(ch).toMatchObject({ state: 'READY', lastError: 'HTTP 410', lastErrorKind: 'PERMANENT', lastErrorAt: t0.toISOString() });
    expect(String(ch.lastErrorHint)).toContain('OPS_ALERT_WEBHOOK_URL');
    expect(JSON.stringify(ch)).not.toContain('SECRETTOKEN');
    expect(JSON.stringify([...prisma.rows.values()])).not.toContain('SECRETTOKEN');

    await svc.checkAndAlert(new Date(t0.getTime() + 5 * 60_000));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('HTTP 503 và lỗi mạng: lỗi TRANSIENT, không có gợi ý "dừng gửi", gửi lại ở lượt sau; URL trong thông báo lỗi bị che', async () => {
    const send = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockRejectedValueOnce(new Error(`connect ECONNREFUSED ${HOOK_URL}`));
    const { svc } = build({ OPS_ALERT_WEBHOOK_URL: HOOK_URL }, send);
    const t0 = new Date('2026-10-15T10:00:00Z');
    await svc.checkAndAlert(t0);
    expect(await channel(svc)).toMatchObject({ lastError: 'HTTP 503', lastErrorKind: 'TRANSIENT', lastErrorHint: null });
    await svc.checkAndAlert(new Date(t0.getTime() + 5 * 60_000));
    expect(send).toHaveBeenCalledTimes(2);
    const ch = await channel(svc);
    expect(ch).toMatchObject({ lastErrorKind: 'TRANSIENT' });
    expect(String(ch.lastError)).toContain('[webhook]');
    expect(JSON.stringify(ch)).not.toContain('SECRETTOKEN');
  });

  it('lỗi cũ giữ nguyên khi gửi được lại: lastOkAt mới hơn lastErrorAt để màn hình biết đã ổn', async () => {
    const send = jest.fn().mockResolvedValueOnce({ ok: false, status: 503 }).mockResolvedValueOnce({ ok: true, status: 200 });
    const { svc } = build({ OPS_ALERT_WEBHOOK_URL: HOOK_URL }, send);
    const t0 = new Date('2026-10-15T10:00:00Z');
    const t1 = new Date(t0.getTime() + 5 * 60_000);
    await svc.checkAndAlert(t0);
    await svc.checkAndAlert(t1);
    expect(await channel(svc)).toMatchObject({ lastErrorAt: t0.toISOString(), lastOkAt: t1.toISOString(), lastErrorKind: null, lastErrorHint: null });
  });

  it('đã gửi được lại sau lỗi vĩnh viễn: API không còn trả loại lỗi/gợi ý của lần hỏng cũ', async () => {
    const { svc } = build({ OPS_ALERT_WEBHOOK_URL: HOOK_URL }, jest.fn());
    const t0 = new Date('2026-10-15T10:00:00Z');
    await recordWebhookDelivery((svc as unknown as { prisma: never }).prisma, { ok: false, error: 'HTTP 410', kind: 'PERMANENT' }, t0);
    expect(await channel(svc)).toMatchObject({ lastErrorKind: 'PERMANENT' });
    await recordWebhookDelivery((svc as unknown as { prisma: never }).prisma, { ok: true }, new Date(t0.getTime() + 60_000));
    expect(await channel(svc)).toMatchObject({ lastErrorKind: null, lastErrorHint: null, lastError: 'HTTP 410' });
  });

  it('hai lượt cron chạy song song không làm hỏng trạng thái kênh: vẫn ra một trạng thái hợp lệ', async () => {
    const send = jest.fn().mockResolvedValue({ ok: false, status: 410 });
    const { svc } = build({ OPS_ALERT_WEBHOOK_URL: HOOK_URL }, send);
    const t0 = new Date('2026-10-15T10:00:00Z');
    await Promise.all([svc.checkAndAlert(t0), svc.checkAndAlert(t0)]);
    expect(await channel(svc)).toMatchObject({ state: 'READY', lastErrorKind: 'PERMANENT' });
  });
});

describe('OpsHealthService.cronJobs (mục Tác vụ nền của màn sức khoẻ)', () => {
  const row = { job: 'A.x', lastStartedAt: 'a', lastFinishedAt: 'b', lastSuccessAt: null, lastErrorAt: 'c', lastError: 'Error: e', consecutiveFailures: 2, lastDurationMs: 5 };

  it('trả các dòng cron_runs', async () => {
    const svc = new OpsHealthService({} as never, {} as never, [], undefined, undefined, undefined, undefined, undefined, { list: async () => [row] } as never);
    await expect(svc.cronJobs()).resolves.toEqual([row]);
  });

  it('đọc bảng lỗi (chưa migrate…) thì trả rỗng, không làm hỏng cả màn', async () => {
    const svc = new OpsHealthService({} as never, {} as never, [], undefined, undefined, undefined, undefined, undefined, { list: async () => Promise.reject(new Error('no table')) } as never);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await expect(svc.cronJobs()).resolves.toEqual([]);
  });

  it('thiếu CronRunService: rỗng', async () => {
    const svc = new OpsHealthService({} as never, {} as never, []);
    await expect(svc.cronJobs()).resolves.toEqual([]);
  });
});

describe('cron thoát sớm vì chạy chồng', () => {
  it('OpsHealthService.handleCron báo SKIPPED cho sổ cron', async () => {
    const { setCronRunSink } = await import('../../common/cron-run/track-cron');
    const reports: { outcome: string }[] = [];
    setCronRunSink({ record: (r) => void reports.push(r) });
    const svc = new OpsHealthService({} as never, {} as never, []);
    (svc as unknown as { running: boolean }).running = true;
    await svc.handleCron();
    setCronRunSink(undefined);
    expect(reports).toEqual([expect.objectContaining({ outcome: 'SKIPPED' })]);
  });
});

describe('OpsHealthService.pageFreezeProblems (trang đứng trên máy khách, cờ ops.page_freeze_alert_enabled)', () => {
  const NOW = new Date('2026-12-25T10:00:00Z');
  const build = (flag: unknown, rows: unknown[] | Error) => {
    const $queryRaw = jest.fn(async () => {
      if (rows instanceof Error) throw rows;
      return rows;
    });
    const sysConfig = { get: jest.fn(async (_k: string, d: unknown) => (flag === undefined ? d : flag)) };
    return { svc: new OpsHealthService({ $queryRaw } as never, { get: () => '' } as never, [], sysConfig as never), $queryRaw };
  };

  it('cờ chưa đặt, tắt hay giá trị lạ: không truy vấn, không báo', async () => {
    for (const flag of [undefined, false, 'true', 1]) {
      const { svc, $queryRaw } = build(flag, [{ route: '/', samples: 9, frozen: 9, frozenSignedIn: 9, worstMs: 9_000 }]);
      expect(await svc.pageFreezeProblems(NOW)).toEqual([]);
      expect($queryRaw).not.toHaveBeenCalled();
    }
  });

  it('cờ bật: mỗi trang một sự cố riêng, lời ngắn có số lượt, số đã đăng nhập và lần lâu nhất', async () => {
    const { svc } = build(true, [
      { route: '/', samples: 120, frozen: 4, frozenSignedIn: 3, worstMs: 26_800 },
      { route: '/san-pham/:slug', samples: 40, frozen: 3, frozenSignedIn: 0, worstMs: 2_400 },
    ]);
    const out = await svc.pageFreezeProblems(NOW);
    expect(out.map((p) => p.key)).toEqual(['web.freeze:/', 'web.freeze:/san-pham/:slug']);
    expect(out[0]!.message).toContain('Web đứng ở trang / · 4 lượt quá 2 giây trong 24 giờ, 3 đã đăng nhập, lâu nhất 27 giây');
    // Tin trong app khi có nhiều sự cố chỉ giữ tên từng loại: tên phải nói được trang nào.
    expect(opsAlertSummary(out, 200)).toContain('Web đứng ở trang /, Web đứng ở trang /san-pham/:slug');
    for (const p of out) expect(p.message.length).toBeLessThanOrEqual(180);
  });

  it('lỗi đọc DB: ghi log, không làm hỏng màn sức khoẻ', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { svc } = build(true, new Error('db'));
    await expect(svc.pageFreezeProblems(NOW)).resolves.toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('OpsHealthService.zaloTokenProblems (hạn token Zalo OA)', () => {
  const NOW = new Date('2026-10-28T10:00:00Z');
  const H = 3_600_000;
  const iso = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

  function build(store: Record<string, string>, env: Record<string, string> = {}) {
    const prisma = { systemConfig: { findUnique: jest.fn(async ({ where: { key } }: { where: { key: string } }) => (key in store ? { value: store[key] } : null)) } };
    const svc = new OpsHealthService(prisma as never, { get: (k: string) => env[k] ?? '' } as never, []);
    return { svc, prisma };
  }
  const configured = { 'zalo.oa_access_token': 'acc' };

  it('còn 2 giờ mà ZNS đã cấu hình → cảnh báo zalo.oa_token', async () => {
    const { svc } = build({ ...configured, 'zalo.oa_token_expires_at': iso(2 * H) });
    const out = await svc.zaloTokenProblems(NOW);
    expect(out).toHaveLength(1);
    expect(out[0]!.key).toBe('zalo.oa_token');
    expect(out[0]!.message).toContain('2 giờ');
  });

  it('đã quá hạn → cảnh báo nói rõ đã hết hạn', async () => {
    const { svc } = build({ ...configured, 'zalo.oa_token_expires_at': iso(-1 * H) });
    const out = await svc.zaloTokenProblems(NOW);
    expect(out).toHaveLength(1);
    expect(out[0]!.message).toContain('đã hết hạn');
  });

  it('token trong env (chưa từng làm mới) cũng tính là đã cấu hình', async () => {
    const { svc } = build({ 'zalo.oa_token_expires_at': iso(1 * H) }, { ZALO_OA_ACCESS_TOKEN: 'env-acc' });
    expect(await svc.zaloTokenProblems(NOW)).toHaveLength(1);
  });

  it('còn 4 giờ (cron còn lượt thử) → không cảnh báo', async () => {
    const { svc } = build({ ...configured, 'zalo.oa_token_expires_at': iso(4 * H) });
    expect(await svc.zaloTokenProblems(NOW)).toEqual([]);
  });

  it('chưa cấu hình ZNS (không có access token nào) → không cảnh báo dù hạn cũ còn trong DB', async () => {
    const { svc } = build({ 'zalo.oa_token_expires_at': iso(-5 * H) });
    expect(await svc.zaloTokenProblems(NOW)).toEqual([]);
  });

  it('OPS-01: có token mà chưa có mốc hạn hợp lệ → 1 problem zalo.oa_token (chưa từng làm mới được)', async () => {
    for (const store of [configured, { ...configured, 'zalo.oa_token_expires_at': 'không-phải-ngày' }]) {
      const out = await build(store).svc.zaloTokenProblems(NOW);
      expect(out).toHaveLength(1);
      expect(out[0]!.key).toBe('zalo.oa_token');
      expect(out[0]!.message).toContain('chưa được làm mới');
    }
    expect(await build({}, { ZALO_OA_ACCESS_TOKEN: 'env-acc' }).svc.zaloTokenProblems(NOW)).toHaveLength(1);
    expect(await build({}).svc.zaloTokenProblems(NOW)).toEqual([]);
  });

  describe('vừa cấu hình token, chưa tới lượt cron đầu (báo động giả tối đa 6 giờ)', () => {
    const cronRow = (lastOutcome: string) => ({ job: 'ZaloOaTokenCron.refresh', lastOutcome });
    function withCron(rows: unknown[], store: Record<string, string> = configured) {
      const prisma = { systemConfig: { findUnique: jest.fn(async ({ where: { key } }: { where: { key: string } }) => (key in store ? { value: store[key] } : null)) } };
      return new OpsHealthService(prisma as never, { get: () => '' } as never, [], undefined, undefined, undefined, undefined, undefined, { list: async () => rows } as never);
    }

    it('chưa có dòng cron nào hoặc lượt gần nhất OK → chưa báo', async () => {
      expect(await withCron([]).zaloTokenProblems(NOW)).toEqual([]);
      expect(await withCron([cronRow('OK')]).zaloTokenProblems(NOW)).toEqual([]);
      expect(await withCron([cronRow('SKIPPED')]).zaloTokenProblems(NOW)).toEqual([]);
    });

    it('tiến trình chạy quá 7 giờ mà vẫn chưa có mốc hạn (cron không bao giờ chạy: tắt cron, mất lease leader) → vẫn báo, dù không có dòng cron nào', async () => {
      const uptime = jest.spyOn(process, 'uptime').mockReturnValue(7 * 3600 + 60);
      try {
        for (const rows of [[], [cronRow('OK')], [cronRow('SKIPPED')]]) {
          const out = await withCron(rows).zaloTokenProblems(NOW);
          expect(out).toHaveLength(1);
          expect(out[0]!.message).toContain('chưa được làm mới');
        }
        uptime.mockReturnValue(5 * 3600);
        expect(await withCron([]).zaloTokenProblems(NOW)).toEqual([]);
      } finally {
        uptime.mockRestore();
      }
    });

    it('mốc chờ tính từ lúc token được nhập vào SystemConfig, không phải từ lúc tiến trình khởi động lại', async () => {
      const withRow = (updatedAt: Date) => {
        const prisma = { systemConfig: { findUnique: jest.fn(async ({ where: { key } }: { where: { key: string } }) => (key === 'zalo.oa_access_token' ? { value: 'acc', updatedAt } : null)) } };
        return new OpsHealthService(prisma as never, { get: () => '' } as never, [], undefined, undefined, undefined, undefined, undefined, { list: async () => [cronRow('OK')] } as never);
      };
      const uptime = jest.spyOn(process, 'uptime');
      try {
        uptime.mockReturnValue(60);
        const stale = await withRow(new Date(NOW.getTime() - 8 * H)).zaloTokenProblems(NOW);
        expect(stale).toHaveLength(1);
        uptime.mockReturnValue(20 * 3600);
        expect(await withRow(new Date(NOW.getTime() - 1 * H)).zaloTokenProblems(NOW)).toEqual([]);
      } finally {
        uptime.mockRestore();
      }
    });

    it('lượt cron gần nhất đã lỗi mà vẫn chưa có mốc hạn → báo "chưa từng được làm mới"', async () => {
      for (const outcome of ['ERRORS', 'THREW']) {
        const out = await withCron([cronRow(outcome)]).zaloTokenProblems(NOW);
        expect(out).toHaveLength(1);
        expect(out[0]!.message).toContain('chưa được làm mới');
      }
    });

    it('đã có mốc hạn thì cách xét hạn như cũ, không phụ thuộc cron', async () => {
      const out = await withCron([cronRow('OK')], { ...configured, 'zalo.oa_token_expires_at': iso(2 * H) }).zaloTokenProblems(NOW);
      expect(out).toHaveLength(1);
      expect(out[0]!.message).toContain('2 giờ');
    });
  });

  it('đọc DB lỗi → không làm hỏng màn sức khoẻ, trả rỗng', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const svc = new OpsHealthService({ systemConfig: { findUnique: async () => Promise.reject(new Error('db down')) } } as never, { get: () => '' } as never, []);
    await expect(svc.zaloTokenProblems(NOW)).resolves.toEqual([]);
  });
});

describe('OpsHealthService.znsHealth (tin ZNS hỏng 24 giờ)', () => {
  const NOW = new Date('2026-11-03T03:00:00Z');
  const call = (svc: OpsHealthService) => (svc as unknown as { znsHealth(n: Date): Promise<{ failed24h: number; topError: string | null }> }).znsHealth(NOW);

  it('đếm FAILED kênh ZNS 24 giờ gần nhất và lấy lỗi gặp nhiều nhất', async () => {
    const count = jest.fn().mockResolvedValue(7);
    const groupBy = jest.fn().mockResolvedValue([{ error: 'ZNS lỗi -124: token hết hạn', _count: { _all: 6 } }]);
    const svc = new OpsHealthService({ notificationLog: { count, groupBy } } as never, { get: () => '' } as never, []);
    expect(await call(svc)).toEqual({ failed24h: 7, topError: 'ZNS lỗi -124: token hết hạn' });
    const where = count.mock.calls[0][0].where;
    expect(where).toMatchObject({ channel: 'ZNS', status: 'FAILED' });
    expect(where.sentAt.gte).toEqual(new Date(NOW.getTime() - 24 * 3_600_000));
  });

  it('đọc DB lỗi → trả 0, không làm hỏng màn sức khoẻ', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const svc = new OpsHealthService({ notificationLog: { count: async () => Promise.reject(new Error('db')), groupBy: async () => [] } } as never, { get: () => '' } as never, []);
    expect(await call(svc)).toEqual({ failed24h: 0, topError: null });
  });
});

describe('OpsHealthService.pancakeHealth — danh sách đơn kẹt mang cờ "Đẩy lại Pancake" (cùng vị từ với retryPushByAdmin)', () => {
  const base = {
    id: 'o1',
    code: 'TUBU1',
    type: 'RETAIL',
    fulfiller: 'TUBU',
    status: 'CONFIRMED',
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    createdAt: new Date('2026-10-01T00:00:00Z'),
    pancakeOrderId: null,
    pancakePushStatus: 'STALE',
    pancakePushAttempts: 0,
    pancakeLastAttemptAt: null,
    pancakeSyncError: null,
    pancakeErrorKind: null,
    hasRecyclingPickup: false,
    gomdonOrderId: null,
    gomdonPartnerCode: null,
    gomdonStatus: null,
    items: [{ backorderedQty: 0 }],
  };

  const run = async (rows: unknown[]) => {
    const findMany = jest.fn(async (args: { select?: Record<string, unknown> }) => (args.select && 'pancakePushStatus' in args.select ? rows : []));
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ at: null }]),
      pancakeWebhookEvent: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      order: { count: jest.fn().mockResolvedValue(rows.length), findMany, groupBy: jest.fn().mockResolvedValue([]) },
      opsHealthState: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const svc = new OpsHealthService(prisma as never, { get: () => '' } as never, []);
    const t = { unsyncedMinutes: 30 } as never;
    const out = (await (svc as unknown as { pancakeHealth(now: Date, t: unknown): Promise<{ stuckOrders: Record<string, unknown>[] }> }).pancakeHealth(new Date('2026-11-05T00:00:00Z'), t));
    return { out, findMany };
  };

  it('NOW / WAIT (kèm việc đang chờ) / NEVER theo cổng đẩy, không lộ cột phụ dùng để tính', async () => {
    const { out } = await run([
      base,
      { ...base, id: 'o2', code: 'TUBU2', type: 'DEALER', items: [{ backorderedQty: 3 }] },
      { ...base, id: 'o3', code: 'TUBU3', hasRecyclingPickup: true, gomdonStatus: 'CREATING' },
      { ...base, id: 'o4', code: 'TUBU4', paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID' },
      { ...base, id: 'o5', code: 'TUBU5', fulfiller: 'MERCHANT' },
    ]);
    expect(out.stuckOrders.map((o) => [o.code, o.pancakeRetry, o.pancakeRetryWaitingFor])).toEqual([
      ['TUBU1', 'NOW', null],
      ['TUBU2', 'WAIT', 'đủ hàng đặt trước'],
      ['TUBU3', 'WAIT', 'vận đơn Gomdon'],
      ['TUBU4', 'WAIT', 'khách thanh toán'],
      ['TUBU5', 'NEVER', null],
    ]);
    for (const o of out.stuckOrders) {
      for (const hidden of ['type', 'fulfiller', 'paymentMethod', 'paymentStatus', 'hasRecyclingPickup', 'gomdonOrderId', 'gomdonPartnerCode', 'gomdonStatus', 'items', 'pancakePushClaimedAt']) {
        expect(o).not.toHaveProperty(hidden);
      }
      expect(o).toMatchObject({ pancakePushStatus: 'STALE', status: 'CONFIRMED' });
    }
  });

  it('truy vấn đơn kẹt lấy đủ cột của cổng đẩy (kể cả dòng hàng đặt trước)', async () => {
    const { findMany } = await run([base]);
    const call = findMany.mock.calls.find(([a]) => a.select && 'pancakePushStatus' in a.select)![0];
    expect(call.select).toMatchObject({
      type: true,
      fulfiller: true,
      paymentMethod: true,
      paymentStatus: true,
      hasRecyclingPickup: true,
      gomdonOrderId: true,
      gomdonPartnerCode: true,
      gomdonStatus: true,
      items: { select: { backorderedQty: true } },
    });
  });
});

describe('OpsHealthService.pancakeHealth — cờ "Đẩy lại đơn tạm lỗi" (bulkRetry) trên đơn kẹt (W22-02)', () => {
  const row = (patch: Record<string, unknown>) => ({
    id: 'o1',
    code: 'TUBU1',
    type: 'RETAIL',
    fulfiller: 'TUBU',
    status: 'CONFIRMED',
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    createdAt: new Date('2026-10-01T00:00:00Z'),
    pancakeOrderId: null,
    pancakePushStatus: 'FAILED',
    pancakePushAttempts: 5,
    pancakeLastAttemptAt: null,
    pancakeSyncError: 'Pancake trả 502',
    pancakeErrorKind: 'TRANSIENT',
    pancakePushClaimedAt: null,
    hasRecyclingPickup: false,
    gomdonOrderId: null,
    gomdonPartnerCode: null,
    gomdonStatus: null,
    items: [{ backorderedQty: 0 }],
    ...patch,
  });
  const run = async (rows: unknown[], configured = true) => {
    const findMany = jest.fn(async (args: { select?: Record<string, unknown> }) => (args.select && 'pancakePushStatus' in args.select ? rows : []));
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ at: null }]),
      pancakeWebhookEvent: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      order: { count: jest.fn().mockResolvedValue(rows.length), findMany, groupBy: jest.fn().mockResolvedValue([]) },
      opsHealthState: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const env = { get: (k: string) => (configured && (k === 'PANCAKE_API_KEY' || k === 'PANCAKE_SHOP_ID') ? 'x' : '') };
    const svc = new OpsHealthService(prisma as never, env as never, []);
    const out = await (svc as unknown as { pancakeHealth(now: Date, t: unknown): Promise<{ stuckOrders: Record<string, unknown>[] }> }).pancakeHealth(
      new Date('2026-11-05T00:00:00Z'),
      { unsyncedMinutes: 30 },
    );
    return out.stuckOrders.map((o) => [o.code, o.bulkRetry]);
  };

  it('chỉ TRANSIENT / CONFIG_RECHECK, cổng đẩy NOW, chưa quá hạn tự đẩy, Pancake đã cấu hình', async () => {
    const rows = [
      row({}),
      row({ id: 'o2', code: 'RECHECK', pancakeErrorKind: 'CONFIG_RECHECK' }),
      row({ id: 'o3', code: 'DATA', pancakeErrorKind: 'DATA' }),
      row({ id: 'o4', code: 'CONFIG', pancakeErrorKind: 'CONFIG' }),
      row({ id: 'o5', code: 'STALE', pancakePushStatus: 'STALE' }),
      row({ id: 'o6', code: 'WAITPAY', paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID' }),
      row({ id: 'o7', code: 'NOKIND', pancakeErrorKind: null }),
      // Lượt đẩy còn giữ quyền (PUSHING trong hạn thuê) / lệnh tạo vừa gửi trong cửa sổ chờ: nút bấm chỉ nhận 409, không hiện.
      row({ id: 'o8', code: 'PUSHING', pancakePushStatus: 'PUSHING', pancakeLastAttemptAt: new Date('2026-11-04T23:59:30Z') }),
      row({ id: 'o9', code: 'SETTLING', pancakePushClaimedAt: new Date('2026-11-04T23:58:00Z') }),
      row({ id: 'o10', code: 'OLDCLAIM', pancakePushClaimedAt: new Date('2026-11-04T23:50:00Z') }),
    ];
    expect(await run(rows)).toEqual([
      ['TUBU1', true],
      ['RECHECK', true],
      ['DATA', false],
      ['CONFIG', false],
      ['STALE', false],
      ['WAITPAY', false],
      ['NOKIND', false],
      ['PUSHING', false],
      ['SETTLING', false],
      ['OLDCLAIM', true],
    ]);
    expect((await run(rows, false)).every(([, b]) => b === false)).toBe(true);
  });
});

describe('OpsHealthService.orderHealth — đơn giao quá cửa sổ cron được gắn cờ stale để mở đúng đơn chạy tay (W22-02)', () => {
  it('stale theo cùng mốc 14 ngày với deliveredEffectsStaleWhere; vẫn giữ id/code/deliveredAt', async () => {
    const now = new Date('2026-11-20T00:00:00Z');
    const old = new Date(now.getTime() - 15 * 86_400_000);
    const edge = new Date(now.getTime() - 14 * 86_400_000);
    const fresh = new Date(now.getTime() - 2 * 86_400_000);
    const prisma = {
      order: {
        count: jest.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(1),
        findMany: jest.fn().mockResolvedValue([
          { id: 'a', code: 'OLD', deliveredAt: old },
          { id: 'b', code: 'EDGE', deliveredAt: edge },
          { id: 'c', code: 'FRESH', deliveredAt: fresh },
        ]),
      },
    };
    const svc = new OpsHealthService(prisma as never, { get: () => '' } as never, []);
    const out = await (svc as unknown as { orderHealth(now: Date): Promise<{ deliveredEffectsStale: number; deliveredEffectsOrders: Record<string, unknown>[] }> }).orderHealth(now);
    expect(out.deliveredEffectsStale).toBe(1);
    expect(out.deliveredEffectsOrders).toEqual([
      { id: 'a', code: 'OLD', deliveredAt: old, stale: true },
      { id: 'b', code: 'EDGE', deliveredAt: edge, stale: false },
      { id: 'c', code: 'FRESH', deliveredAt: fresh, stale: false },
    ]);
  });
});
