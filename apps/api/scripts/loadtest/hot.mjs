// W212: 300 khách cùng đặt MỘT món Giờ vàng (tranh khoá dòng kho). Mỗi khách 1 đơn, 20 luồng song song.
import { readFileSync } from 'node:fs';
const fx = JSON.parse(readFileSync(process.env.LT_OUT ?? '/tmp/w212-fixture.json'));
const BASES = (process.env.BASES ?? 'http://localhost:3901').split(',').map((b) => `${b}/api`);
let rr = 0;
const nextBase = () => BASES[rr++ % BASES.length];
const BASE = BASES[0],
  B = process.env.THROTTLE_BYPASS_TOKEN;
const H = (u, e = {}) => ({
  'content-type': 'application/json',
  'x-throttle-bypass': B,
  authorization: `Bearer ${u.token}`,
  ...e,
});
const vid = fx.flashVariationIds[0];
for (const u of fx.users)
  await fetch(`${BASE}/cart/items`, {
    method: 'POST',
    headers: H(u),
    body: JSON.stringify({ variationId: vid, quantity: 1 }),
  });
const lat = [];
const codes = {};
let i = 0;
const t0 = Date.now();
await Promise.all(
  Array.from({ length: 20 }, async () => {
    while (i < fx.users.length) {
      const u = fx.users[i++];
      const s = Date.now();
      const r = await fetch(`${nextBase()}/checkout/place-order`, {
        method: 'POST',
        headers: H(u, { 'idempotency-key': `hot-${u.userId}-${s}` }),
        body: JSON.stringify({ addressId: u.addressId, paymentMethod: 'COD' }),
      });
      lat.push(Date.now() - s);
      codes[r.status] = (codes[r.status] ?? 0) + 1;
      if (r.status >= 400 && !codes.sample) codes.sample = (await r.text()).slice(0, 200);
    }
  }),
);
lat.sort((a, b) => a - b);
const q = (p) => lat[Math.min(lat.length - 1, Math.floor(lat.length * p))];
console.log(
  JSON.stringify({
    n: lat.length,
    wallMs: Date.now() - t0,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    max: lat.at(-1),
    codes,
  }),
);
