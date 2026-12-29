import { createServer } from 'node:http';

/** Nhánh nháp chụp ảnh: đủ cho phần máy chủ của Next dựng Trang chủ (Playwright chờ "/" trả 200) và đọc cờ khách vãng lai. */
const BODY = {
  health: { status: 'ok' },
  'config/public': { webGuestCartEnabled: true, webGuestCheckoutEnabled: true, freeshipThreshold: 199000 },
  products: { data: [], meta: { page: 1, limit: 24, total: 0 } },
  categories: [],
};
createServer((req, res) => {
  const body = BODY[new URL(req.url, 'http://x').pathname.replace(/^\/api\//, '')];
  if (!body) return req.socket.destroy();
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}).listen(3141);
