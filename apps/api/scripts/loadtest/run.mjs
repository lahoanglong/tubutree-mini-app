// W212: kịch bản tải autocannon. Dùng: node run.mjs <tênKịchBản> [kết nối=20] [giây=15]
import autocannon from 'autocannon';
import { readFileSync } from 'node:fs';
const fx = JSON.parse(readFileSync(process.env.LT_OUT ?? '/tmp/w212-fixture.json'));
const BASE = process.env.BASE ?? 'http://localhost:3901';
const BYPASS = process.env.THROTTLE_BYPASS_TOKEN;
const [name, c = '20', d = '15'] = process.argv.slice(2);
const U = fx.users;
let i = 0;
const next = () => U[i++ % U.length];
const H = (u, extra = {}) => ({
  'content-type': 'application/json',
  'x-throttle-bypass': BYPASS,
  ...(u ? { authorization: `Bearer ${u.token}` } : {}),
  ...extra,
});
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const flashOne = () => fx.flashVariationIds[0];
const refill = async (vid) => {
  for (const u of U)
    await fetch(`${BASE}/api/cart/items`, {
      method: 'POST',
      headers: H(u),
      body: JSON.stringify({ variationId: vid, quantity: 1 }),
    });
};
const S = {
  pdp: () => ({ method: 'GET', path: `/api/products/${pick(fx.slugs)}`, headers: H() }),
  related: () => ({ method: 'GET', path: `/api/products/${pick(fx.slugs)}/related`, headers: H() }),
  flash: () => ({ method: 'GET', path: '/api/flash-sales/active', headers: H() }),
  list: () => ({ method: 'GET', path: '/api/products?limit=20', headers: H() }),
  cartAdd: () => {
    const u = next();
    return {
      method: 'POST',
      path: '/api/cart/items',
      headers: H(u),
      body: JSON.stringify({ variationId: pick(fx.variationIds), quantity: 1 }),
    };
  },
  cartGet: () => {
    const u = next();
    return { method: 'GET', path: '/api/cart', headers: H(u) };
  },
  coupon: () => {
    const u = next();
    return {
      method: 'POST',
      path: '/api/cart/coupon',
      headers: H(u),
      body: JSON.stringify({ code: pick(['LT10', 'LT30K', 'LTSHIP']) }),
    };
  },
  quote: () => {
    const u = next();
    return {
      method: 'POST',
      path: '/api/checkout/quote',
      headers: H(u),
      body: JSON.stringify({ addressId: u.addressId }),
    };
  },
  previews: () => {
    const u = next();
    return {
      method: 'POST',
      path: '/api/checkout/coupon-previews',
      headers: H(u),
      body: JSON.stringify({ addressId: u.addressId }),
    };
  },
  placeHot: () => S.place(),
  place: () => {
    const u = next();
    return {
      method: 'POST',
      path: '/api/checkout/place-order',
      headers: H(u, { 'idempotency-key': `lt-${Date.now()}-${Math.random()}` }),
      body: JSON.stringify({ addressId: u.addressId, paymentMethod: 'COD' }),
    };
  },
};
if (!S[name]) throw new Error(`kịch bản: ${Object.keys(S).join(', ')}`);
if (name === 'placeHot' || name === 'placeFresh') {
  /* giỏ nạp theo vòng ở dưới */
}
if (['quote', 'previews', 'place', 'coupon'].includes(name)) {
  for (const u of U)
    for (let k = 0; k < 3; k++)
      await fetch(`${BASE}/api/cart/items`, {
        method: 'POST',
        headers: H(u),
        body: JSON.stringify({
          variationId: fx.variationIds[(k * 7 + U.indexOf(u)) % fx.variationIds.length],
          quantity: 1,
        }),
      });
}
const r = await autocannon({
  url: BASE,
  connections: +c,
  duration: +d,
  requests: [{ setupRequest: (req) => ({ ...req, ...S[name]() }) }],
});
const codes = { '2xx': r['2xx'], '4xx': r['4xx'], '5xx': r['5xx'], non2xx: r.non2xx };
console.log(
  JSON.stringify({
    name,
    c: +c,
    rps: r.requests.average,
    p50: r.latency.p50,
    p97_5: r.latency.p97_5,
    p99: r.latency.p99,
    max: r.latency.max,
    ...codes,
    errors: r.errors,
  }),
);
