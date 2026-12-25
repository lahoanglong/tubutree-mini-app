#!/usr/bin/env node
// API giả cho phần dựng phía máy chủ của tests/cart-share.web.spec.ts (trang nhận giỏ /gio/<mã>). Dữ liệu ở tests/support/cart-share-fixture.json.
//
//   PORT=3311 node apps/e2e/scripts/cart-share-fixture-api.mjs &
//   cd apps/e2e && E2E_SCOPE=web E2E_API_PORT=3311 E2E_WEB_PORT=3312 npx playwright test tests/cart-share.web.spec.ts --project="Web Customer Mobile"
// Đường không khai bị cắt kết nối, y như API chưa lên.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const fx = JSON.parse(readFileSync(new URL('../tests/support/cart-share-fixture.json', import.meta.url), 'utf8'));
const port = Number(process.env.PORT ?? 3311);

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://fixture.local').pathname.replace(/^\/api(?=\/)/, '');
  if (req.method !== 'GET') return req.socket.destroy();
  if (path === '/health') return send(res, 200, { status: 'ok' });
  if (path === '/config/public') return send(res, 200, fx.config);
  // Playwright chờ Trang chủ trả 200 mới bắt đầu, mà Trang chủ cần hai danh sách này.
  if (path === '/categories') return send(res, 200, []);
  if (path === '/products') return send(res, 200, { data: [], meta: { page: 1, limit: 24, total: 0 } });
  if (path === `/cart-shares/${fx.code}`) return send(res, 200, { code: fx.code, expiresAt: new Date(Date.now() + 14 * 86_400_000).toISOString(), items: fx.items });
  if (path.startsWith('/cart-shares/')) return send(res, 404, { statusCode: 404, message: 'Link giỏ hàng này đã hết hạn hoặc không đúng.' });
  return req.socket.destroy();
}).listen(port, () => {
  console.log(`cart-share-fixture-api: http://localhost:${port}/api`);
});
