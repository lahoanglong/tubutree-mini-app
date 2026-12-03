// Đặt đơn đồng loạt trên MỘT biến thể bán chạy (12.12: cả nghìn khách chen một món). Chỉ nhắm API 3301 + DB tubutree_perf.
// Chạy: PERF_HOT_USERS=150 PERF_HOT_ROUNDS=3 node hot-sku.cjs
// Mỗi vòng: N user cùng thêm đúng 1 biến thể vào giỏ rồi cùng bấm đặt hàng (COD, 1 món) cùng lúc; đo p50/p95 từng bước và đơn/giây.
const crypto = require('crypto');
const { Client } = require('pg');
const { tokenFor, pgConf } = require('./lib.cjs');
const { BASE, pct } = require('./loadlib.cjs');

const N = Number(process.env.PERF_HOT_USERS || 150);
const ROUNDS = Number(process.env.PERF_HOT_ROUNDS || 3);
const FIRST_USER = Number(process.env.PERF_HOT_FIRST || 30001);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(uid, method, path, body, key) {
  const t0 = performance.now();
  const r = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + tokenFor('perf_u_' + uid),
      'X-Forwarded-For': `10.${(uid >> 8) & 255}.${uid & 255}.7`,
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  return { status: r.status, ms: performance.now() - t0, text };
}

(async () => {
  const c = new Client(pgConf());
  await c.connect();
  const pickHot = (minStock) =>
    c.query(
      `SELECT v.id, v.stock FROM variations v JOIN products p ON p.id=v."productId" WHERE v.stock>=$1 AND v."isActive" AND p."isActive" AND p."approvalStatus"='APPROVED' AND p.id LIKE 'perf_p_%' ORDER BY v.id LIMIT 1`,
      [minStock],
    );
  const hot = (await pickHot(100000)).rows[0] ?? (await pickHot(1000)).rows[0];
  console.log(`biến thể nóng ${hot.id} (tồn ${hot.stock}), ${N} khách x ${ROUNDS} vòng`);
  for (let round = 0; round < ROUNDS; round++) {
    const users = Array.from({ length: N }, (_, i) => FIRST_USER + ((round * N + i) % 500));
    await c.query(`DELETE FROM cart_items WHERE "cartId" IN (SELECT id FROM carts WHERE "userId" = ANY($1))`, [users.map((u) => 'perf_u_' + u)]);
    const adds = await Promise.all(users.map((u) => call(u, 'POST', '/cart/items', { variationId: hot.id, quantity: 1 })));
    const t0 = performance.now();
    const places = await Promise.all(users.map((u) => call(u, 'POST', '/checkout/place-order', { addressId: 'perf_a_' + u, paymentMethod: 'COD' }, crypto.randomUUID())));
    const wall = (performance.now() - t0) / 1000;
    const ok = places.filter((p) => p.status === 201);
    const bad = places.filter((p) => p.status >= 300);
    console.log(
      JSON.stringify({
        round: round + 1,
        wallSec: +wall.toFixed(2),
        ordersPerSec: +(ok.length / wall).toFixed(1),
        addP50: +pct(adds.map((a) => a.ms), 50).toFixed(0),
        addP95: +pct(adds.map((a) => a.ms), 95).toFixed(0),
        placeP50: +pct(places.map((p) => p.ms), 50).toFixed(0),
        placeP95: +pct(places.map((p) => p.ms), 95).toFixed(0),
        placeMax: +Math.max(...places.map((p) => p.ms)).toFixed(0),
        ok: ok.length,
        rejected: bad.length,
        statuses: places.reduce((m, p) => ((m[p.status] = (m[p.status] || 0) + 1), m), {}),
        sample: bad[0] ? bad[0].text.slice(0, 160) : null,
      }),
    );
    await sleep(2000);
  }
  await c.end();
})();
