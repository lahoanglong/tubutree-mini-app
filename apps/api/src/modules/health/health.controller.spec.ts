import { NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { HealthController } from './health.controller';
import type { PrismaService } from '../../prisma/prisma.service';
import { QUEUE_COMMAND_TIMEOUT_MS } from '../../jobs/queue-timeout';
import { HEALTH_DEEP_CACHE_MS, HEALTH_DEEP_CHECK_TIMEOUT_MS, HealthDeepService, sharedSecretEnvs, statusOf, type HealthDeepReport } from './health-deep.service';
import { MSS_READ_BREAKER_THRESHOLD, MssReadGate } from '../integrations/mss/mss-read-gate';

function make(opts: { db?: 'up' | 'down'; redis?: 'up' | 'down' | 'hang' }) {
  const prisma = {
    $queryRaw: jest.fn(() => (opts.db === 'down' ? Promise.reject(new Error('db')) : Promise.resolve([1]))),
  } as unknown as PrismaService;
  const ping = jest.fn(() => {
    if (opts.redis === 'down') return Promise.reject(new Error('ECONNREFUSED'));
    if (opts.redis === 'hang') return new Promise(() => undefined);
    return Promise.resolve('PONG');
  });
  const queue = { client: Promise.resolve({ ping }) } as unknown as Queue;
  return new HealthController(prisma, queue, new HealthDeepService(prisma, queue));
}

async function errorBody(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ServiceUnavailableException);
  return (err as ServiceUnavailableException).getResponse();
}

describe('HealthController', () => {
  it('DB + Redis đều lên → 200 ok', async () => {
    await expect(make({ db: 'up', redis: 'up' }).check()).resolves.toMatchObject({ status: 'ok', db: 'up', redis: 'up' });
  });

  it('DB down → 503', async () => {
    expect(await errorBody(make({ db: 'down', redis: 'up' }).check())).toMatchObject({ db: 'down', redis: 'up' });
  });

  it('Redis từ chối kết nối → 503 để healthcheck/monitor thấy (đặt hàng, webhook không enqueue được)', async () => {
    expect(await errorBody(make({ db: 'up', redis: 'down' }).check())).toMatchObject({ status: 'error', db: 'up', redis: 'down' });
  });

  it('Redis treo (ioredis đang reconnect, lệnh nằm offline queue) → 503 sau hạn chờ, không treo healthcheck', async () => {
    jest.useFakeTimers();
    try {
      const res = make({ db: 'up', redis: 'hang' }).check();
      const body = errorBody(res);
      await jest.advanceTimersByTimeAsync(QUEUE_COMMAND_TIMEOUT_MS);
      expect(await body).toMatchObject({ redis: 'down' });
    } finally {
      jest.useRealTimers();
    }
  });
});

const TOKEN = 'health-deep-token-not-for-prod-0123456789';
const ENV_KEYS = ['HEALTH_DEEP_TOKEN', 'MSS_INTEGRATION_SECRET', 'MSS_INBOUND_SECRET', 'MSS_INTEGRATION_ORG_IDS', 'PARTNER_B2C_ORDER_WEBHOOK_ENABLED', 'PARTNER_B2C_ORDER_WEBHOOK_URL', 'PARTNER_B2C_ORDER_WEBHOOK_SECRET', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'THROTTLE_BYPASS_TOKEN'] as const;

function makeDeep(opts: { db?: 'up' | 'down' | 'hang'; failedMigrations?: number; stuck?: number; cancelPending?: number; gate?: MssReadGate } = {}) {
  const $queryRaw = jest.fn((strings: TemplateStringsArray) => {
    if (strings.join('').includes('_prisma_migrations')) return Promise.resolve([{ applied: 365n, failed: BigInt(opts.failedMigrations ?? 0) }]);
    if (opts.db === 'down') return Promise.reject(new Error('db 0901234567'));
    if (opts.db === 'hang') return new Promise(() => undefined);
    return Promise.resolve([1]);
  });
  const count = jest.fn((args: { where: { pushState?: string } }) => Promise.resolve(args.where.pushState ? (opts.stuck ?? 0) : (opts.cancelPending ?? 0)));
  const prisma = { $queryRaw, partnerOrderPush: { count } } as unknown as PrismaService;
  const queue = { client: Promise.resolve({ ping: () => Promise.resolve('PONG') }) } as unknown as Queue;
  const service = new HealthDeepService(prisma, queue, opts.gate);
  return { service, controller: new HealthController(prisma, queue, service), $queryRaw, count };
}

describe('GET /health/deep', () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    process.env.HEALTH_DEEP_TOKEN = TOKEN;
  });
  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('chưa đặt HEALTH_DEEP_TOKEN (hoặc ngắn hơn 32 ký tự) thì 404 với mọi token, kể cả token rỗng', async () => {
    const { controller, $queryRaw } = makeDeep();
    for (const configured of [undefined, '', 'short-token']) {
      if (configured === undefined) delete process.env.HEALTH_DEEP_TOKEN;
      else process.env.HEALTH_DEEP_TOKEN = configured;
      for (const given of [undefined, '', configured, TOKEN]) await expect(controller.deep(given)).rejects.toBeInstanceOf(NotFoundException);
    }
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it('thiếu hoặc sai token thì 401, không chạy phép kiểm nào', async () => {
    const { controller, $queryRaw } = makeDeep();
    for (const given of [undefined, '', TOKEN.slice(0, -1), `${TOKEN}x`, TOKEN.toUpperCase(), ['a', TOKEN] as unknown as string]) await expect(controller.deep(given)).rejects.toBeInstanceOf(UnauthorizedException);
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it('mọi thứ ổn: 200 ok, cầu tắt mặc định, không lộ khoá, URL hay mã tổ chức', async () => {
    process.env.MSS_INTEGRATION_SECRET = 'mss-integration-secret-0123456789-abcdef';
    process.env.MSS_INTEGRATION_ORG_IDS = 'org-secret-a,org-secret-b';
    process.env.PARTNER_B2C_ORDER_WEBHOOK_URL = 'https://erp.internal.example/api/integrations/partner-b2c/orders';
    process.env.PARTNER_B2C_ORDER_WEBHOOK_SECRET = 'partner-secret-0123456789-abcdefghijkl';
    const { controller } = makeDeep({ gate: new MssReadGate() });
    const out = await controller.deep(TOKEN);
    expect(out).toMatchObject({
      status: 'ok',
      checks: {
        db: { status: 'up' },
        redis: { status: 'up' },
        migrations: { status: 'ok', applied: 365, failed: 0 },
        mss_read_bridge: { configured: true, orgs: 2, circuit: 'closed', rate_limited: 0 },
        partner_b2c: { enabled: false, url: 'ok', secret: 'ok', stuck_unknown: 0, cancel_pending: 0 },
        secrets: { status: 'ok', shared: [] },
      },
    });
    const text = JSON.stringify(out);
    for (const secret of [TOKEN, process.env.MSS_INTEGRATION_SECRET, process.env.PARTNER_B2C_ORDER_WEBHOOK_SECRET, 'erp.internal.example', 'org-secret-a']) expect(text).not.toContain(secret);
  });

  it('DB down, DB treo hoặc migration hỏng: 503 kèm báo cáo', async () => {
    expect(await errorBody(makeDeep({ db: 'down' }).controller.deep(TOKEN))).toMatchObject({ status: 'error', checks: { db: { status: 'down' } } });
    expect(await errorBody(makeDeep({ failedMigrations: 1 }).controller.deep(TOKEN))).toMatchObject({ status: 'error', checks: { migrations: { status: 'failed', failed: 1 } } });
    jest.useFakeTimers();
    try {
      const body = errorBody(makeDeep({ db: 'hang' }).controller.deep(TOKEN));
      await jest.advanceTimersByTimeAsync(HEALTH_DEEP_CHECK_TIMEOUT_MS);
      expect(await body).toMatchObject({ status: 'error', checks: { db: { status: 'down' } } });
    } finally {
      jest.useRealTimers();
    }
  });

  it('degraded (vẫn 200): đơn đối tác kẹt, lệnh huỷ chờ, cầu MSS đang ngắt, cờ bật mà thiếu cấu hình, hai khoá trùng nhau', async () => {
    expect((await makeDeep({ stuck: 2 }).controller.deep(TOKEN)).status).toBe('degraded');
    expect((await makeDeep({ cancelPending: 1 }).controller.deep(TOKEN)).status).toBe('degraded');

    const gate = new MssReadGate();
    for (let i = 0; i < MSS_READ_BREAKER_THRESHOLD; i += 1) await gate.run('org-1', () => Promise.reject(new Error('db'))).catch(() => undefined);
    expect(await makeDeep({ gate }).controller.deep(TOKEN)).toMatchObject({ status: 'degraded', checks: { mss_read_bridge: { circuit: 'open' } } });

    process.env.PARTNER_B2C_ORDER_WEBHOOK_ENABLED = 'true';
    expect(await makeDeep().controller.deep(TOKEN)).toMatchObject({ status: 'degraded', checks: { partner_b2c: { enabled: true, url: 'missing', secret: 'missing' } } });
    delete process.env.PARTNER_B2C_ORDER_WEBHOOK_ENABLED;

    process.env.MSS_INTEGRATION_SECRET = 'same-secret-0123456789-abcdefghijklmnop';
    process.env.MSS_INBOUND_SECRET = 'same-secret-0123456789-abcdefghijklmnop';
    const shared = await makeDeep().controller.deep(TOKEN);
    expect(shared).toMatchObject({ status: 'degraded', checks: { secrets: { status: 'shared', shared: ['MSS_INTEGRATION_SECRET', 'MSS_INBOUND_SECRET'] } } });
    expect(JSON.stringify(shared)).not.toContain('same-secret');
  });

  it('giữ kết quả 5 giây và gộp các lượt gọi cùng lúc: máy giám sát gọi dồn không dồn truy vấn lên DB', async () => {
    const { service, count } = makeDeep();
    const t = 1_000_000;
    await Promise.all([service.report(t), service.report(t), service.report(t)]);
    await service.report(t + HEALTH_DEEP_CACHE_MS - 1);
    expect(count).toHaveBeenCalledTimes(2);
    await service.report(t + HEALTH_DEEP_CACHE_MS);
    expect(count).toHaveBeenCalledTimes(4);
  });

  it('sharedSecretEnvs bỏ qua biến trống; statusOf coi "không đếm được" là degraded chứ không ok', () => {
    expect(sharedSecretEnvs({ MSS_INTEGRATION_SECRET: '', MSS_INBOUND_SECRET: ' ' })).toEqual([]);
    expect(sharedSecretEnvs({ JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'a', HEALTH_DEEP_TOKEN: 'b' })).toEqual(['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']);
    const base: HealthDeepReport['checks'] = {
      db: { status: 'up', ms: 1 },
      redis: { status: 'up', ms: 1 },
      migrations: { status: 'ok', applied: 1, failed: 0 },
      mss_read_bridge: { configured: false, orgs: 0, circuit: 'closed', rate_limited: 0 },
      partner_b2c: { enabled: false, url: 'missing', secret: 'missing', stuck_unknown: 0, cancel_pending: 0 },
      secrets: { status: 'ok', shared: [] },
    };
    expect(statusOf(base)).toBe('ok');
    expect(statusOf({ ...base, partner_b2c: { ...base.partner_b2c, stuck_unknown: null, cancel_pending: null } })).toBe('degraded');
    expect(statusOf({ ...base, migrations: { status: 'unknown', applied: null, failed: null } })).toBe('degraded');
    expect(statusOf({ ...base, redis: { status: 'down', ms: 1500 } })).toBe('error');
  });
});
