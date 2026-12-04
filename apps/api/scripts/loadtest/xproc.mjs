import { readFileSync } from 'node:fs';
const fx = JSON.parse(readFileSync(process.env.LT_OUT ?? '/tmp/w212-fixture.json'));
const B = ['http://localhost:3911', 'http://localhost:3912'].map((b) => `${b}/api`);
const T = process.env.THROTTLE_BYPASS_TOKEN;
const H = (u, e = {}) => ({
  'content-type': 'application/json',
  'x-throttle-bypass': T,
  authorization: `Bearer ${u.token}`,
  ...e,
});
const post = (b, u, p, body, e) =>
  fetch(`${b}${p}`, { method: 'POST', headers: H(u, e), body: JSON.stringify(body) }).then(
    async (r) => ({ s: r.status, t: await r.text() }),
  );
const tally = (rs) => rs.reduce((a, r) => ((a[r.s] = (a[r.s] ?? 0) + 1), a), {});
// 1) Idempotency-Key trùng, 30 lượt song song chia đều 2 tiến trình, cùng 1 khách.
{
  const u = fx.users[0];
  await post(B[0], u, '/cart/items', { variationId: fx.variationIds[100], quantity: 1 });
  const rs = await Promise.all(
    Array.from({ length: 30 }, (_, i) =>
      post(
        B[i % 2],
        u,
        '/checkout/place-order',
        { addressId: u.addressId, paymentMethod: 'COD' },
        { 'idempotency-key': 'xproc-same-key' },
      ),
    ),
  );
  console.log(
    'idempotency',
    JSON.stringify(tally(rs)),
    'ids',
    new Set(
      rs
        .filter((r) => r.s < 300)
        .map((r) => JSON.parse(r.t).id ?? JSON.parse(r.t).orders?.[0]?.id ?? r.t.slice(0, 40)),
    ).size,
  );
}
// 2) Mã usageLimit=1: 40 khách khác nhau, mỗi người áp LT1USE rồi đặt, xen 2 tiến trình.
{
  const us = fx.users.slice(1, 41);
  for (const [i, u] of us.entries()) {
    await post(B[i % 2], u, '/cart/items', { variationId: fx.variationIds[200 + i], quantity: 1 });
    await post(B[i % 2], u, '/cart/coupon', { code: 'LT1USE' });
  }
  const rs = await Promise.all(
    us.map((u, i) =>
      post(
        B[i % 2],
        u,
        '/checkout/place-order',
        { addressId: u.addressId, paymentMethod: 'COD' },
        { 'idempotency-key': `xproc-cpn-${i}` },
      ),
    ),
  );
  console.log('coupon-usageLimit1 place-order', JSON.stringify(tally(rs)));
}
// 3) Suất Giờ vàng quota=40: 120 khách (mỗi người 1 cái), xen 2 tiến trình.
{
  const us = fx.users.slice(50, 170);
  const v = fx.flashVariationIds[1];
  for (const [i, u] of us.entries())
    await post(B[i % 2], u, '/cart/items', { variationId: v, quantity: 1 });
  const rs = await Promise.all(
    us.map((u, i) =>
      post(
        B[i % 2],
        u,
        '/checkout/place-order',
        { addressId: u.addressId, paymentMethod: 'COD' },
        { 'idempotency-key': `xproc-flash-${i}` },
      ),
    ),
  );
  console.log('flash quota=40 place-order', JSON.stringify(tally(rs)));
}
