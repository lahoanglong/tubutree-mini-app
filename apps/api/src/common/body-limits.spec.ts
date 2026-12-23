import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import { JwtService } from '@nestjs/jwt';
import express from 'express';
import {
  bodyParserErrorHandler,
  BODY_TOO_COMPLEX_MESSAGE,
  BODY_TOO_LARGE_MESSAGE,
  createBodyParsers,
  eventsBodyParser,
  scanRawJson,
  CHARSET_UNSUPPORTED_MESSAGE, ENCODING_UNSUPPORTED_MESSAGE,
  inspectBody,
  MAX_ARRAY_LENGTH,
  MAX_BODY_DEPTH,
  MAX_BODY_NODES,
  MAX_KEYS_PER_OBJECT,
  PANCAKE_TOKEN_INVALID_MESSAGE,
  PANCAKE_TOKEN_MISSING_SECRET_MESSAGE,
  pancakeWebhookTokenGuard,
  NUL_CHAR_MESSAGE,
  privateNoStoreForAuthenticated,
  requestInputGuard,
} from './body-limits';

const bodyOf = async (res: Response) => (await res.json()) as { message?: unknown; statusCode?: number };

/** Cùng thứ tự middleware với bootstrap.ts (events → parser theo nhóm → lỗi parser → guard → no-store). */
const REFRESH_TTL_DAYS = 30;
const ACCESS_SECRET = 'test-access-secret-0123456789abcdef0123';
const validJwt = () => new JwtService().sign({ sub: 'u1' }, { secret: ACCESS_SECRET, expiresIn: '5m' });

function buildApp() {
  const app = express();
  app.use('/api/events', eventsBodyParser());
  app.use(pancakeWebhookTokenGuard);
  app.use(...createBodyParsers(ACCESS_SECRET, REFRESH_TTL_DAYS), bodyParserErrorHandler, requestInputGuard);
  app.use(privateNoStoreForAuthenticated);
  app.use((req, res) => {
    if (req.path === '/api/public-cached') res.setHeader('Cache-Control', 'public, max-age=60');
    const raw = (req as { rawBody?: Buffer }).rawBody;
    res.json({ ok: true, keys: Object.keys(req.body ?? {}).length, raw: raw ? raw.toString('utf8') : null });
  });
  return app;
}

// Test không phụ thuộc secret của shell (set -a; . .env): ca nào cần secret tự đặt.
const SHELL_PANCAKE_SECRET = process.env.PANCAKE_WEBHOOK_SECRET;
delete process.env.PANCAKE_WEBHOOK_SECRET;
afterAll(() => {
  if (SHELL_PANCAKE_SECRET !== undefined) process.env.PANCAKE_WEBHOOK_SECRET = SHELL_PANCAKE_SECRET;
});

describe('giới hạn thân request (BAOMAT-01, BAOMAT-03, BAOMAT-08)', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    server = buildApp().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  // Mặc định mang JWT hợp lệ: tầng 10 MB chỉ mở cho request có Bearer đúng; ca ẩn danh dùng postAnon.
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${validJwt()}`, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

  describe('quét thô trước JSON.parse (route 10 MB không cần token)', () => {
    const manyKeys = (n: number) => `{${Array.from({ length: n }, (_, i) => `"k${i}":1`).join(',')}}`;
    it.each(['/api/admin/x', '/api/feed', '/api/webhooks/pancake'])('%s: thân hàng trăm nghìn khoá bị loại mà JSON.parse không chạy trên thân đó', async (path) => {
      const raw = manyKeys(path.includes('webhooks') ? 250_000 : 300_000);
      const spy = jest.spyOn(JSON, 'parse');
      try {
        const res = await post(path, raw);
        expect(res.status).toBe(400);
        expect(await bodyOf(res)).toMatchObject({ message: BODY_TOO_COMPLEX_MESSAGE });
        expect(spy.mock.calls.some(([arg]) => typeof arg === 'string' && arg.length > 100_000)).toBe(false);
      } finally {
        spy.mockRestore();
      }
    });
    it('thân lồng quá sâu bị loại khi quét thô; dấu ngoặc trong chuỗi không bị tính', async () => {
      expect((await post('/api/admin/x', '['.repeat(40) + ']'.repeat(40))).status).toBe(400);
      expect((await post('/api/admin/x', { s: '{'.repeat(5000) + '[[[[[[[[[[[[[[[[[\\"' })).status).toBe(200);
    });
    it('quét thô bắt thân lồng sâu quá 1024 byte, JSON.parse không chạy', async () => {
      const raw = `{"pad":"${'x'.repeat(2000)}","d":${'['.repeat(40)}${']'.repeat(40)}}`;
      const spy = jest.spyOn(JSON, 'parse');
      try {
        expect((await post('/api/admin/x', raw)).status).toBe(400);
        expect(spy.mock.calls.some(([arg]) => typeof arg === 'string' && arg.length > 2000)).toBe(false);
      } finally {
        spy.mockRestore();
      }
      expect(scanRawJson(Buffer.from('['.repeat(11) + ']'.repeat(11)), 6000, 10)).toBe(false);
      expect(scanRawJson(Buffer.from('['.repeat(10) + ']'.repeat(10)), 6000, 10)).toBe(true);
    });
    it('thân hợp lệ lớn nhất (500 dòng × 5 trường) vẫn qua', async () => {
      const items = Array.from({ length: 500 }, (_, i) => ({ a: i, b: 'x', c: 1, d: true, e: null }));
      expect((await post('/api/admin/x', { items })).status).toBe(200);
    });
  });

  describe('charset khác UTF-8 bị từ chối trước khi giải mã (BAOMAT-01)', () => {
    const utf7 = `{"note":"${'a+ACI-'.repeat(40_000)}"}`;
    const utf16 = Buffer.from(`{"note":"${'a'.repeat(100_000)}"}`, 'utf16le');
    it.each(['/api/feed/posts', '/api/auth/guest', '/api/webhooks/pancake', '/api/events'])('%s: utf-7 → 415 nhanh, không JSON.parse', async (path) => {
      const spy = jest.spyOn(JSON, 'parse');
      const t = Date.now();
      try {
        const res = await post(path, utf7, { 'content-type': 'application/json; charset=utf-7' });
        expect(res.status).toBe(415);
        expect(await bodyOf(res)).toMatchObject({ message: CHARSET_UNSUPPORTED_MESSAGE });
        expect(spy.mock.calls.some(([arg]) => typeof arg === 'string' && arg.length > 100_000)).toBe(false);
      } finally {
        spy.mockRestore();
      }
      expect(Date.now() - t).toBeLessThan(2000);
    });
    it('utf-16le → 415', async () => {
      const res = await post('/api/feed/posts', utf16 as unknown as string, { 'content-type': 'application/json; charset=utf-16le' });
      expect(res.status).toBe(415);
    });
    it('charset=utf-8 (hoa/thường) và không khai báo vẫn qua', async () => {
      expect((await post('/api/feed/posts', { a: 1 }, { 'content-type': 'application/json; charset=UTF-8' })).status).toBe(200);
      expect((await post('/api/feed/posts', { a: 1 })).status).toBe(200);
    });
  });

  describe('trần dung lượng theo nhóm route', () => {
    const big = { note: 'x'.repeat(300_000) };
    it('route thường: thân 300 KB → 413 JSON', async () => {
      const res = await post('/api/auth/guest', big);
      expect(res.status).toBe(413);
      expect(await bodyOf(res)).toMatchObject({ statusCode: 413, message: BODY_TOO_LARGE_MESSAGE });
    });
    it('route thường: thân nhỏ vẫn qua', async () => {
      expect((await post('/api/auth/guest', { deviceId: 'abc' })).status).toBe(200);
    });
    it.each([
      '/api/feed',
      '/api/orders/TUBU1/return-request',
      '/api/products/san-pham-a/reviews',
      '/api/merchant/products',
      '/api/storefront/me',
      '/api/brand/me',
      '/api/dealer/register',
      '/api/staff/shifts/swap',
      '/api/admin/catalog-products',
      '/api/admin/dealer-prices/import',
    ])('route nhận ảnh/CSV %s nhận 300 KB', async (path) => {
      expect((await post(path, big)).status).toBe(200);
    });
    it('route ảnh nhận tới 6 ảnh 1,5M ký tự', async () => {
      const body = { images: Array.from({ length: 6 }, () => 'data:image/png;base64,' + 'A'.repeat(1_500_000)) };
      expect((await post('/api/orders/TUBU1/return-request', body)).status).toBe(200);
    });
    it('đánh giá đơn khách vãng lai: 3 ảnh tối đa của DTO qua khi không có Bearer, trên 1 MB → 413, nhiều nút → 400', async () => {
      const anon = { authorization: '' };
      const path = '/api/checkout/guest/orders/TUBU1/reviews';
      const photos = (n: number, length: number) => ({ slug: 'a', rating: 5, comment: 'ế'.repeat(2000), images: Array.from({ length: n }, () => 'x'.repeat(length)) });
      expect((await post(path, photos(3, 300_000), anon)).status).toBe(200);
      expect((await post(path, photos(4, 300_000), anon)).status).toBe(413);
      expect((await post(path, { items: Array.from({ length: 7_000 }, () => 1) }, anon)).status).toBe(400);
      expect((await post('/api/checkout/guest/orders', photos(3, 300_000), anon)).status).toBe(413);
      expect((await post(`${path}/x`, photos(3, 300_000), anon)).status).toBe(413);
    });
    it('Pancake (webhook 10 MB) nhận 800 KB, route thường thì không', async () => {
      const body = { data: 'x'.repeat(800_000) };
      expect((await post('/api/webhooks/pancake', body)).status).toBe(200);
      expect((await post('/api/cart/coupon', body)).status).toBe(413);
    });
    it('Pancake nhận thân 2 MB / 50 000 nút; webhook khác giữ trần 64 KB / 20 000 nút', async () => {
      const wide = JSON.stringify({ items: Array.from({ length: 50_000 }, (_, i) => ({ i })), pad: 'x'.repeat(1_200_000) });
      const res = await post('/api/webhooks/pancake', wide);
      expect(res.status).toBe(200);
      expect((await post('/api/webhooks/zalo-oa', wide)).status).toBe(413);
      const nodes = JSON.stringify({ items: Array.from({ length: 50_000 }, () => 1) });
      expect((await post('/api/webhooks/pancake', nodes)).status).toBe(200);
      expect((await post('/api/webhooks/zalo-oa', nodes)).status).toBe(413);
      const manyNodesUnderLimit = JSON.stringify({ items: Array.from({ length: 25_000 }, () => 1) });
      expect(manyNodesUnderLimit.length).toBeLessThan(64 * 1024);
      expect((await post('/api/webhooks/zalo-oa', manyNodesUnderLimit)).status).toBe(400);
    });
    it.each([
      '/api/webhooks/zalopay',
      '/api/webhooks/cashback/accesstrade',
      '/api/webhooks/accesstrade',
      '/api/webhooks/zalo-miniapp',
      '/api/webhooks/zalo-oa',
      '/api/webhooks/gomdon',
      '/api/webhooks/gomdon/mot-token',
      '/api/integrations/mss/order-events',
    ])('webhook sự kiện nhỏ %s: thân 65 KB → 413 JSON, thân 60 KB và thân nhỏ vẫn qua', async (path) => {
      const res = await post(path, { pad: 'x'.repeat(65 * 1024) });
      expect(res.status).toBe(413);
      expect(await bodyOf(res)).toMatchObject({ statusCode: 413, message: BODY_TOO_LARGE_MESSAGE });
      expect((await post(path, { pad: 'x'.repeat(60 * 1024) })).status).toBe(200);
      expect((await post(path, { data: '{"amount":1}', mac: 'abc', type: 1 })).status).toBe(200);
    });
    it('route MSS dùng hình dạng thân của webhook (lô 600 phần tử, lồng 12 tầng) chứ không phải hình dạng route thường', async () => {
      const batch = { events: Array.from({ length: 600 }, (_, i) => ({ i })) };
      let deep: unknown = { v: 1 };
      for (let i = 0; i < 12; i++) deep = { n: deep };
      expect((await post('/api/integrations/mss/order-events', batch)).status).toBe(200);
      expect((await post('/api/integrations/mss/order-events', { deep })).status).toBe(200);
      expect((await post('/api/cart/coupon', batch)).status).toBe(400);
      expect((await post('/api/cart/coupon', { deep })).status).toBe(400);
    });
    it.each(['/api/integrations/mss/catalog-sync', '/api/internal/mss/catalog-sync', '/api/Integrations/MSS/catalog-sync/'])(
      'MSS đẩy nội dung + tồn %s: thân 600 KB qua và giữ byte gốc cho HMAC, quá 1 MB thì 413',
      async (path) => {
        const body = JSON.stringify({ sync_id: 'sync-0001', products: [{ pad: 'x'.repeat(600 * 1024) }] });
        const res = await post(path, body);
        expect(res.status).toBe(200);
        expect(((await res.json()) as { raw: string | null }).raw).toBe(body);
        expect((await post(path, { pad: 'x'.repeat(1_100_000) })).status).toBe(413);
      },
    );
    it('lô MSS đẩy sang 28 000 nút (20 tài liệu đầy đủ) qua; route MSS khác vẫn trần 20 000 nút; quá 100 000 nút thì 400', async () => {
      const docs = (n: number) => ({ sync_id: 'sync-0001', products: Array.from({ length: 20 }, () => ({ images: new Array(n).fill(0) })) });
      expect((await post('/api/integrations/mss/catalog-sync', docs(1_400))).status).toBe(200);
      expect((await post('/api/internal/mss/order-events', docs(1_400))).status).toBe(400);
      expect((await post('/api/integrations/mss/catalog-sync', docs(6_000))).status).toBe(400);
    });
    it('route MSS khác (cả tên /api/internal/mss) vẫn trần 64 KB của webhook; đường con của catalog-sync không được trần 1 MB', async () => {
      const big = { pad: 'x'.repeat(65 * 1024) };
      expect((await post('/api/internal/mss/order-events', big)).status).toBe(413);
      expect((await post('/api/integrations/mss/catalog-sync/x', big)).status).toBe(413);
      expect((await post('/api/internal/mss/order-events', { a: 1 })).status).toBe(200);
    });
    it('webhook sự kiện nhỏ: thân 65 KB gửi dạng gzip cũng 413 (trần áp sau giải nén)', async () => {
      const gz = gzipSync(JSON.stringify({ pad: 'x'.repeat(65 * 1024) }));
      const res = await fetch(base + '/api/webhooks/zalopay', { method: 'POST', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' }, body: gz });
      expect(res.status).toBe(413);
      const small = await fetch(base + '/api/webhooks/zalopay', { method: 'POST', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' }, body: gzipSync('{"a":1}') });
      expect(small.status).toBe(200);
    });
    it('Pancake: thân 2 MB (một chuỗi) qua, zalo-oa 413; vượt 10 MB thì 413', async () => {
      const two = { data: 'x'.repeat(2_000_000) };
      expect((await post('/api/webhooks/pancake', two)).status).toBe(200);
      expect((await post('/api/webhooks/zalo-oa', two)).status).toBe(413);
      expect((await post('/api/webhooks/pancake', { data: 'x'.repeat(10_500_000) })).status).toBe(413);
    });
    it('regex nhóm route không phân biệt hoa thường như Express: /api/Admin, /API/Webhooks/Pancake', async () => {
      expect((await post('/api/Admin/catalog-products', { note: 'x'.repeat(2_000_000) })).status).toBe(200);
      expect((await post('/api/FEED', { note: 'x'.repeat(2_000_000) })).status).toBe(200);
      expect((await post('/API/Webhooks/Pancake', { data: 'x'.repeat(2_000_000) })).status).toBe(200);
      expect((await post('/api/Webhooks/zalo-oa', { data: 'x'.repeat(2_000_000) })).status).toBe(413);
    });
    it('urlencoded quá nhiều tham số → JSON 400', async () => {
      const body = Array.from({ length: 1500 }, (_, i) => `k${i}=1`).join('&');
      const res = await fetch(base + '/api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
      expect(res.status).toBe(400);
      expect(await bodyOf(res)).toMatchObject({ statusCode: 400, message: BODY_TOO_COMPLEX_MESSAGE });
    });
    it('/api/events giữ trần 512 KB riêng', async () => {
      expect((await post('/api/events', { data: 'x'.repeat(400_000) })).status).toBe(200);
      expect((await post('/api/events', { data: 'x'.repeat(600_000) })).status).toBe(413);
    });
    it('JSON hỏng → 400 JSON', async () => {
      const res = await post('/api/auth/guest', '{"a":');
      expect(res.status).toBe(400);
      expect(typeof (await bodyOf(res)).message).toBe('string');
    });
  });

  describe('thân quá nhiều khoá/phần tử/tầng lồng', () => {
    const keys = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 1]));
    it('1 object 20 000 khoá lạ (~200 KB, mẫu dos1) → 400, không tới pipe', async () => {
      const res = await post('/api/affiliate/click', keys(20_000));
      expect(res.status).toBe(400);
      expect((await bodyOf(res)).message).toBe(BODY_TOO_COMPLEX_MESSAGE);
    });
    it('mảng 20 000 object (mẫu dos2) → 400', async () => {
      expect((await post('/api/auth/guest', Array.from({ length: 20_000 }, () => ({})))).status).toBe(400);
    });
    it('items[30 000] (mẫu dos3) → 400', async () => {
      expect((await post('/api/orders/x/return-estimate', { items: Array.from({ length: 30_000 }, () => 1) })).status).toBe(400);
    });
    it('hợp lệ lớn nhất vẫn qua: 500 dòng × 5 trường', async () => {
      const lines = Array.from({ length: MAX_ARRAY_LENGTH }, (_, i) => ({ a: i, b: 'x', c: 1, d: true, e: null }));
      expect(MAX_ARRAY_LENGTH * 6).toBeLessThanOrEqual(MAX_BODY_NODES);
      expect((await post('/api/admin/waste/gifts', { lines })).status).toBe(200);
    });
    it('webhook nhiều khoá hơn route thường vẫn qua', async () => {
      const nested = Array.from({ length: 400 }, (_, i) => keys(20 + (i % 3)));
      expect((await post('/api/webhooks/pancake', { data: nested })).status).toBe(200);
      expect((await post('/api/cart/coupon', { data: nested })).status).toBe(400);
    });
    it('webhook không bị trần khoá/mảng/tầng của route thường (chỉ trần tổng nút), tránh mất đơn do 400', async () => {
      let deep: unknown = 1;
      for (let i = 0; i < 30; i++) deep = { a: deep };
      expect((await post('/api/webhooks/pancake', { order: deep })).status).toBe(200);
      expect((await post('/api/webhooks/pancake', { order: keys(MAX_KEYS_PER_OBJECT + 50) })).status).toBe(200);
      expect((await post('/api/webhooks/pancake', { items: Array.from({ length: MAX_ARRAY_LENGTH + 100 }, (_, i) => i) })).status).toBe(200);
      expect((await post('/api/cart/coupon', { order: deep })).status).toBe(400);
    });
  });

  describe('token webhook Pancake kiểm trước khi parse thân', () => {
    const SECRET = 's3cret-token';
    const heavy = JSON.stringify({ items: Array.from({ length: 50_000 }, (_, i) => ({ i })), pad: 'x'.repeat(1_200_000) });
    const saved = { secret: process.env.PANCAKE_WEBHOOK_SECRET, env: process.env.NODE_ENV };
    afterEach(() => {
      if (saved.secret === undefined) delete process.env.PANCAKE_WEBHOOK_SECRET;
      else process.env.PANCAKE_WEBHOOK_SECRET = saved.secret;
      (process.env as Record<string, string | undefined>).NODE_ENV = saved.env;
    });
    const parsedHeavy = (spy: jest.SpyInstance) => spy.mock.calls.some(([arg]) => typeof arg === 'string' && arg.length > 1_000_000);

    it('chưa đặt secret mà NODE_ENV=development (mặc định khi máy chủ quên đặt): 401 trước khi parse thân', async () => {
      delete process.env.PANCAKE_WEBHOOK_SECRET;
      (process.env as Record<string, string | undefined>).NODE_ENV = 'development';
      expect((await post('/api/webhooks/pancake', heavy)).status).toBe(401);
    });
    it('đúng token: thân 2 MB / 50 000 nút qua parser và guard', async () => {
      process.env.PANCAKE_WEBHOOK_SECRET = SECRET;
      const spy = jest.spyOn(JSON, 'parse');
      try {
        expect((await post('/api/webhooks/pancake', heavy, { 'x-webhook-token': SECRET })).status).toBe(200);
        expect(parsedHeavy(spy)).toBe(true);
      } finally {
        spy.mockRestore();
      }
    });
    it.each([
      ['không có token', {}],
      ['token sai', { 'x-webhook-token': 'sai-token!' }],
      ['token khác độ dài', { 'x-webhook-token': 'x' }],
    ])('%s: 401 JSON, JSON.parse không chạy trên thân', async (_name, headers) => {
      process.env.PANCAKE_WEBHOOK_SECRET = SECRET;
      const spy = jest.spyOn(JSON, 'parse');
      try {
        const res = await post('/api/webhooks/pancake', heavy, headers as Record<string, string>);
        expect(res.status).toBe(401);
        expect(await bodyOf(res)).toEqual({ statusCode: 401, message: PANCAKE_TOKEN_INVALID_MESSAGE, error: 'Unauthorized' });
        expect(parsedHeavy(spy)).toBe(false);
      } finally {
        spy.mockRestore();
      }
    });
    it.each([
      ['PUT', '/api/webhooks/pancake'],
      ['PATCH', '/api/webhooks/PANCAKE/x'],
      ['DELETE', '/api/webhooks/pancake'],
    ])('%s %s không token: 401, thân lớn không được parse', async (method, path) => {
      process.env.PANCAKE_WEBHOOK_SECRET = SECRET;
      const spy = jest.spyOn(JSON, 'parse');
      try {
        const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: heavy });
        expect(res.status).toBe(401);
        expect(parsedHeavy(spy)).toBe(false);
      } finally {
        spy.mockRestore();
      }
    });
    it('production chưa có secret → 401, JSON.parse không chạy', async () => {
      delete process.env.PANCAKE_WEBHOOK_SECRET;
      (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
      const spy = jest.spyOn(JSON, 'parse');
      try {
        const res = await post('/api/webhooks/pancake', heavy, { 'x-webhook-token': 'bat-ky' });
        expect(res.status).toBe(401);
        expect(await bodyOf(res)).toEqual({ statusCode: 401, message: PANCAKE_TOKEN_MISSING_SECRET_MESSAGE, error: 'Unauthorized' });
        expect(parsedHeavy(spy)).toBe(false);
      } finally {
        spy.mockRestore();
      }
    });
    it('dev/test chưa có secret → cho qua như controller', async () => {
      delete process.env.PANCAKE_WEBHOOK_SECRET;
      expect((await post('/api/webhooks/pancake', { a: 1 })).status).toBe(200);
    });
    it('route khác không bị hỏi token', async () => {
      process.env.PANCAKE_WEBHOOK_SECRET = SECRET;
      expect((await post('/api/webhooks/zalo-oa', { a: 1 })).status).toBe(200);
    });
  });

  describe('thân gốc cho webhook ký chữ ký (Zalo OA)', () => {
    const exact = '{"url":"https:\\/\\/a.vn\\/x","name":"Lan \\u00c1nh","n":1}';
    it('webhook giữ nguyên byte ở req.rawBody (cả \\/ và \\uXXXX)', async () => {
      const body = (await bodyOf(await post('/api/webhooks/zalo-oa', exact))) as { raw: string | null; keys: number };
      expect(body.raw).toBe(exact);
      expect(body.keys).toBe(3);
    });
    it('webhook Gomdon (cả /gomdon, /gomdon/<token>) giữ nguyên byte ở req.rawBody để kiểm X-Gomdon-Signature', async () => {
      for (const path of ['/api/webhooks/gomdon', '/api/webhooks/gomdon/abcdef-token', '/api/Webhooks/Gomdon']) {
        const body = (await bodyOf(await post(path, exact))) as { raw: string | null; keys: number };
        expect({ path, raw: body.raw }).toEqual({ path, raw: exact });
        expect(body.keys).toBe(3);
      }
    });
    it('webhook Gomdon: thân form (multipart/urlencoded không qua parser JSON) không có thân thô — chỉ xác thực được bằng token', async () => {
      const res = await fetch(base + '/api/webhooks/gomdon/abcdef-token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'status=7&order_id=55',
      });
      const body = (await bodyOf(res)) as { raw: string | null; keys: number };
      expect(body.keys).toBe(2);
      expect(body.raw).toBeNull();
    });
    it('route thường và Pancake không giữ thân gốc', async () => {
      expect(((await bodyOf(await post('/api/cart/coupon', exact))) as { raw: string | null }).raw).toBeNull();
      expect(((await bodyOf(await post('/api/webhooks/pancake', exact))) as { raw: string | null }).raw).toBeNull();
    });
  });

  describe('không giải nén thân và tầng 10 MB chỉ cho JWT hợp lệ (W1)', () => {
    const postAnon = (path: string, body: Buffer | string, headers: Record<string, string> = {}) =>
      fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });

    it.each(['gzip', 'deflate', 'br'])('thân %s → 415 tiếng Việt ở tầng app (mặc định và lớn), kể cả khi có JWT; /api/events cũng vậy', async (enc) => {
      for (const path of ['/api/cart/coupon', '/api/admin/x', '/api/events']) {
        for (const auth of [{}, { authorization: `Bearer ${validJwt()}` }] as Array<Record<string, string>>) {
          const res = await postAnon(path, gzipSync('{"a":1}'), { 'content-encoding': enc, ...auth });
          expect(res.status).toBe(415);
          expect(await bodyOf(res)).toMatchObject({ statusCode: 415, message: ENCODING_UNSUPPORTED_MESSAGE });
        }
      }
    });

    it('webhook đối tác (64 KB và Pancake 10 MB) vẫn nhận thân gzip: trần áp sau giải nén', async () => {
      for (const path of ['/api/webhooks/gomdon', '/api/webhooks/pancake']) {
        const res = await postAnon(path, gzipSync('{"a":1}'), { 'content-encoding': 'gzip' });
        expect(res.status).toBe(200);
        expect(await bodyOf(res)).toMatchObject({ keys: 1 });
      }
      const bomb = await postAnon('/api/webhooks/gomdon', gzipSync(JSON.stringify({ blob: 'x'.repeat(2 * 1024 * 1024) })), { 'content-encoding': 'gzip' });
      expect(bomb.status).toBe(413);
    });

    it('gzip gửi tới /api/admin không token → 415 và không JSON.parse, không scanRawJson', async () => {
      const parse = jest.spyOn(JSON, 'parse');
      try {
        const res = await postAnon('/api/admin/x', gzipSync(`{${Array.from({ length: 50_000 }, (_, i) => `"k${i}":1`).join(',')}}`), { 'content-encoding': 'gzip' });
        expect(res.status).toBe(415);
        expect(parse.mock.calls.filter(([t]) => typeof t === 'string' && t.includes('"k49999"'))).toHaveLength(0);
      } finally {
        parse.mockRestore();
      }
    });

    const oneMb = JSON.stringify({ blob: 'x'.repeat(1024 * 1024) });
    it('thân identity 1 MB không token → 413 ở route tầng lớn', async () => {
      for (const path of ['/api/admin/x', '/api/feed/posts', '/api/storefront/me']) {
        expect((await postAnon(path, oneMb)).status).toBe(413);
      }
    });
    it('Bearer sai chữ ký hoặc không phải JWT → vẫn 413', async () => {
      const wrong = new JwtService().sign({ sub: 'u1' }, { secret: 'secret-khac-hoan-toan-0123456789', expiresIn: '5m' });
      for (const token of [wrong, 'rac']) {
        expect((await postAnon('/api/admin/x', oneMb, { authorization: `Bearer ${token}` })).status).toBe(413);
      }
    });
    it('cùng thân 1 MB kèm JWT hợp lệ → qua tầng body', async () => {
      const res = await postAnon('/api/admin/x', oneMb, { authorization: `Bearer ${validJwt()}` });
      expect(res.status).toBe(200);
    });
    describe('Bearer hết hạn gần đây vẫn vào tầng lớn để guard trả 401 và client refresh', () => {
      const sixHundredKb = JSON.stringify({ blob: 'x'.repeat(600 * 1024) });
      const signAt = (secret: string, ageSeconds: number) => {
        const now = Math.floor(Date.now() / 1000);
        return new JwtService().sign({ sub: 'u1', iat: now - ageSeconds - 900, exp: now - ageSeconds }, { secret });
      };
      it('hết hạn 60 giây, 600 KB → qua tầng body (tới guard), không 413', async () => {
        const res = await postAnon('/api/admin/x', sixHundredKb, { authorization: `Bearer ${signAt(ACCESS_SECRET, 60)}` });
        expect(res.status).toBe(200);
      });
      it('hết hạn quá JWT_REFRESH_TTL_DAYS → 413', async () => {
        const res = await postAnon('/api/admin/x', sixHundredKb, { authorization: `Bearer ${signAt(ACCESS_SECRET, (REFRESH_TTL_DAYS + 1) * 86_400)}` });
        expect(res.status).toBe(413);
      });
      it('sai chữ ký dù còn hạn → 413', async () => {
        const res = await postAnon('/api/admin/x', sixHundredKb, { authorization: `Bearer ${signAt('secret-khac-hoan-toan-0123456789', -300)}` });
        expect(res.status).toBe(413);
      });
      it('"bearer" chữ thường được nhận như passport', async () => {
        const res = await postAnon('/api/admin/x', sixHundredKb, { authorization: `bearer ${validJwt()}` });
        expect(res.status).toBe(200);
      });
      it('kết quả xác minh JWT tính một lần mỗi request (không nhân đôi cho json và urlencoded)', async () => {
        const verify = jest.spyOn(JwtService.prototype, 'verify');
        try {
          await postAnon('/api/admin/x', '{"a":1}', { authorization: `Bearer ${validJwt()}` });
          expect(verify).toHaveBeenCalledTimes(1);
        } finally {
          verify.mockRestore();
        }
      });
    });
    it('route không thuộc tầng lớn vẫn 256 KB dù có JWT', async () => {
      expect((await postAnon('/api/cart/coupon', oneMb, { authorization: `Bearer ${validJwt()}` })).status).toBe(413);
    });
  });

  it('Content-Encoding lạ → 415 JSON, không chuyển lỗi cho Nest', async () => {
    const res = await post('/api/cart/coupon', { a: 1 }, { 'content-encoding': 'br2' });
    expect(res.status).toBe(415);
    expect(await bodyOf(res)).toMatchObject({ statusCode: 415, message: ENCODING_UNSUPPORTED_MESSAGE });
  });

  describe('ký tự NUL', () => {
    it.each(['/api/products/%00', '/api/products?q=a%00', '/api/products?category=%00', '/api/products/a%00b/reviews'])('GET %s → 400', async (path) => {
      const res = await fetch(base + path);
      expect(res.status).toBe(400);
      expect((await bodyOf(res)).message).toBe(NUL_CHAR_MESSAGE);
    });
    it('\\u0000 trong chuỗi body và trong tên khoá → 400', async () => {
      expect((await post('/api/cart/coupon', { code: 'AB\u0000C' })).status).toBe(400);
      expect((await post('/api/me', { ['a\u0000b']: 1 })).status).toBe(400);
      expect((await post('/api/me', { nested: [{ fullName: '\u0000' }] })).status).toBe(400);
    });
    it('chữ có dấu và %20 không bị chặn nhầm', async () => {
      expect((await fetch(base + '/api/products?q=n%C6%B0%E1%BB%9Bc%20ch%E9n')).status).toBe(200);
      expect((await post('/api/cart/coupon', { code: 'Ưu đãi 😀' })).status).toBe(200);
    });
  });

  describe('Cache-Control cho request có xác thực', () => {
    it('có Authorization → private, no-store', async () => {
      const res = await fetch(base + '/api/me', { headers: { authorization: 'Bearer x' } });
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    });
    it('route công khai tự khai báo cache thì giữ nguyên dù có token', async () => {
      const res = await fetch(base + '/api/public-cached', { headers: { authorization: 'Bearer x' } });
      expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    });
    it('không có Authorization thì không thêm header', async () => {
      const res = await fetch(base + '/api/me');
      expect(res.headers.get('cache-control')).toBeNull();
    });
  });
});

describe('inspectBody', () => {
  it('thân rỗng/nguyên thuỷ → null', () => {
    expect(inspectBody(undefined, MAX_BODY_NODES)).toBeNull();
    expect(inspectBody('x', MAX_BODY_NODES)).toBeNull();
    expect(inspectBody({}, MAX_BODY_NODES)).toBeNull();
  });
  it('trần khoá mỗi object, độ sâu', () => {
    expect(inspectBody(Object.fromEntries(Array.from({ length: MAX_KEYS_PER_OBJECT }, (_, i) => [i, 1])), MAX_BODY_NODES)).toBeNull();
    expect(inspectBody(Object.fromEntries(Array.from({ length: MAX_KEYS_PER_OBJECT + 1 }, (_, i) => [i, 1])), MAX_BODY_NODES)).toBe('complex');
    let deep: unknown = 1;
    for (let i = 0; i < MAX_BODY_DEPTH; i++) deep = { a: deep };
    expect(inspectBody(deep, MAX_BODY_NODES)).toBeNull();
    expect(inspectBody({ a: deep }, MAX_BODY_NODES)).toBe('complex');
  });
  it('thân lồng 100 000 tầng không tràn stack', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 100_000; i++) deep = [deep];
    expect(inspectBody(deep, MAX_BODY_NODES)).toBe('complex');
  });
});
