import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import express from 'express';
import { OpsModule } from './ops.module';
import { ServerErrorWindow } from './server-error-window';
import { SERVER_ERROR_KEY_PREFIX, ServerErrorCounterService, ServerErrorCountMiddleware, serverErrorStateKey } from './server-error-counter.service';

function fakePrisma(stored: Record<string, number> = {}) {
  const sql: Array<{ text: string; values: unknown[] }> = [];
  const executeRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    sql.push({ text: strings.join('?'), values });
    return 1;
  });
  const findUnique = jest.fn(async ({ where }: { where: { key: string } }) =>
    where.key in stored ? { detail: { count: stored[where.key] } } : null,
  );
  return { prisma: { $executeRaw: executeRaw, opsHealthState: { findUnique } }, sql, executeRaw };
}

/**
 * Chờ phản hồi 'finish' PHÍA MÁY CHỦ (đăng ký sau middleware cần đo nên listener của nó đã chạy trước), thay cho setTimeout/setImmediate đoán giờ.
 * Máy chủ thử buộc 127.0.0.1: `listen(0)` trần buộc `::` nên một tiến trình khác giữ cùng cổng ở 127.0.0.1 làm `fetch` nói chuyện nhầm máy chủ
 * (trả 404 lạ, middleware không thấy gì): chập chờn ~1% trên máy nhiều tiến trình.
 */
function trackFinish(app: express.Express): () => Promise<void> {
  let last: Promise<void> = Promise.resolve();
  app.use((_req, res, next) => {
    last = new Promise<void>((r) => res.once('finish', () => r()));
    next();
  });
  return () => last;
}
const LOOPBACK = '127.0.0.1';

describe('ServerErrorCounterService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('đếm theo ngày VN (23:59 và 00:01 giờ VN là hai ngày), ghi dồn cộng vào dòng có sẵn', async () => {
    const { prisma, sql } = fakePrisma();
    const svc = new ServerErrorCounterService(prisma as never);
    svc.record(new Date('2026-11-23T16:59:00.000Z'));
    svc.record(new Date('2026-11-23T16:59:30.000Z'));
    svc.record(new Date('2026-11-23T17:01:00.000Z'));
    await svc.flush();
    expect(sql).toHaveLength(2);
    expect(sql[0]!.text).toContain('ON CONFLICT ("key") DO UPDATE');
    expect(sql[0]!.text).toContain(`COALESCE(("ops_health_states"."detail"->>'count')::int, 0) +`);
    expect(sql.map((s) => [s.values[0], s.values[1]])).toEqual([
      [serverErrorStateKey('2026-11-23'), 2],
      [serverErrorStateKey('2026-11-24'), 1],
    ]);
    await svc.flush();
    expect(sql).toHaveLength(2);
  });

  it('ghi DB lỗi: giữ số đếm trong bộ nhớ, lần sau ghi lại; không ném', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { prisma, executeRaw, sql } = fakePrisma();
    executeRaw.mockRejectedValueOnce(new Error('db down'));
    const svc = new ServerErrorCounterService(prisma as never);
    svc.record(new Date('2026-11-23T03:00:00.000Z'));
    await expect(svc.flush()).resolves.toBeUndefined();
    expect(await svc.countForDay('2026-11-23')).toBe(1);
    await svc.flush();
    expect(sql.at(-1)!.values.slice(0, 2)).toEqual([serverErrorStateKey('2026-11-23'), 1]);
  });

  it('countForDay = số đã ghi DB + phần còn trong bộ nhớ; dòng hỏng hay không có thì 0', async () => {
    const { prisma } = fakePrisma({ [serverErrorStateKey('2026-11-23')]: 4, [serverErrorStateKey('2026-11-22')]: Number.NaN });
    const svc = new ServerErrorCounterService(prisma as never);
    svc.record(new Date('2026-11-23T03:00:00.000Z'));
    expect(await svc.countForDay('2026-11-23')).toBe(5);
    expect(await svc.countForDay('2026-11-22')).toBe(0);
    expect(await svc.countForDay('2026-11-21')).toBe(0);
  });

  it('record không bao giờ ném, kể cả với ngày hỏng', () => {
    const { prisma } = fakePrisma();
    const svc = new ServerErrorCounterService(prisma as never);
    expect(() => svc.record(new Date(Number.NaN))).not.toThrow();
  });

  it('tắt API: ghi nốt phần còn giữ; dọn dòng quá 14 ngày chỉ đụng khoá http.5xx:', async () => {
    const { prisma, sql } = fakePrisma();
    const svc = new ServerErrorCounterService(prisma as never);
    svc.onModuleInit();
    svc.record(new Date('2026-11-23T03:00:00.000Z'));
    await svc.onModuleDestroy();
    expect(sql).toHaveLength(1);
    await (svc as unknown as { purgeIfDue(now: Date): Promise<void> }).purgeIfDue(new Date('2026-11-24T01:00:00.000Z'));
    const del = sql.at(-1)!;
    expect(del.text).toContain('DELETE FROM "ops_health_states"');
    expect(del.values).toEqual([`${SERVER_ERROR_KEY_PREFIX}%`, serverErrorStateKey('2026-11-10')]);
  });
});

describe('ServerErrorCountMiddleware — bộ đếm cửa sổ theo route (W238)', () => {
  async function serveRoute(status: number, url: string, window: ServerErrorWindow) {
    const mw = new ServerErrorCountMiddleware({ record: jest.fn() } as never);
    (mw as unknown as { window: ServerErrorWindow }).window = window;
    const app = express();
    app.use((req, res, next) => mw.use(req, res, next));
    const finished = trackFinish(app);
    app.get('/api/orders/:code', (_req, res) => void res.status(status).send('x'));
    app.post('/api/checkout', (_req, res) => void res.status(status).send('x'));
    const server = app.listen(0, LOOPBACK);
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    await fetch(`http://127.0.0.1:${port}${url}`, { method: url.includes('checkout') ? 'POST' : 'GET' }).then((r) => r.text());
    await finished();
    await new Promise<void>((r) => server.close(() => r()));
  }

  it('ghi khuôn route + mã, KHÔNG ghi URL thật (mã đơn, query)', async () => {
    const w = new ServerErrorWindow();
    await serveRoute(500, '/api/orders/TUBU-SECRET-123?token=abc&phone=0900000000', w);
    await serveRoute(503, '/api/checkout', w);
    const s = w.snapshot();
    expect(s.routes.map((r) => r.route).sort()).toEqual(['GET /api/orders/:code', 'POST /api/checkout']);
    expect(JSON.stringify(s)).not.toMatch(/SECRET|token|phone|0900000000/);
    expect(s.byStatus).toEqual([{ status: 500, count: 1 }, { status: 503, count: 1 }]);
  });

  it('không ghi 2xx/4xx và không ghi /api/health', async () => {
    const w = new ServerErrorWindow();
    await serveRoute(200, '/api/orders/A', w);
    await serveRoute(404, '/api/orders/B', w);
    await serveRoute(429, '/api/orders/C', w);
    expect(w.snapshot().total).toBe(0);
  });

  it('bộ đếm cửa sổ ném lỗi thì phản hồi vẫn trả bình thường và bộ đếm ngày vẫn đếm', async () => {
    const record = jest.fn();
    const mw = new ServerErrorCountMiddleware({ record } as never);
    (mw as unknown as { window: unknown }).window = { record: () => { throw new Error('boom'); } };
    const app = express();
    app.use((req, res, next) => mw.use(req, res, next));
    const finished = trackFinish(app);
    app.get('/api/x', (_req, res) => void res.status(500).send('ok'));
    const server = app.listen(0, LOOPBACK);
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/api/x`);
    expect(res.status).toBe(500);
    await finished();
    await new Promise<void>((r) => server.close(() => r()));
    expect(record).toHaveBeenCalledTimes(1);
  });
});

describe('ServerErrorCountMiddleware', () => {
  async function serve(status: number, path = '/x') {
    const record = jest.fn();
    const app = express();
    app.use((req, res, next) => new ServerErrorCountMiddleware({ record } as never).use(req, res, next));
    const finished = trackFinish(app);
    app.get(/.*/, (_req, res) => {
      res.status(status).send('ok');
    });
    const server = app.listen(0, LOOPBACK);
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    await fetch(`http://127.0.0.1:${port}${path}`).then((r) => r.text());
    await finished();
    await new Promise<void>((r) => server.close(() => r()));
    return record;
  }

  it('đếm phản hồi 500 và 503, không đếm 200/404/429', async () => {
    expect(await serve(500)).toHaveBeenCalledTimes(1);
    expect(await serve(503)).toHaveBeenCalledTimes(1);
    for (const s of [200, 404, 429]) expect(await serve(s)).not.toHaveBeenCalled();
  });

  it('503 của /api/health (healthcheck khi DB chập chờn) không đếm; route khác tên gần giống vẫn đếm', async () => {
    expect(await serve(503, '/api/health')).not.toHaveBeenCalled();
    expect(await serve(503, '/api/health?probe=1')).not.toHaveBeenCalled();
    expect(await serve(500, '/api/healthy-tips')).toHaveBeenCalledTimes(1);
    expect(await serve(500, '/api/orders/health')).toHaveBeenCalledTimes(1);
  });

  it('OpsModule gắn middleware cho mọi route', () => {
    const forRoutes = jest.fn();
    const apply = jest.fn(() => ({ forRoutes }));
    new OpsModule().configure({ apply } as never);
    expect(apply).toHaveBeenCalledWith(ServerErrorCountMiddleware);
    expect(forRoutes).toHaveBeenCalledWith(expect.objectContaining({ path: '*' }));
  });
});
