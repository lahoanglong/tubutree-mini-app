import { createServer } from 'node:http';

/** Nhánh nháp chụp ảnh: chỉ trả sức khoẻ và cấu hình công khai cho phần máy chủ của Next; mọi lời gọi khác lỗi như khi API nghỉ. */
createServer((req, res) => {
  const config = req.url.includes('config/public');
  res.writeHead(config || req.url.includes('health') ? 200 : 503, { 'content-type': 'application/json' });
  res.end(config ? JSON.stringify({ webGuestCartEnabled: true, webGuestCheckoutEnabled: true, freeshipThreshold: 199000 }) : '{}');
}).listen(3141);
