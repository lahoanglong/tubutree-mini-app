import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Logger } from '@nestjs/common';
import * as ts from 'typescript';
import type { PrismaService } from '../../../prisma/prisma.service';
import { MssBridgeSender } from '../../auth/web-login/phone-otp.channels';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { MssCartEventSender, type MssCartClaimedRow } from './mss-cart-event.sender';
import { readMssEnv } from './mss-config';
import { MSS_EXTERNAL_POINTS_ZALO_KEY } from './mss-flag-keys';
import type { MssHealthService } from './mss-health.service';
import { MssPointsEventSender } from './mss-points-event.sender';
import { MssClient, type MssFetch } from './mss.client';

/**
 * Bản chữ ký MSS đòi ở từng route Tubu có gọi, chép từ `requireBound` của `src/app/api/ext/tubu/v1/<route>/route.ts` (repo MSS, origin/master
 * 9c8fc868f7). `v2`: chữ ký v1 bị trả 401 và sự kiện mất luôn. `any`: MSS nhận cả hai.
 * Gọi route mới thì mở tệp route bên MSS, xem có `requireBound: true` không, rồi thêm dòng ở đây.
 */
const ROUTES: Record<string, 'v2' | 'any'> = {
  'POST /cart-events': 'v2',
  'POST /points-events': 'v2',
  'POST /refill-events': 'v2',
  'POST /staff-events': 'v2',
  'POST /login-otp/send': 'v2',
  'POST /staff-signin': 'v2',
  'DELETE /staff-signin/:x': 'v2',
  'PUT /orders/:x/mirror': 'v2',
  'GET /health': 'any',
  'POST /order-events': 'any',
  'GET /order-events/:x': 'any',
  'GET /catalog/products': 'any',
  'GET /catalog/products/:x': 'any',
  'GET /catalog/preview': 'any',
};

const SRC = join(__dirname, '../../..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

interface MssCall {
  at: string;
  /** `POST /cart-events`; null khi không đọc được method hay đường dẫn từ mã. */
  route: string | null;
  bound: boolean;
}

/** Hằng chuỗi `MSS_*_PATH` khai ở bất kỳ tệp nào. */
function pathConstants(files: ts.SourceFile[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const sf of files)
    for (const st of sf.statements)
      if (ts.isVariableStatement(st))
        for (const d of st.declarationList.declarations)
          if (ts.isIdentifier(d.name) && /^MSS_\w+_PATH$/.test(d.name.text) && d.initializer && ts.isStringLiteralLike(d.initializer)) out.set(d.name.text, d.initializer.text);
  return out;
}

function pathOf(node: ts.Expression, constants: Map<string, string>): string | null {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isIdentifier(node)) return constants.get(node.text) ?? null;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => ((ts.isIdentifier(s.expression) && constants.get(s.expression.text)) || ':x') + s.literal.text).join('');
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = pathOf(node.left, constants);
    return left === null ? null : left + (pathOf(node.right, constants) ?? ':x');
  }
  return null;
}

/** Mọi `.request(` trong tệp có nhắc `MssClient`, cộng lời gọi `/health` nằm trong chính MssClient. */
function mssCalls(files: ts.SourceFile[]): MssCall[] {
  const constants = pathConstants(files);
  const calls: MssCall[] = [];
  for (const sf of files) {
    if (!/\bMssClient\b/.test(sf.text)) continue;
    const inClient = sf.fileName.endsWith('/mss.client.ts');
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const [method, path, options] = node.arguments;
        const literalMethod = method && ts.isStringLiteralLike(method) ? method.text : null;
        const name = node.expression.name.text;
        if (inClient ? ['send', 'request'].includes(name) && literalMethod !== null : name === 'request') {
          const target = path ? pathOf(path, constants) : null;
          const bound =
            !!options &&
            ts.isObjectLiteralExpression(options) &&
            !options.properties.some(ts.isSpreadAssignment) &&
            options.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'bound' && p.initializer.kind === ts.SyntaxKind.TrueKeyword);
          calls.push({
            at: `${relative(SRC, sf.fileName)}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`,
            route: literalMethod && target ? `${literalMethod} ${target.split('?')[0]}` : null,
            bound,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return calls;
}

const parse = (name: string, text: string) => ts.createSourceFile(name, text, ts.ScriptTarget.ES2022, true);

/** Lỗi của một lời gọi; chuỗi rỗng là đạt. */
function problemOf(call: MssCall): string {
  if (!call.route) return `${call.at}: không đọc được method hay đường dẫn, viết thẳng trong lời gọi hoặc qua hằng MSS_*_PATH`;
  const need = ROUTES[call.route];
  if (!need) return `${call.at}: ${call.route} chưa có trong ROUTES, xem requireBound của route đó bên MSS`;
  return need === 'v2' && !call.bound ? `${call.at}: ${call.route} thiếu bound: true` : '';
}

describe('mọi lời gọi sang MSS ký đúng bản chữ ký', () => {
  const calls = mssCalls(sourceFiles(SRC).map((f) => parse(f, readFileSync(f, 'utf8'))));

  it('route MSS chỉ nhận v2 thì lời gọi có bound: true; route lạ thì đỏ', () => {
    expect(calls.map(problemOf).filter(Boolean)).toEqual([]);
  });

  it('bộ quét thấy đủ các route trong bảng (không mù)', () => {
    expect([...new Set(calls.map((c) => c.route))].sort()).toEqual(Object.keys(ROUTES).sort());
  });

  it('bộ quét bắt được route mới, đường ghép chuỗi, và đường không đọc được', () => {
    const file = parse(
      join(SRC, 'x.ts'),
      `import { MssClient } from './mss.client';
       const MSS_NEW_PATH = '/staff-signin';
       c.request('POST', '/promo/quote', { bound: true });
       c.request('DELETE', MSS_NEW_PATH + '/' + id, {});
       c.request<{ a: number }>('GET', \`/orders/\${code}?x=1\`);
       c.request('PUT', path, { bound: true });
       c.request('POST', '/cart-events', opts);`,
    );
    const got = mssCalls([file]);
    expect(got.map((c) => c.route)).toEqual(['POST /promo/quote', 'DELETE /staff-signin/:x', 'GET /orders/:x', null, 'POST /cart-events']);
    expect(got.map(problemOf).every(Boolean)).toBe(true);
  });
});

describe('MSS từ chối v1: ba đường gửi vẫn được nhận', () => {
  const SECRET = 'outbound-secret-not-for-prod-0123456789';
  const env = readMssEnv({
    NODE_ENV: 'test',
    MSS_BASE_URL: 'https://mss.example.test',
    MSS_KEY_ID: 'tubu-test',
    MSS_OUTBOUND_SECRET: SECRET,
    MSS_INBOUND_SECRET: 'inbound-secret-not-for-prod-0123456789',
  });

  /** Kiểm như `verifyTubuRequest` + `requireBound` bên MSS; công thức viết lại ở đây, không dùng bộ ký của Tubu. */
  function strictMss(answer: { status: number; body: unknown }) {
    const statuses: number[] = [];
    const fetch: MssFetch = async (url, init) => {
      const h = new Headers(init.headers);
      const u = new URL(url);
      const text = `v2.${h.get('x-tubu-timestamp')}.${init.method}.${h.get('idempotency-key') ?? ''}.${u.pathname}${u.search}.${String(init.body ?? '')}`;
      const ok = h.get('x-tubu-signature') === `v2=${createHmac('sha256', SECRET).update(text, 'utf8').digest('hex')}`;
      const res = ok ? answer : { status: 401, body: { error: 'unauthorized', message: 'This endpoint needs a v2 signature' } };
      statuses.push(res.status);
      return new Response(JSON.stringify(res.body), { status: res.status, headers: { 'content-type': 'application/json' } });
    };
    return { client: new MssClient(() => env, fetch), statuses };
  }

  beforeEach(() => {
    for (const level of ['log', 'warn', 'error', 'debug'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('MSS giả đúng là từ chối v1', async () => {
    const mss = strictMss({ status: 202, body: {} });
    await expect(mss.client.request('POST', '/cart-events', { body: '{}' })).rejects.toMatchObject({ kind: 'unauthorized' });
  });

  it.each(['cart.abandoned', 'cart.recovered'])('POST /cart-events (%s): ACCEPTED', async (type) => {
    const now = new Date('2026-12-30T03:00:00Z');
    const phone = '0900000123';
    const updateMany = jest.fn(async (_args: unknown) => ({ count: 1 }));
    const user = { phone, phoneVerifiedAt: now, isBlocked: false, notifyPromo: true, notifyPromoAt: now, notifyOrderZalo: true, notifyOrderZaloAt: now, notifyOrderZaloSource: 'checkout' };
    const prisma = {
      mssCartEvent: { updateMany },
      cart: { findUnique: async () => ({ updatedAt: now, items: [{ id: 'i1' }] }) },
      order: { findFirst: async () => null },
      user: { findUnique: async () => user },
      accountDeletionRequest: { findFirst: async () => null },
    };
    const mss = strictMss({ status: 202, body: { status: 'queued' } });
    const sender = new MssCartEventSender(prisma as unknown as PrismaService, mss.client, {} as MssHealthService);
    const row: MssCartClaimedRow = {
      id: 'r1',
      eventId: '01JZX3K9Q2ABCDEFGHJKMNPQRS',
      type,
      userId: 'u1',
      cartId: 'c1',
      cartUpdatedAt: new Date(now.getTime() - 3_600_000),
      cartRemindedAt: now,
      body: JSON.stringify({ customer: { phone }, cart: { first_item_name: 'Nước rửa chén hữu cơ' } }),
      attempts: 1,
      expiresAt: new Date(now.getTime() + 3_600_000),
    };
    await expect(sender.deliver(row, now)).resolves.toBe('ACCEPTED');
    expect(mss.statuses).toEqual([202]);
    expect(updateMany.mock.calls[0]![0]).toMatchObject({ data: { status: 'ACCEPTED', lastHttpStatus: 202 } });
  });

  it('POST /points-events: được nhận', async () => {
    const mss = strictMss({ status: 202, body: { ok: true } });
    const config = { get: async (key: string, fallback?: unknown) => (key === MSS_EXTERNAL_POINTS_ZALO_KEY ? true : fallback) } as unknown as SystemConfigService;
    await new MssPointsEventSender(config, mss.client).forward({
      userId: 'u1',
      phone: '0900000123',
      phoneVerified: true,
      templateCode: 'EXTERNAL_POINTS_PENDING',
      data: { points: '1.250', code: 'SPX******789' },
      dedupeKey: 'ext-pending:c1:1',
      expectedDate: new Date('2026-12-31T03:00:00Z'),
    });
    expect(mss.statuses).toEqual([202]);
  });

  it('POST /login-otp/send: được nhận', async () => {
    const mss = strictMss({ status: 200, body: { status: 'processed', delivery: 'sent_message' } });
    await expect(new MssBridgeSender(mss.client).send('+84900000123', '482913')).resolves.toEqual({ delivered: true, zaloDelivery: 'message' });
    expect(mss.statuses).toEqual([200]);
  });

  it('đường ghép có query: chữ ký v2 phủ cả query như MSS tính', async () => {
    const mss = strictMss({ status: 200, body: {} });
    await expect(mss.client.request('GET', '/orders/A1?x=1&y=2', { bound: true })).resolves.toMatchObject({ status: 200 });
  });
});
