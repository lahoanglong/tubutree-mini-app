import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SCHEDULE_CRON_OPTIONS } from '@nestjs/schedule/dist/schedule.constants';
import { firstLogLine } from '../../common/cron-run/cron-aware-logger';
import { DataRetentionService, PERF_VITALS_DAYS, RETENTION_POLICY, resolveRetentionDays } from './data-retention.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';

jest.mock('../../common/cron-leader/run-exclusive');

const NOW = new Date('2026-10-10T20:00:00.000Z');
const DAY = 86_400_000;

function make(opts: { locked?: boolean; config?: Record<string, unknown>; batchCounts?: number[] } = {}) {
  (runExclusive as jest.Mock).mockImplementation(holdsLease(opts.locked ?? true));
  const queue = [...(opts.batchCounts ?? [])];
  const prisma = {
    $executeRaw: jest.fn(async () => queue.shift() ?? 0),
  };
  const systemConfig = {
    get: jest.fn(async (key: string, fallback: unknown) => (opts.config && key in opts.config ? opts.config[key] : fallback)),
  };
  const svc = new DataRetentionService(prisma as unknown as PrismaService, systemConfig as unknown as SystemConfigService);
  return { svc, prisma, systemConfig };
}

/** Ghép câu SQL Prisma.sql đã truyền vào $executeRaw thành chuỗi + tham số để assert. */
function call(prisma: { $executeRaw: jest.Mock }, i: number) {
  const [strings, ...values] = prisma.$executeRaw.mock.calls[i] as [TemplateStringsArray, ...unknown[]];
  return { strings, values };
}

/** Gom mọi Date trong tham số (kể cả trong Prisma.Sql lồng nhau). */
function datesIn(values: unknown[]): Date[] {
  return values.flatMap((v) => {
    if (v instanceof Date) return [v];
    if (v && typeof v === 'object' && 'values' in v) return datesIn((v as { values: unknown[] }).values);
    return [];
  });
}

describe('DataRetentionService (C-046)', () => {
  it('@Cron chạy theo giờ Việt Nam, ngoài giờ cao điểm (04:30)', () => {
    const meta = Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, DataRetentionService.prototype.handleCron);
    expect(meta).toMatchObject({ timeZone: 'Asia/Ho_Chi_Minh', cronTime: '0 30 4 * * *' });
  });

  it('TTL mặc định đúng quyết định Q-21: 395 ngày / 180 / 90 / 30', () => {
    expect(RETENTION_POLICY.analytics_events.defaultDays).toBe(395);
    expect(RETENTION_POLICY.notification_logs.defaultDays).toBe(180);
    expect(RETENTION_POLICY.webhook_events.defaultDays).toBe(90);
    expect(RETENTION_POLICY.refresh_tokens.defaultDays).toBe(30);
    expect(RETENTION_POLICY.cashback_clicks.defaultDays).toBe(180);
  });

  describe('resolveRetentionDays', () => {
    it('giá trị không phải số → mặc định', () => {
      expect(resolveRetentionDays('notification_logs', 'abc')).toBe(180);
      expect(resolveRetentionDays('notification_logs', null)).toBe(180);
      expect(resolveRetentionDays('notification_logs', Number.NaN)).toBe(180);
    });
    it('đặt 0/âm/quá thấp → kẹp về sàn, không xoá sạch bảng', () => {
      expect(resolveRetentionDays('notification_logs', 0)).toBe(30);
      expect(resolveRetentionDays('analytics_events', -5)).toBe(90);
      expect(resolveRetentionDays('refresh_tokens', 1)).toBe(7);
      expect(resolveRetentionDays('webhook_events', 3)).toBe(14);
    });
    it('giá trị hợp lệ được giữ (làm tròn xuống)', () => {
      expect(resolveRetentionDays('notification_logs', 200.7)).toBe(200);
    });
  });

  it('không giành được khoá lượt chạy → bỏ qua, không xoá gì', async () => {
    const { svc, prisma } = make({ locked: false });
    expect(await svc.runAll({ now: NOW })).toEqual({ skipped: 'LOCKED' });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('đang chạy chồng trong cùng instance → bỏ qua', async () => {
    const { svc } = make();
    let release!: () => void;
    (runExclusive as jest.Mock).mockImplementationOnce(() => new Promise((r) => (release = () => r({ acquired: true, value: { deleted: {}, truncated: false } }))));
    const first = svc.runAll({ now: NOW });
    expect(await svc.runAll({ now: NOW })).toEqual({ skipped: 'RUNNING' });
    release();
    await first;
  });

  it('xoá đủ các bảng và xoá SĐT đơn ngoài app, mốc cắt = now - số ngày TTL cấu hình', async () => {
    const { svc, prisma } = make({ config: { 'retention.notification_logs_days': 60 } });
    const res = await svc.runAll({ now: NOW, pauseMs: 0 });
    expect(res).toEqual({
      deleted: {
        analytics_events: 0,
        'analytics_events.perf_vitals': 0,
        notification_logs: 0,
        pancake_webhook_events: 0,
        gomdon_webhook_events: 0,
        oa_inbound_messages: 0,
        'external_orders.phone': 0,
        'external_orders.phone_after_final': 0,
        'external_points_claims.order_phone': 0,
        'external_claim_attempts.guest': 0,
        'external_photo_claims.photos': 0,
        refresh_tokens: 0,
        support_messages: 0,
        support_forwards: 0,
        support_recall_tombstones: 0,
        cashback_clicks: 0,
      },
      truncated: false,
    });
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(16);
    const cutoffs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((i) => datesIn(call(prisma, i).values)[0]!.getTime());
    expect(cutoffs).toEqual([
      NOW.getTime() - 395 * DAY,
      NOW.getTime() - 90 * DAY,
      NOW.getTime() - 60 * DAY,
      NOW.getTime() - 90 * DAY,
      NOW.getTime() - 90 * DAY,
      NOW.getTime() - 90 * DAY,
      NOW.getTime() - 90 * DAY,
      NOW.getTime() - 7 * DAY,
      NOW.getTime() - 7 * DAY,
      NOW.getTime() - 90 * DAY,
      NOW.getTime() - 7 * DAY,
      NOW.getTime() - 30 * DAY,
      NOW.getTime() - 365 * DAY,
      NOW.getTime() - 365 * DAY,
      NOW.getTime() - 2 * DAY,
      NOW.getTime() - 180 * DAY,
    ]);
  });

  it('ảnh đơn tích điểm (R52): bỏ ảnh 7 ngày sau khi nhân viên đã quyết (giữ điểm, cộng, từ chối), giữ dòng; yêu cầu chờ duyệt không đụng', async () => {
    const { svc, prisma } = make();
    await svc.runAll({ now: NOW, pauseMs: 0 });
    const c = call(prisma, 10);
    const sql = [...c.strings, ...c.values.map((v) => (v as { sql?: string }).sql ?? '')].join(' ');
    expect(sql).toContain('UPDATE');
    expect(sql).not.toContain('DELETE');
    expect(sql).toContain(`"photos" = '{}'`);
    expect(sql).toContain("\"state\" IN ('HELD', 'CREDITED', 'VOIDED')");
    expect(datesIn(c.values)[0]!.getTime()).toBe(NOW.getTime() - 7 * DAY);
  });

  it('đơn ngoài app: chỉ xoá SĐT (UPDATE, giữ dòng), bỏ qua đơn còn claim chờ xử lý', async () => {
    const { svc, prisma } = make();
    await svc.runAll({ now: NOW, pauseMs: 0 });
    const c = call(prisma, 6);
    const sql = [...c.strings, ...c.values.map((v) => (v as { sql?: string }).sql ?? '')].join(' ');
    expect(sql).toContain('UPDATE');
    expect(sql).not.toContain('DELETE');
    expect(sql).toContain('"phone" = NULL');
    expect(sql).toContain('"phoneMask" = NULL');
    expect(sql).toContain('"phoneMask" IS NOT NULL');
    expect(sql).toContain("'PENDING', 'REVIEW', 'HELD_NO_MEMBER'");
  });

  it('SĐT đơn ngoài app xoá 7 ngày sau khi claim về trạng thái cuối (CREDITED, VOIDED, REVERSED, LAPSED), giữ dòng và 3 số cuối', async () => {
    const { svc, prisma } = make();
    await svc.runAll({ now: NOW, pauseMs: 0 });
    const c = call(prisma, 7);
    const sql = [...c.strings, ...c.values.map((v) => (v as { sql?: string }).sql ?? '')].join(' ');
    expect(sql).toContain('UPDATE');
    expect(sql).not.toContain('DELETE');
    expect(sql).toContain('"phone" = NULL');
    expect(sql).toContain("'CREDITED', 'VOIDED', 'REVERSED', 'LAPSED'");
    expect(sql).toContain('"phoneMask" = NULL');
    expect(sql).not.toContain('phoneLast3');
    expect(datesIn(c.values)[0]!.getTime()).toBe(NOW.getTime() - 7 * DAY);
  });

  it('bản chép SĐT trên claim chat (orderPhone) xoá cùng luật: claim xong 7 ngày, hoặc đơn đã mất SĐT; UPDATE, không xoá dòng', async () => {
    const { svc, prisma } = make();
    await svc.runAll({ now: NOW, pauseMs: 0 });
    const c = call(prisma, 8);
    const sql = [...c.strings, ...c.values.map((v) => (v as { sql?: string }).sql ?? '')].join(' ');
    expect(sql).toContain('UPDATE');
    expect(sql).not.toContain('DELETE');
    expect(sql).toContain('"orderPhone" = NULL');
    expect(sql).toContain("'CREDITED', 'VOIDED', 'REVERSED', 'LAPSED'");
    expect(sql).toContain('o."phone" IS NULL');
    // Đơn sàn che số luôn có phone NULL: claim quét vãng lai còn chờ không được mất SĐT theo nhánh này.
    expect(sql).toContain("\"kind\" <> 'SCAN' AND EXISTS");
    expect(datesIn(c.values)[0]!.getTime()).toBe(NOW.getTime() - 7 * DAY);
  });

  it('lượt quét khách vãng lai (guest:<SĐT>) đã xử lý xong thì xoá sau hạn webhook; lượt chờ tìm đơn còn mở giữ lại', async () => {
    const { svc, prisma } = make();
    await svc.runAll({ now: NOW, pauseMs: 0 });
    const c = call(prisma, 9);
    const sql = [...c.strings, ...c.values.map((v) => (v as { sql?: string }).sql ?? '')].join(' ');
    expect(sql).toContain('external_claim_attempts');
    expect(sql).not.toContain('UPDATE');
    expect(sql).toContain("LIKE 'guest:%'");
    expect(sql).toContain(`"result" <> 'UNMATCHED'`);
  });

  it('R61 C2: lượt vãng lai UNMATCHED còn mở có hạn trên: quá 2 lần hạn giữ webhook thì xoá dù chưa xử lý', async () => {
    const { svc, prisma } = make();
    await svc.runAll({ now: NOW, pauseMs: 0 });
    const c = call(prisma, 9);
    const { sql } = Prisma.sql(c.strings, ...c.values);
    expect(sql).toMatch(/"userId" LIKE 'guest:%' AND \(\("createdAt" < (\?|\$\d+) AND \("resolvedAt" IS NOT NULL OR "result" <> 'UNMATCHED'\)\) OR "createdAt" < (\?|\$\d+)\)/);
    expect(datesIn(c.values).map((d) => d.getTime())).toEqual([NOW.getTime() - 90 * DAY, NOW.getTime() - 180 * DAY]);
  });

  it('số đo tốc độ (web_vital, mini_vital) giữ 90 ngày dù analytics_events giữ lâu hơn, không chờ snapshot ngày', async () => {
    const { svc, prisma } = make({ config: { 'retention.analytics_events_days': 395 } });
    const res = await svc.runAll({ now: NOW, pauseMs: 0 });
    expect((res as { deleted: Record<string, number> }).deleted).toHaveProperty(['analytics_events.perf_vitals'], 0);
    const c = call(prisma, 1);
    const { sql, values } = Prisma.sql(c.strings, ...c.values);
    expect(sql).toMatch(/^\s*DELETE FROM "analytics_events"/);
    // Cùng danh sách tên với phễu mua (VITAL_EVENT_NAMES), đi qua tham số.
    expect(sql).toMatch(/"eventName" IN \((\?|\$\d+),\s*(\?|\$\d+)\)/);
    expect(values.filter((v) => typeof v === 'string')).toEqual(['web_vital', 'mini_vital']);
    expect(sql).not.toContain('retention_daily_snapshot');
    // Mốc theo giờ server; `occurredAt` máy khách tự khai (khai giờ tương lai thì không bao giờ bị dọn).
    expect(sql).toContain('"receivedAt" <');
    expect(sql).not.toContain('occurredAt');
    expect(new Set(datesIn(c.values).map((d) => d.getTime()))).toEqual(new Set([NOW.getTime() - PERF_VITALS_DAYS * DAY]));
    expect(PERF_VITALS_DAYS).toBe(90);
  });

  it('lặp theo lô tới khi lô nhỏ hơn batchSize, cộng dồn số dòng đã xoá', async () => {
    const { svc, prisma } = make({ batchCounts: [3, 3, 1] });
    const res = await svc.runAll({ now: NOW, batchSize: 3, pauseMs: 0 });
    expect(res).toMatchObject({ truncated: false });
    expect((res as { deleted: Record<string, number> }).deleted.analytics_events).toBe(7);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(3 + 15);
    expect(call(prisma, 0).values).toContain(3);
  });

  it('quá thời lượng cho phép → dừng sớm và báo truncated', async () => {
    const { svc, prisma } = make({ batchCounts: [3, 3, 3, 3] });
    const res = await svc.runAll({ now: NOW, batchSize: 3, pauseMs: 0, maxRunMs: -1 });
    expect(res).toMatchObject({ truncated: true });
    expect(prisma.$executeRaw.mock.calls.length).toBeLessThan(17);
  });

  it('bảng tồn đọng vô hạn không nuốt hết ngân sách thời gian của các bảng sau', async () => {
    const { svc, prisma } = make();
    const perTable: Record<string, number> = {};
    // Đồng hồ ảo: mỗi lô của bảng tồn đọng tốn đúng 5 ms, nên kết quả không phụ thuộc máy chạy test nhanh hay chậm.
    let clock = 1_000_000;
    const now = jest.spyOn(Date, 'now').mockImplementation(() => clock);
    prisma.$executeRaw.mockImplementation((async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const table = (values[0] as { strings?: string[] })?.strings?.[0] ?? '';
      perTable[table] = (perTable[table] ?? 0) + 1;
      if (table !== '"analytics_events"' && table !== '"refresh_tokens"') return 0;
      clock += 5;
      return 3;
    }) as never);
    try {
      await svc.runAll({ now: NOW, batchSize: 3, pauseMs: 0, maxRunMs: 400 });
    } finally {
      now.mockRestore();
    }
    // analytics_events chỉ được 400/6 ≈ 67 ms (14 lô, cộng 1 lô của luật số đo tốc độ chạy sau khi hết phần); phần còn lại chia cho các bảng sau.
    expect(perTable['"analytics_events"']).toBe(15);
    expect(perTable['"refresh_tokens"']).toBeGreaterThan(16);
  });

  it('một bảng lỗi không chặn các bảng sau', async () => {
    const { svc, prisma } = make();
    prisma.$executeRaw.mockRejectedValueOnce(new Error('boom'));
    const res = await svc.runAll({ now: NOW, pauseMs: 0 });
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1 + 14);
    expect((res as { deleted: Record<string, number> }).deleted).not.toHaveProperty('analytics_events');
    expect((res as { deleted: Record<string, number> }).deleted).toHaveProperty('refresh_tokens');
  });

  it('mỗi câu dọn chọn lô theo cột khoá duy nhất có thật trong schema (support_recall_tombstones khoá theo zaloMsgId, không có id)', async () => {
    const { svc, prisma } = make();
    await svc.runAll({ now: NOW, pauseMs: 0 });
    const columnsOf = (table: string) => {
      const model = Prisma.dmmf.datamodel.models.find((m) => (m.dbName ?? m.name) === table);
      // Cột chọn lô phải là khoá duy nhất: cột trùng giá trị (vd conversationId) sẽ kéo theo cả dòng còn hạn.
      return new Set((model?.fields ?? []).filter((f) => f.kind === 'scalar' && (f.isId || f.isUnique)).map((f) => f.dbName ?? f.name));
    };
    const seen: string[] = [];
    for (const [strings, ...values] of prisma.$executeRaw.mock.calls as unknown as [TemplateStringsArray, ...unknown[]][]) {
      const { sql } = Prisma.sql(strings, ...values);
      const m = /^\s*(?:DELETE FROM|UPDATE) "(\w+)" .*?WHERE "(\w+)" IN \(SELECT "(\w+)" FROM "(\w+)"/s.exec(sql);
      expect(m).not.toBeNull();
      const [, table, key, innerKey, innerTable] = m!;
      expect({ table, key }).toEqual({ table: innerTable, key: innerKey });
      expect([...columnsOf(table!)]).toContain(key);
      seen.push(`${table}.${key}`);
    }
    expect(seen).toContain('support_recall_tombstones.zaloMsgId');
  });

  it('log lỗi của một bảng ghi câu lỗi thật của Postgres, không chỉ dòng mở đầu của Prisma', async () => {
    const { svc, prisma } = make();
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    prisma.$executeRaw.mockRejectedValueOnce(
      new Error('\nInvalid `prisma.$executeRaw()` invocation:\n\n\nRaw query failed. Code: `42703`. Message: `column "id" does not exist`'),
    );
    await svc.runAll({ now: NOW, pauseMs: 0 });
    expect(error).toHaveBeenCalledTimes(1);
    expect(firstLogLine(error.mock.calls[0]![0])).toBe(
      'Dọn analytics_events lỗi: Raw query failed. Code: `42703`. Message: `column "id" does not exist`',
    );
    error.mockRestore();
  });

  describe('dryRun', () => {
    function makeDry(counts: number[]) {
      const m = make();
      const q = [...counts];
      const setCalls: unknown[][] = [];
      const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
        if (strings.join('?').includes('set_config')) { setCalls.push(vals); return []; }
        const next = q.shift();
        if (next === -1) throw Object.assign(new Error('canceling statement due to statement timeout'), { meta: { code: '57014' } });
        return [{ n: BigInt(next ?? 0) }];
      });
      const tx = { $queryRaw: queryRaw };
      (m.prisma as unknown as { $queryRaw: jest.Mock }).$queryRaw = queryRaw;
      (m.prisma as unknown as { $transaction: jest.Mock }).$transaction = jest.fn(async (cb: (t: unknown) => unknown) => cb(tx));
      return { ...m, queryRaw, setCalls };
    }

    it('chỉ đếm: 0 lệnh ghi, trả số dòng từng mục, đánh dấu dryRun', async () => {
      const { svc, prisma, queryRaw } = makeDry([5, 4, 3]);
      const res = await svc.runAll({ now: NOW, dryRun: true });
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(queryRaw.mock.calls.filter((c) => !c[0].join('?').includes('set_config'))).toHaveLength(16);
      expect(res).toMatchObject({ dryRun: true, truncated: false });
      const deleted = (res as { deleted: Record<string, number> }).deleted;
      expect(deleted.analytics_events).toBe(5);
      expect(deleted['analytics_events.perf_vitals']).toBe(4);
      expect(deleted.notification_logs).toBe(3);
      expect(Object.keys(deleted)).toHaveLength(16);
    });

    it('đếm cùng điều kiện where và cùng mốc cắt với lượt xoá thật', async () => {
      const real = make();
      await real.svc.runAll({ now: NOW, pauseMs: 0 });
      const dry = makeDry([]);
      await dry.svc.runAll({ now: NOW, dryRun: true });
      const realSql = real.prisma.$executeRaw.mock.calls.map((c) => (c as unknown as [TemplateStringsArray, ...unknown[]])).map(([, ...v]) => datesIn(v).map((d) => d.toISOString()));
      const drySql = dry.queryRaw.mock.calls.filter((c) => !c[0].join('?').includes('set_config')).map((c) => (c as unknown as [TemplateStringsArray, ...unknown[]])).map(([, ...v]) => datesIn(v).map((d) => d.toISOString()));
      expect(drySql).toEqual(realSql);
    });

    it('mỗi lệnh đếm đặt statement_timeout 20 giây trong giao dịch riêng (SET LOCAL), không dùng $executeRaw', async () => {
      const { svc, prisma, setCalls } = makeDry([]);
      await svc.runAll({ now: NOW, dryRun: true });
      expect(setCalls).toHaveLength(16);
      expect(setCalls.every((v) => v[0] === '20000')).toBe(true);
      expect((prisma as unknown as { $transaction: jest.Mock }).$transaction).toHaveBeenCalledTimes(16);
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('một mục đếm quá thời hạn: ghi "timeout" cho mục đó, các mục khác vẫn có số, không ném lỗi', async () => {
      const { svc } = makeDry([5, -1, 3]);
      const res = await svc.runAll({ now: NOW, dryRun: true });
      const deleted = (res as { deleted: Record<string, number | 'timeout'> }).deleted;
      expect(deleted.analytics_events).toBe(5);
      expect(deleted['analytics_events.perf_vitals']).toBe('timeout');
      expect(deleted.notification_logs).toBe(3);
    });

    it('lỗi khác (không phải timeout) không bị che thành "timeout": mục đó không có số, lượt chạy vẫn tiếp', async () => {
      const m = makeDry([5]);
      (m.prisma as unknown as { $transaction: jest.Mock }).$transaction.mockRejectedValueOnce(new Error('connection reset'));
      const res = await m.svc.runAll({ now: NOW, dryRun: true });
      const deleted = (res as { deleted: Record<string, number | 'timeout'> }).deleted;
      expect(Object.values(deleted)).not.toContain('timeout');
      expect('analytics_events' in deleted).toBe(false);
    });

    it('ghi chú: hai mục analytics_events cùng bảng, không cộng hai số', async () => {
      const { svc } = makeDry([]);
      const res = await svc.runAll({ now: NOW, dryRun: true });
      expect((res as { notes?: string[] }).notes?.[0]).toMatch(/perf_vitals.*cùng một bảng/);
    });

    it('không lấy khoá lượt chạy và không chiếm cờ running: chạy được khi lượt thật đang giữ khoá', async () => {
      const { svc, prisma } = makeDry([1]);
      (runExclusive as jest.Mock).mockClear();
      const res = await svc.runAll({ now: NOW, dryRun: true });
      expect(runExclusive).not.toHaveBeenCalled();
      expect('deleted' in res).toBe(true);
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });
  });

  it('handleCron không bao giờ ném lỗi ra ngoài', async () => {
    const { svc } = make();
    (runExclusive as jest.Mock).mockRejectedValueOnce(new Error('db down'));
    await expect(svc.handleCron()).resolves.toBeUndefined();
  });
});
