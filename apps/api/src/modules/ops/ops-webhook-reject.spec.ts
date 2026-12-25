import { Logger } from '@nestjs/common';
import type { LaunchWatchWebhookReject } from '@tubutree/shared-types';
import { decideAlert, problemsToReport, webhookRejectProblems, type AlertMemory, type OpsProblem } from './ops-alerts';
import { OpsHealthService } from './ops-health.service';

const NOW = new Date('2026-12-25T03:00:00.000Z');
const HOUR = 3_600_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

const source = (over: Partial<LaunchWatchWebhookReject> = {}): LaunchWatchWebhookReject => ({
  source: 'pancake',
  lastHour: 40,
  last24h: 1000,
  peakPerHour: 60,
  lastAt: '2026-12-25T02:55:00.000Z',
  alert: true,
  ...over,
});
const none = { pancake: null, gomdon: null };

describe('webhookRejectProblems', () => {
  it('Pancake bị từ chối 40 lần trong 1 giờ: một sự cố nhắc mỗi ngày, nêu số lần và chỗ sửa', () => {
    const [p, ...rest] = webhookRejectProblems([source()], 10, none);
    expect(rest).toEqual([]);
    expect(p).toMatchObject({ key: 'webhook_rejected.pancake', daily: true });
    expect(p!.message).toContain('Pancake');
    expect(p!.message).toContain('1000 lần');
    expect(p!.message.length).toBeLessThanOrEqual(180);
  });

  it('dưới ngưỡng suốt 24 giờ thì không báo (Gomdon lẻ tẻ 1 đến 4 lần mỗi ngày)', () => {
    expect(webhookRejectProblems([source({ source: 'gomdon', lastHour: 1, last24h: 4, peakPerHour: 2, alert: false })], 10, none)).toEqual([]);
  });

  it('giờ vắng đêm xuống dưới ngưỡng nhưng chưa nhận được tin nào: sự cố vẫn còn, không chớp tắt', () => {
    const quiet = source({ lastHour: 3, alert: false });
    expect(webhookRejectProblems([quiet], 10, none)).toHaveLength(1);
    expect(webhookRejectProblems([quiet], 10, { pancake: '2026-12-24T20:00:00.000Z', gomdon: null })).toHaveLength(1);
  });

  it('đã nhận được tin sau lần từ chối cuối (mã vừa dán lại): hết sự cố ngay, không chờ đủ 24 giờ', () => {
    const fixed = source({ lastHour: 3, alert: false });
    expect(webhookRejectProblems([fixed], 10, { pancake: '2026-12-25T02:59:00.000Z', gomdon: null })).toEqual([]);
    // Nguồn khác nhận được tin không chứng minh Pancake đã ổn.
    expect(webhookRejectProblems([fixed], 10, { pancake: null, gomdon: '2026-12-25T02:59:00.000Z' })).toHaveLength(1);
  });

  it('giờ gần nhất còn vượt ngưỡng thì vẫn báo dù có tin lọt qua', () => {
    expect(webhookRejectProblems([source()], 10, { pancake: '2026-12-25T02:59:00.000Z', gomdon: null })).toHaveLength(1);
  });
});

describe('decideAlert với sự cố nhắc mỗi ngày một lần', () => {
  const daily: OpsProblem = { key: 'webhook_rejected.pancake', message: 'từ chối', daily: true };
  const other: OpsProblem = { key: 'pancake.stuck', message: 'kẹt' };

  /** Chạy nhiều lượt như cron; trả các lần gửi kèm khoá đã nêu trong tin. Trí nhớ đi qua JSON như khi lưu DB. */
  function run(steps: [number, OpsProblem[]][]) {
    let mem: AlertMemory | null = null;
    const sent: { h: number; kind: string; keys: string[] }[] = [];
    for (const [h, problems] of steps) {
      const { send, next }: ReturnType<typeof decideAlert> = decideAlert(mem, problems, at(h), 6);
      if (send) sent.push({ h, kind: send, keys: send === 'ALERT' ? problemsToReport(next, problems).map((p) => p.key) : [] });
      mem = { ...next, daily: next.daily ? (JSON.parse(JSON.stringify(next.daily)) as Record<string, string>) : undefined };
    }
    return sent;
  }

  it('kéo dài 3 ngày, kiểm mỗi giờ: đúng một tin mỗi ngày', () => {
    const sent = run(Array.from({ length: 72 }, (_, h) => [h, [daily]] as [number, OpsProblem[]]));
    expect(sent.map((s) => s.h)).toEqual([0, 24, 48]);
  });

  it('hết rồi tái phát trong ngày: không báo lại trước 24 giờ, không gửi "đã ổn" cho lần chưa báo', () => {
    expect(run([[0, [daily]], [1, []], [2, [daily]], [3, []], [23, [daily]], [24, [daily]]])).toEqual([
      { h: 0, kind: 'ALERT', keys: [daily.key] },
      { h: 1, kind: 'RECOVERED', keys: [] },
      { h: 24, kind: 'ALERT', keys: [daily.key] },
    ]);
  });

  it('sự cố khác phát sinh hay nhắc lại trong ngày: tin đó không kèm sự cố đã báo hôm nay', () => {
    expect(run([[0, [daily]], [1, [daily, other]], [7, [daily, other]], [24, [daily, other]]])).toEqual([
      { h: 0, kind: 'ALERT', keys: [daily.key] },
      { h: 1, kind: 'ALERT', keys: [other.key] },
      { h: 7, kind: 'ALERT', keys: [other.key] },
      { h: 24, kind: 'ALERT', keys: [daily.key, other.key] },
    ]);
  });

  it('sự cố khác hết mà sự cố ngày còn: không gửi gì thêm trong ngày', () => {
    expect(run([[0, [daily, other]], [1, [daily]], [8, [daily]]])).toEqual([{ h: 0, kind: 'ALERT', keys: [daily.key, other.key] }]);
  });
});

describe('OpsHealthService.webhookRejectProblems', () => {
  const build = (summary: jest.Mock, threshold: unknown = 10) =>
    new OpsHealthService(
      {} as never,
      { get: () => '' } as never,
      [],
      { get: async () => threshold } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { summary } as never,
    );

  it('đọc bộ đếm từ chối theo ngưỡng SystemConfig', async () => {
    const summary = jest.fn().mockResolvedValue([source()]);
    const problems = await build(summary, 25).webhookRejectProblems(NOW, none);
    expect(summary).toHaveBeenCalledWith(NOW, 25);
    expect(problems.map((p) => p.key)).toEqual(['webhook_rejected.pancake']);
  });

  it('ngưỡng hỏng dùng mặc định 10; đọc bộ đếm lỗi thì bỏ qua, không làm hỏng màn sức khoẻ', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const summary = jest.fn().mockRejectedValue(new Error('db down'));
    expect(await build(summary, 'abc').webhookRejectProblems(NOW, none)).toEqual([]);
    expect(summary).toHaveBeenCalledWith(NOW, 10);
    warn.mockRestore();
  });
});

describe('sự cố ngày không làm sai tin của lượt sau', () => {
  it('đọc bộ đếm hỏng một lượt: giữ kết quả lượt trước, không coi là đã hết sự cố', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const summary = jest.fn().mockResolvedValueOnce([source()]).mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce([]);
    const svc = new OpsHealthService(
      {} as never,
      { get: () => '' } as never,
      [],
      { get: async () => 10 } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { summary } as never,
    );
    const keys = async () => (await svc.webhookRejectProblems(NOW, none)).map((p) => p.key);
    expect(await keys()).toEqual(['webhook_rejected.pancake']);
    expect(await keys()).toEqual(['webhook_rejected.pancake']);
    expect(await keys()).toEqual([]);
    warn.mockRestore();
  });

  it('sự cố khác đã báo rồi hết trước, sự cố ngày tái phát im lặng hết sau: vẫn báo đã ổn', () => {
    const daily: OpsProblem = { key: 'webhook_rejected.pancake', message: 'TU-CHOI', daily: true };
    const stuck: OpsProblem = { key: 'pancake.stuck', message: 'KET' };
    const steps: [number, OpsProblem[]][] = [[0, [daily]], [1, []], [2, [daily]], [3, [daily, stuck]], [4, [daily]], [5, []]];
    let prev: Parameters<typeof decideAlert>[0] = null;
    const sent = steps.map(([h, problems]) => {
      const r = decideAlert(prev, problems, at(h), 6);
      prev = r.next;
      return r.send;
    });
    expect(sent).toEqual(['ALERT', 'RECOVERED', null, 'ALERT', null, 'RECOVERED']);
  });
});

describe('checkAndAlert: gửi lại kênh lỗi không nhắc thừa sự cố ngày', () => {
  it('webhook ngoài hỏng ở tin về sự cố khác: lần gửi lại không kèm sự cố ngày đã báo trước đó', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const rows = new Map<string, Record<string, unknown>>();
    const prisma = {
      opsHealthState: {
        findUnique: async ({ where }: { where: { key: string } }) => rows.get(where.key) ?? null,
        upsert: async ({ where, update }: { where: { key: string }; update: Record<string, unknown> }) => {
          rows.set(where.key, { alertSince: null, alertedAt: null, ...rows.get(where.key), ...update });
        },
      },
    };
    const send = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    const svc = new OpsHealthService(
      prisma as never,
      { get: (k: string) => (k === 'OPS_ALERT_WEBHOOK_URL' ? 'https://hooks.slack.com/services/x' : '') } as never,
      [],
      undefined,
      undefined,
      undefined,
      send as never,
    );
    let problems: OpsProblem[] = [];
    jest.spyOn(svc, 'snapshot').mockImplementation(async () => ({ thresholds: { repeatHours: 6 }, problems }) as never);
    const texts = () => send.mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { text: string }).text);

    problems = [{ key: 'webhook_rejected.pancake', message: 'TU-CHOI', daily: true }];
    await svc.checkAndAlert(at(0));
    problems = [...problems, { key: 'pancake.stuck', message: 'KET' }];
    send.mockResolvedValueOnce({ ok: false, status: 503 });
    await svc.checkAndAlert(at(1));
    await svc.checkAndAlert(at(1.1));

    expect(texts()).toHaveLength(3);
    expect(texts()[0]).toContain('TU-CHOI');
    for (const t of texts().slice(1)) {
      expect(t).toContain('KET');
      expect(t).not.toContain('TU-CHOI');
    }
    warn.mockRestore();
  });
});
