// Đo tải vòng quay: node wheel.mjs <activeGuest|viewGuest|viewUser|enter|spin> [kết nối=20] [giây=15]
// Cần seed.ts rồi seed-wheel.ts trên cùng DB tạm.
import autocannon from 'autocannon';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const fx = JSON.parse(readFileSync(process.env.LT_OUT ?? '/tmp/w212-fixture.json'));
const BASE = process.env.BASE ?? 'http://localhost:3901';
const BYPASS = process.env.THROTTLE_BYPASS_TOKEN;
const SLUG = process.env.WHEEL_SLUG ?? 'lt-wheel';
const [name, c = '20', d = '15'] = process.argv.slice(2);
const U = fx.users;
let i = 0;
const next = () => U[i++ % U.length];
const H = (u) => ({
  'content-type': 'application/json',
  'x-throttle-bypass': BYPASS,
  ...(u ? { authorization: `Bearer ${u.token}` } : {}),
});
const at = `/api/event-wheel/events/${SLUG}`;
const S = {
  activeGuest: () => ({ method: 'GET', path: '/api/event-wheel/active', headers: H() }),
  viewGuest: () => ({ method: 'GET', path: at, headers: H() }),
  viewUser: () => ({ method: 'GET', path: at, headers: H(next()) }),
  enter: () => ({ method: 'POST', path: `${at}/enter`, headers: H(next()) }),
  spin: () => ({
    method: 'POST',
    path: `${at}/spin`,
    headers: H(next()),
    body: JSON.stringify({ key: randomUUID(), source: 'zalo', medium: 'oa', campaign: 'xmas-wheel-2026', platform: 'web' }),
  }),
};
if (!S[name]) throw new Error(`kịch bản: ${Object.keys(S).join(', ')}`);
// autocannon không in p95: tự gom độ trễ từng phản hồi.
const lat = [];
const r = await new Promise((resolve, reject) => {
  const inst = autocannon(
    { url: BASE, connections: +c, duration: +d, requests: [{ setupRequest: (req) => ({ ...req, ...S[name]() }) }] },
    (err, res) => (err ? reject(err) : resolve(res)),
  );
  inst.on('response', (_client, _status, _bytes, ms) => lat.push(ms));
});
lat.sort((a, b) => a - b);
const pct = (p) => (lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * p))] * 10) / 10 : null);
console.log(
  JSON.stringify({
    name,
    c: +c,
    rps: r.requests.average,
    p50: r.latency.p50,
    p90: r.latency.p90,
    p95: pct(0.95),
    p97_5: r.latency.p97_5,
    p99: r.latency.p99,
    max: r.latency.max,
    '2xx': r['2xx'],
    non2xx: r.non2xx,
    errors: r.errors,
  }),
);
