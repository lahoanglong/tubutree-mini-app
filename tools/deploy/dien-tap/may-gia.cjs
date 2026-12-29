// Máy chủ giả thay cho API và web trong diễn tập đổi bản: mở cổng chậm như bản thật, tắt êm khi nhận SIGTERM, trả về số bản và header nhận được.
const http = require('node:http');
const ban = process.env.BAN_GIA || 'khong-ro';
const server = http.createServer((req, res) => {
  const tre = Number(new URL(req.url, 'http://x').searchParams.get('tre') || 0);
  let n = 0;
  req.on('data', (c) => (n += c.length));
  req.on('end', () =>
    setTimeout(() => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ status: 'ok', ban, url: req.url, method: req.method, than: n, headers: req.headers }));
    }, tre),
  );
});
server.keepAliveTimeout = Number(process.env.GIU_KET_NOI_MS || 55_000);
setTimeout(() => server.listen(Number(process.env.PORT), '0.0.0.0'), Number(process.env.MO_CONG_SAU_MS || 4000));
process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  setInterval(() => server.closeIdleConnections(), 100);
});
