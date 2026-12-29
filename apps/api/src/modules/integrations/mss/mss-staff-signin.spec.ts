import { HttpException, Logger, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import type { PrismaService } from '../../../prisma/prisma.service';
import { SessionStateService } from '../../auth/session-state.service';
import { JwtStrategy } from '../../auth/strategies/jwt.strategy';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { readMssEnv } from './mss-config';
import { MSS_JSON_RULES, MSS_STAFF_SIGNIN_KEY } from './mss-flag-keys';
import { computeMssSignatureV2 } from './mss-signer';
import { MssStaffSigninController, MssStaffSigninService } from './mss-staff-signin';
import { MssClient, type MssFetch } from './mss.client';

/** MSS giả theo hợp đồng "một tài khoản" v1: kiểm chữ ký v2, cấp vé sau dấu #, DELETE khoá tài khoản và xoá phiên. */
const SECRET = 'outbound-secret-not-for-prod-0123456789';
const BASE = 'https://mss.example.test';
const NOW = new Date('2026-12-29T10:06:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

interface UserRow {
  id: string;
  fullName: string | null;
  role: string;
  isBlocked: boolean;
  mergedIntoId: string | null;
}
interface SigninRow {
  userId: string;
  lastIssuedAt: Date;
  revokedAt: Date | null;
  revokeAttempts: number;
  nextAttemptAt: Date | null;
  lastError: string | null;
}

function setup(opts: { flag?: unknown; configured?: boolean } = {}) {
  const users = new Map<string, UserRow>([['admin1', { id: 'admin1', fullName: 'Lan Anh', role: 'ADMIN', isBlocked: false, mergedIntoId: null }]]);
  const rows = new Map<string, SigninRow>();
  const calls: { method: string; path: string; body: string }[] = [];
  const signed: { at: number; key: string }[] = [];
  const net = {
    status: { POST: 201, DELETE: 200 } as Record<string, number>,
    url: `${BASE}/staff-signin#ticket=abc`,
    onCall: undefined as undefined | (() => void),
    code: undefined as string | undefined,
    retryAfter: undefined as string | undefined,
  };
  const usedKeys = new Set<string>();
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null,
      findMany: async ({ where }: { where: { id: { in: string[] }; role: string; isBlocked: boolean; mergedIntoId: null } }) =>
        [...users.values()].filter((u) => where.id.in.includes(u.id) && u.role === where.role && u.isBlocked === where.isBlocked && u.mergedIntoId === null),
    },
    mssStaffSignin: {
      upsert: async ({ where, create, update }: { where: { userId: string }; create: Partial<SigninRow>; update: Partial<SigninRow> }) => {
        const old = rows.get(where.userId);
        const base = { revokedAt: null, revokeAttempts: 0, nextAttemptAt: null, lastError: null };
        rows.set(where.userId, (old ? { ...old, ...update } : { ...base, ...create }) as SigninRow);
      },
      findMany: async (q?: { where?: { revokedAt?: null } }) => [...rows.values()].filter((r) => q?.where?.revokedAt !== null || r.revokedAt === null).map((r) => ({ ...r })),
      updateMany: async ({ where, data }: { where: { userId: string; lastIssuedAt: Date }; data: Partial<SigninRow> }) => {
        // Prisma từ chối ngày hỏng.
        if (data.nextAttemptAt && Number.isNaN(data.nextAttemptAt.getTime())) throw new Error('Invalid value for argument `nextAttemptAt`');
        const row = rows.get(where.userId);
        if (!row || row.revokedAt || row.lastIssuedAt.getTime() !== where.lastIssuedAt.getTime()) return { count: 0 };
        rows.set(where.userId, { ...row, ...data });
        return { count: 1 };
      },
    },
  };
  const env = () =>
    readMssEnv(
      opts.configured === false
        ? { NODE_ENV: 'test' }
        : { NODE_ENV: 'test', MSS_BASE_URL: BASE, MSS_KEY_ID: 'tubu-test', MSS_OUTBOUND_SECRET: SECRET, MSS_INBOUND_SECRET: 'inbound-secret-not-for-prod-0123456789' },
    );
  const fetchImpl: MssFetch = async (url, init) => {
    const { pathname } = new URL(url);
    const method = String(init.method);
    const body = init.body === undefined ? '' : String(init.body);
    const h = init.headers as Record<string, string>;
    const header = (name: string) => Object.entries(h).find(([k]) => k.toLowerCase() === name)?.[1] ?? '';
    const expected = computeMssSignatureV2(SECRET, Number(header('x-tubu-timestamp')), { method, path: pathname, idempotencyKey: h['Idempotency-Key'] }, body);
    calls.push({ method, path: pathname, body });
    signed.push({ at: Number(header('x-tubu-timestamp')), key: header('idempotency-key') });
    if (header('x-tubu-signature') !== expected) return new Response('{"error":"bad_signature"}', { status: 401 });
    if (method === 'POST') {
      const key = header('idempotency-key');
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) return new Response('{"error":"invalid_idempotency_key"}', { status: 400 });
      if (usedKeys.has(key)) return new Response('{"error":"duplicate_request"}', { status: 409 });
      usedKeys.add(key);
      if ((JSON.parse(body) as { actor: { displayName: string } }).actor.displayName.length > 200) return new Response('{"error":"invalid_field"}', { status: 422 });
    }
    net.onCall?.();
    const status = net.status[method]!;
    if (status >= 400 && net.code) return new Response(JSON.stringify({ error: net.code }), { status });
    if (method === 'POST' && status === 201) return new Response(JSON.stringify({ url: net.url, expiresAt: later(1).toISOString() }), { status });
    if (net.retryAfter) return new Response('{"error":"busy"}', { status, headers: { 'retry-after': net.retryAfter } });
    if (status === 204) return new Response(null, { status });
    return new Response(status < 300 ?'{"ok":true}' : '{"error":"refused"}', { status });
  };
  const config = { get: async (key: string, fallback: unknown) => (key !== MSS_STAFF_SIGNIN_KEY ? fallback : 'flag' in opts ? opts.flag : true) };
  const client = new MssClient(env, fetchImpl);
  const service = new MssStaffSigninService(prisma as unknown as PrismaService, config as unknown as SystemConfigService, client);
  return { service, users, rows, calls, signed, net, demote: () => Object.assign(users.get('admin1')!, { role: 'CUSTOMER' }) };
}

const status = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof HttpException ? e.getStatus() : String(e)));

let warn: jest.SpyInstance;
let log: jest.SpyInstance;
let error: jest.SpyInstance;
let debug: jest.SpyInstance;
beforeEach(() => {
  warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('lấy vé mở MSS', () => {
  it('gọi đúng hợp đồng, trả đường dẫn; vé không vào nhật ký', async () => {
    const t = setup();
    await expect(t.service.issue('admin1', NOW)).resolves.toEqual({ url: `${BASE}/staff-signin#ticket=abc` });
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ method: 'POST', path: '/api/ext/tubu/v1/staff-signin' });
    expect(JSON.parse(t.calls[0]!.body)).toEqual({ actor: { id: 'admin1', displayName: 'Lan Anh', role: 'ADMIN' } });
    expect(t.rows.get('admin1')).toMatchObject({ lastIssuedAt: expect.any(Date), revokedAt: null });
    expect(JSON.stringify([...log.mock.calls, ...warn.mock.calls])).not.toContain('ticket');
    expect(JSON.stringify(log.mock.calls)).toContain('admin1');
  });

  it.each([[false], ['true'], [undefined]])('cờ %p: không gọi MSS', async (flag) => {
    const t = setup({ flag });
    expect(await t.service.enabled()).toBe(false);
    expect(await status(t.service.issue('admin1', NOW))).toBe(403);
    expect(t.calls).toHaveLength(0);
    expect(t.rows.size).toBe(0);
  });

  it('thiếu biến MSS: coi như tắt dù cờ bật', async () => {
    const t = setup({ configured: false });
    expect(await t.service.enabled()).toBe(false);
    expect(await status(t.service.issue('admin1', NOW))).toBe(403);
  });

  it.each<[string, Partial<UserRow>]>([
    ['nhân viên', { role: 'STAFF' }],
    ['đã khoá', { isBlocked: true }],
    ['đã gộp', { mergedIntoId: 'khac' }],
  ])('%s: từ chối theo DB, không theo token', async (_n, patch) => {
    const t = setup();
    Object.assign(t.users.get('admin1')!, patch);
    expect(await status(t.service.issue('admin1', NOW))).toBe(403);
    expect(t.calls).toHaveLength(0);
  });

  it('bị gỡ quyền đúng lúc đang lấy vé: không trả vé, lượt quét kế thu hồi', async () => {
    const t = setup();
    t.net.onCall = () => t.demote();
    expect(await status(t.service.issue('admin1', NOW))).toBe(403);
    await t.service.revokeDue(later(1));
    expect(t.calls.map((c) => c.method)).toEqual(['POST', 'DELETE']);
    expect(t.rows.get('admin1')!.revokedAt).toEqual(later(1));
  });

  it('lượt thu hồi chen vào giữa lúc MSS đang cấp vé: vẫn thu hồi lại sau đó', async () => {
    const t = setup();
    let sweep: Promise<unknown> = Promise.resolve();
    t.net.onCall = () => {
      t.net.onCall = undefined;
      t.demote();
      sweep = t.service.revokeDue(later(1));
    };
    expect(await status(t.service.issue('admin1', NOW))).toBe(403);
    await sweep;
    await t.service.revokeDue(later(2));
    expect(t.calls.map((c) => c.method)).toEqual(['POST', 'DELETE', 'DELETE']);
    expect(t.rows.get('admin1')!.revokedAt).toEqual(later(2));
  });

  it.each([
    ['trang khác', 'https://evil.example.test/#ticket=abc'],
    ['script', 'javascript:alert(1)'],
    ['trống', ''],
  ])('MSS trả đường dẫn lạ (%s): không mở', async (_n, url) => {
    const t = setup();
    t.net.url = url;
    expect(await status(t.service.issue('admin1', NOW))).toBe(503);
  });

  it('MSS báo quá nhanh thì 429, lỗi khác thì 503; vẫn giữ dòng vì MSS có thể đã tạo tài khoản', async () => {
    const t = setup();
    t.net.status.POST = 429;
    // Web chỉ giữ lời của máy chủ ở mã 429 khi có `code`.
    const fast = await t.service.issue('admin1', NOW).catch((e: HttpException) => e);
    expect(fast).toBeInstanceOf(HttpException);
    expect((fast as HttpException).getStatus()).toBe(429);
    expect((fast as HttpException).getResponse()).toMatchObject({ code: 'MSS_SIGNIN_TOO_FAST', message: expect.stringContaining('một phút') });
    t.net.status.POST = 500;
    expect(await status(t.service.issue('admin1', NOW))).toBe(503);
    expect(t.rows.get('admin1')!.revokedAt).toBeNull();
  });

  it('mỗi lần bấm một khoá mới: bấm lại không bị MSS coi là trùng', async () => {
    const t = setup();
    await t.service.issue('admin1', NOW);
    await expect(t.service.issue('admin1', later(1))).resolves.toEqual({ url: `${BASE}/staff-signin#ticket=abc` });
  });

  it('tài khoản bị khoá ngay trong MSS: nói đúng chỗ cần mở, không mời đăng nhập bằng mật khẩu', async () => {
    const t = setup();
    t.net.status.POST = 403;
    t.net.code = 'account_locked';
    const err = await t.service.issue('admin1', NOW).catch((e: HttpException) => e);
    expect((err as HttpException).getStatus()).toBe(403);
    expect((err as HttpException).message).toContain('đang bị khoá trong MSS');
  });
});

describe('hợp đồng v1.1: lấy vé', () => {
  it('mỗi lần bấm gửi một Idempotency-Key khác, đúng dạng UUID', async () => {
    const t = setup();
    for (let i = 0; i < 3; i++) await t.service.issue('admin1', later(i));
    const keys = t.signed.map((s) => s.key);
    expect(new Set(keys).size).toBe(3);
    for (const k of keys) expect(k).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it.each([
    ['200 chữ', 'a'.repeat(200), 'a'.repeat(200)],
    ['201 chữ', 'a'.repeat(201), 'a'.repeat(200)],
    ['biểu tượng nằm ngay chỗ cắt', `${'a'.repeat(199)}🌿🌿`, 'a'.repeat(199)],
  ])('tên %s: gửi tối đa 200 ký tự, tên dài không làm mất đường vào', async (_n, fullName, sent) => {
    const t = setup();
    t.users.get('admin1')!.fullName = fullName;
    await expect(t.service.issue('admin1', NOW)).resolves.toEqual({ url: t.net.url });
    expect((JSON.parse(t.calls[0]!.body) as { actor: { displayName: string } }).actor.displayName).toBe(sent);
  });

  it.each<[string, (t: ReturnType<typeof setup>) => unknown]>([
    ['cấp được', () => undefined],
    ['mất quyền giữa chừng', (t) => (t.net.onCall = () => t.demote())],
    ['đường dẫn lạ', (t) => (t.net.url = 'https://evil.example.test/#ticket=abc')],
  ])('%s: vé không vào nhật ký ở mức nào', async (_n, change) => {
    const t = setup();
    change(t);
    await status(t.service.issue('admin1', NOW));
    const lines = JSON.stringify([log, warn, error, debug].flatMap((s) => s.mock.calls as unknown[]));
    expect(lines).toContain('staff-signin');
    expect(lines).not.toContain('ticket');
    expect(lines).not.toContain('evil.example');
  });
});

describe('hợp đồng v1.1: cổng "Mở MSS"', () => {
  const JWT_SECRET = 'mo-mss-jwt-test-secret';
  let app: INestApplication;
  let t: ReturnType<typeof setup>;
  let post: (headers?: Record<string, string>) => Promise<Response>;
  let token: string;

  beforeEach(async () => {
    t = setup();
    const ref = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: JWT_SECRET })],
      controllers: [MssStaffSigninController],
      providers: [
        JwtStrategy,
        { provide: ConfigService, useValue: { get: () => JWT_SECRET } },
        // Bộ nhớ đệm phiên còn ghi ADMIN dù DB đã đổi.
        { provide: SessionStateService, useValue: { get: async () => ({ role: 'ADMIN', isBlocked: false }) } },
        { provide: MssStaffSigninService, useValue: t.service },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();
    app = ref.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    token = ref.get(JwtService).sign({ sub: 'admin1', role: 'ADMIN' });
    const url = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}/admin/mss/staff-signin`;
    post = (headers = {}) => fetch(url, { method: 'POST', headers });
  });
  afterEach(() => app.close());

  it('trang khác chỉ mượn được cookie của trình duyệt: 401, không gọi MSS', async () => {
    const res = await post({ origin: 'https://evil.example.test', cookie: `accessToken=${token}; Authorization=${token}`, 'content-type': 'text/plain' });
    expect(res.status).toBe(401);
    expect(t.calls).toHaveLength(0);
  });

  it('phiên cũ còn ghi ADMIN nhưng dữ liệu đã hạ vai trò: 403, không gọi MSS', async () => {
    t.demote();
    expect((await post({ authorization: `Bearer ${token}` })).status).toBe(403);
    expect(t.calls).toHaveLength(0);
  });

  it('quản trị viên bấm: trả vé kèm no-store', async () => {
    const res = await post({ authorization: `Bearer ${token}` });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ url: t.net.url });
  });
});

describe('thu hồi khi gỡ quyền', () => {
  it.each([[201], [500]])('bị gỡ, thu hồi xong rồi được cấp lại đúng lúc đang chờ vé (MSS trả %d): lần gỡ sau vẫn gọi DELETE', async (code) => {
    const t = setup();
    t.net.status.POST = code;
    t.net.onCall = () => {
      t.net.onCall = undefined;
      const row = t.rows.get('admin1')!;
      t.rows.set('admin1', { ...row, revokedAt: later(0) });
    };
    await status(t.service.issue('admin1', NOW));
    expect(t.rows.get('admin1')!.revokedAt).toBeNull();
    t.demote();
    await expect(t.service.revokeDue(later(1))).resolves.toEqual({ revoked: 1, failed: 0 });
    expect(t.calls.at(-1)!.method).toBe('DELETE');
  });

  it.each([['1e20'], ['99999999']])('Retry-After dị thường (%s): vẫn thử lại trong năm phút', async (retryAfter) => {
    const t = setup();
    await t.service.issue('admin1', NOW);
    t.demote();
    t.net.status.DELETE = 503;
    t.net.retryAfter = retryAfter;
    await expect(t.service.revokeDue(later(1))).resolves.toEqual({ revoked: 0, failed: 1 });
    expect(t.rows.get('admin1')!.nextAttemptAt!.getTime()).toBeLessThanOrEqual(later(6).getTime());
  });

  it('một dòng hỏng không chặn việc thu hồi của người khác', async () => {
    const t = setup();
    await t.service.issue('admin1', NOW);
    const good = t.rows.get('admin1')!;
    t.rows.clear();
    t.rows.set('..', { ...good, userId: '..' });
    t.rows.set('admin1', good);
    t.demote();
    await expect(t.service.revokeDue(later(1))).resolves.toEqual({ revoked: 1, failed: 1 });
    expect(t.rows.get('admin1')!.revokedAt).toEqual(later(1));
  });

  it.each([[201], [202], [204]])('MSS trả %d: chưa phải 200 thì chưa xong, gọi lại tới khi được 200', async (code) => {
    const t = setup();
    await t.service.issue('admin1', NOW);
    t.demote();
    t.net.status.DELETE = code;
    await expect(t.service.revokeDue(later(1))).resolves.toEqual({ revoked: 0, failed: 1 });
    expect(t.rows.get('admin1')).toMatchObject({ revokedAt: null, revokeAttempts: 1 });
    t.net.status.DELETE = 200;
    await expect(t.service.revokeDue(later(10))).resolves.toEqual({ revoked: 1, failed: 0 });
  });

  it.each([[401], [404], [409], [429], [500], [503]])('MSS trả %d: lần sau ký lại với giờ mới', async (code) => {
    const t = setup();
    await t.service.issue('admin1', NOW);
    t.demote();
    const clock = jest.spyOn(Date, 'now');
    t.net.status.DELETE = code;
    clock.mockReturnValue(later(1).getTime());
    await t.service.revokeDue(later(1));
    t.net.status.DELETE = 200;
    clock.mockReturnValue(later(10).getTime());
    await expect(t.service.revokeDue(later(10))).resolves.toEqual({ revoked: 1, failed: 0 });
    expect(t.signed.slice(1).map((s) => s.at)).toEqual([later(1).getTime() / 1000, later(10).getTime() / 1000]);
  });

  it('409 revocation_out_of_date: đọc lại vai trò, còn bị gỡ thì gọi tiếp, đã được cấp lại thì thôi', async () => {
    const t = setup();
    await t.service.issue('admin1', NOW);
    t.demote();
    t.net.status.DELETE = 409;
    t.net.code = 'revocation_out_of_date';
    await expect(t.service.revokeDue(later(1))).resolves.toEqual({ revoked: 0, failed: 1 });
    expect(t.rows.get('admin1')).toMatchObject({ revokedAt: null, lastError: 'revocation_out_of_date' });
    await expect(t.service.revokeDue(later(10))).resolves.toEqual({ revoked: 0, failed: 1 });
    t.users.get('admin1')!.role = 'ADMIN';
    await expect(t.service.revokeDue(later(20))).resolves.toEqual({ revoked: 0, failed: 0 });
    expect(t.calls.filter((c) => c.method === 'DELETE')).toHaveLength(2);
  });

  it.each<[string, (t: ReturnType<typeof setup>) => unknown]>([
    ['hạ vai trò', (t) => t.demote()],
    ['khoá tài khoản', (t) => (t.users.get('admin1')!.isBlocked = true)],
    ['gộp tài khoản', (t) => (t.users.get('admin1')!.mergedIntoId = 'khac')],
    ['xoá tài khoản', (t) => t.users.delete('admin1')],
  ])('%s: gọi DELETE một lần', async (_n, change) => {
    const t = setup();
    await t.service.issue('admin1', NOW);
    await expect(t.service.revokeDue(later(1))).resolves.toEqual({ revoked: 0, failed: 0 });
    change(t);
    await expect(t.service.revokeDue(later(2))).resolves.toEqual({ revoked: 1, failed: 0 });
    await t.service.revokeDue(later(3));
    expect(t.calls.slice(1)).toEqual([{ method: 'DELETE', path: '/api/ext/tubu/v1/staff-signin/admin1', body: '' }]);
  });

  it('MSS lỗi: lùi giờ rồi thử lại tới khi được, không bỏ cuộc', async () => {
    const t = setup();
    await t.service.issue('admin1', NOW);
    t.demote();
    t.net.status.DELETE = 500;
    let at = later(1);
    for (let i = 1; i <= 12; i++) {
      await t.service.revokeDue(at);
      const row = t.rows.get('admin1')!;
      expect(row).toMatchObject({ revokedAt: null, revokeAttempts: i });
      expect(row.nextAttemptAt!.getTime()).toBeGreaterThan(at.getTime());
      // MSS chạy lại thì người đã bị gỡ quyền không được giữ phiên thêm quá năm phút.
      expect(row.nextAttemptAt!.getTime() - at.getTime()).toBeLessThanOrEqual(5 * 60_000);
      const sent = t.calls.length;
      await t.service.revokeDue(new Date(row.nextAttemptAt!.getTime() - 1));
      expect(t.calls).toHaveLength(sent);
      at = row.nextAttemptAt!;
    }
    t.net.status.DELETE = 200;
    await expect(t.service.revokeDue(at)).resolves.toEqual({ revoked: 1, failed: 0 });
  });

  it('404 chưa phải đã thu hồi (MSS tắt cổng cũng trả 404): giữ lại để thử tiếp', async () => {
    const t = setup();
    await t.service.issue('admin1', NOW);
    t.demote();
    t.net.status.DELETE = 404;
    await expect(t.service.revokeDue(later(1))).resolves.toEqual({ revoked: 0, failed: 1 });
  });

  it('tắt cờ vẫn thu hồi', async () => {
    const opts: { flag: unknown } = { flag: true };
    const t = setup(opts);
    await t.service.issue('admin1', NOW);
    opts.flag = false;
    t.demote();
    await expect(t.service.revokeDue(later(1))).resolves.toEqual({ revoked: 1, failed: 0 });
  });

  it('được cấp lại quyền trong lúc đang thu hồi người khác: không bị thu hồi', async () => {
    const t = setup();
    t.users.set('admin2', { id: 'admin2', fullName: null, role: 'ADMIN', isBlocked: false, mergedIntoId: null });
    await t.service.issue('admin1', NOW);
    await t.service.issue('admin2', NOW);
    t.demote();
    t.users.get('admin2')!.role = 'CUSTOMER';
    t.net.onCall = () => (t.users.get('admin2')!.role = 'ADMIN');
    await expect(t.service.revokeDue(later(1))).resolves.toEqual({ revoked: 1, failed: 0 });
    expect(t.rows.get('admin2')!.revokedAt).toBeNull();
  });

  it('được cấp lại quyền rồi mở MSS: dòng sống lại, gỡ lần nữa thì thu hồi lần nữa', async () => {
    const t = setup();
    await t.service.issue('admin1', NOW);
    t.demote();
    await t.service.revokeDue(later(1));
    t.users.get('admin1')!.role = 'ADMIN';
    await t.service.issue('admin1', later(2));
    expect(t.rows.get('admin1')).toMatchObject({ revokedAt: null, revokeAttempts: 0, nextAttemptAt: null });
    t.demote();
    await expect(t.service.revokeDue(later(3))).resolves.toEqual({ revoked: 1, failed: 0 });
  });
});

it('cờ chỉ lưu được true hoặc false', () => {
  expect(MSS_JSON_RULES[MSS_STAFF_SIGNIN_KEY]!(true)).toBeNull();
  expect(MSS_JSON_RULES[MSS_STAFF_SIGNIN_KEY]!('true')).not.toBeNull();
});
