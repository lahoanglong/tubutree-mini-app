// Cổng HTTP/2 trước `next start` để lượt đo ghép kênh như trang thật.
const fs = require('node:fs');
const http = require('node:http');
const http2 = require('node:http2');

const HOP = ['connection', 'keep-alive', 'transfer-encoding', 'upgrade'];
http2
  .createSecureServer({ key: fs.readFileSync('/tmp/k.pem'), cert: fs.readFileSync('/tmp/c.pem'), allowHTTP1: true }, (req, res) => {
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith(':') && !HOP.includes(k)));
    headers.host = req.headers[':authority'] ?? req.headers.host;
    const up = http.request({ host: '127.0.0.1', port: req.url.startsWith('/api/') ? 3111 : 3112, method: req.method, path: req.url, headers }, (r) => {
      res.writeHead(r.statusCode, Object.fromEntries(Object.entries(r.headers).filter(([k]) => !HOP.includes(k))));
      r.pipe(res);
    });
    up.on('error', () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(up);
  })
  .listen(3443);
