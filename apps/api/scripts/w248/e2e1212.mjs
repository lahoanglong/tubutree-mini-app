// W248: E2E giả đồng hồ ngày 12.12 (API cục bộ chạy với faketime.cjs). Chỉ localhost.
import { readFileSync, writeFileSync } from 'node:fs';
const fx = JSON.parse(readFileSync('/tmp/w248-fixture.json'));
const B = process.env.BASE ?? 'http://localhost:3948/api';
const CLOCK = process.env.FAKE_CLOCK_FILE ?? '/tmp/w248-clock.txt';
const H = (u, x = {}) => ({ 'content-type': 'application/json', ...(u ? { authorization: `Bearer ${u.token}` } : {}), ...x });
const call = async (m, p, u, body, x) => {
  const r = await fetch(B + p, { method: m, headers: H(u, x), body: body ? JSON.stringify(body) : undefined });
  let j; try { j = await r.json(); } catch { j = null; }
  return { s: r.status, j };
};
const setClock = async (iso) => { writeFileSync(CLOCK, iso); await new Promise((r) => setTimeout(r, 250)); };
const vn = (iso) => new Date(Date.parse(iso) + 7 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
const res = []; let bad = 0;
const ck = (name, ok, info = '') => { res.push({ name, ok, info }); if (!ok) bad++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} ${info}`); };
const U = fx.users; const [FA, FB, FC] = fx.flashVariationIds; const retail = {};
const clear = async (u) => { const g = await call('GET', '/cart', u); for (const it of g.j?.items ?? []) await call('DELETE', `/cart/items/${it.id}`, u); await call('DELETE', '/cart/coupon', u); };
const slotsAt = async (iso) => { await setClock(iso); const r = await call('GET', '/flash-sales/slots'); return r.j; };

// Giá nền = unitPrice trước khi có khung Giờ vàng nào chạy
await setClock('2026-12-11T16:59:00Z');
for (const v of [FA, FB, FC]) await call('POST', '/cart/items', U[19], { variationId: v, quantity: 1 });
const base = await call('GET', '/cart', U[19]); for (const it of base.j.items) retail[it.variationId] = it.unitPrice;
await clear(U[19]);
console.log('giá nền', retail);
const priceOf = async (u, v) => (await call('GET', '/cart', u)).j.items.find((i) => i.variationId === v)?.unitPrice;
const fakeNow = async () => Date.parse((await call('GET', '/flash-sales/slots')).j.serverNow);
// Đo độ trễ biên: đặt đồng hồ trước biên 3 giây, hỏi mỗi 100 ms đến khi kết quả đổi; trả về giây trễ so với biên (âm = đổi sớm).
async function lagAt(boundIso, probe, wantChanged, userForCart) {
  await setClock(new Date(Date.parse(boundIso) - 3000).toISOString());
  const t0 = Date.now(); let seenBefore = false, firstChange = null;
  while (Date.now() - t0 < 12000) {
    const v = await probe();
    const now = await fakeNow();
    if (now < Date.parse(boundIso) && wantChanged(v)) seenBefore = true;
    if (now >= Date.parse(boundIso) && wantChanged(v)) { firstChange = (now - Date.parse(boundIso)) / 1000; break; }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { seenBefore, lag: firstChange };
}
const isFlash = (p, v, pct) => p === Math.round(retailList[v] * pct);
const retailList = {}; { const r = await call('GET', '/cart', U[19]); }
// giá list lấy từ cấu hình seed: FA 50000 → 0.6, FB 55000 → 0.7, FC 60000 → 0.5
retailList[FA] = 50000; retailList[FB] = 55000; retailList[FC] = 60000;

// 1) trước 12/12
let s = await slotsAt('2026-12-11T16:59:30Z');
ck('11/12 23:59:30 hai khung UPCOMING', s.slots.length === 2 && s.slots.every((x) => x.status === 'UPCOMING'), JSON.stringify(s.slots.map((x) => x.status)));
let c = await call('POST', '/cart/coupon', U[0], { code: 'TUBU1212' }); ck('11/12 23:59:30 mã bị từ chối', c.s === 400, c.j?.message);
// 2) mã: biên 00:00 12/12
await call('POST', '/cart/items', U[0], { variationId: fx.variationIds[50], quantity: 2 });
let r = await lagAt('2026-12-11T17:00:00Z', async () => (await call('POST', '/cart/coupon', U[0], { code: 'TUBU1212' })).s, (v) => v < 300);
ck('mã mở đúng 00:00:00 12/12', !r.seenBefore && r.lag !== null && r.lag <= 1, JSON.stringify(r));
// 3) Giờ vàng mở bán 12:00
await clear(U[1]); await call('POST', '/cart/items', U[1], { variationId: FA, quantity: 1 });
r = await lagAt('2026-12-12T05:00:00Z', () => priceOf(U[1], FA), (v) => isFlash(v, FA, 0.6));
ck('giá Giờ vàng trong giỏ áp đúng 12:00:00 (trễ ≤ 1 s, không sớm)', !r.seenBefore && r.lag !== null && r.lag <= 1, JSON.stringify(r));
// 4) quota 3, perUser 1: 5 khách đặt món FA
await setClock('2026-12-12T05:01:00Z');
const out = [];
for (let i = 1; i <= 5; i++) {
  await clear(U[i]); await call('POST', '/cart/items', U[i], { variationId: FA, quantity: 1 });
  const price = await priceOf(U[i], FA);
  const p = await call('POST', '/checkout/place-order', U[i], { addressId: U[i].addressId, paymentMethod: 'COD' }, { 'idempotency-key': `w248-${i}-${Math.random()}` });
  out.push({ i, price, s: p.s, msg: p.j?.message?.toString().slice(0, 100) });
}
console.log(out);
ck('quota 3: đúng 3 người mua giá Giờ vàng', out.filter((o) => o.price === 30000).length === 3, JSON.stringify(out.map((o) => `${o.price}/${o.s}`)));
ck('người thứ 4–5: mua giá thường hoặc báo hết, không 5xx', out.slice(3).every((o) => o.s < 500), JSON.stringify(out.slice(3)));
const sl = await call('GET', '/flash-sales/slots/' + (await call('GET', '/flash-sales/slots')).j.slots[0].id + '/items'); console.log('items slot A', JSON.stringify(sl.j).slice(0, 400));
// 5) hết khung 14:00
await clear(U[6]); await setClock('2026-12-12T06:59:00Z'); await call('POST', '/cart/items', U[6], { variationId: FB, quantity: 1 });
r = await lagAt('2026-12-12T07:00:00Z', () => priceOf(U[6], FB), (v) => v === retail[FB]);
ck('hết Giờ vàng 14:00:00: giỏ về giá thường (trễ ≤ 1 s, không sớm)', !r.seenBefore && r.lag !== null && r.lag <= 1, JSON.stringify(r) + ` giá nền ${retail[FB]}`);
s = await slotsAt('2026-12-12T07:00:30Z'); ck('14:00:30 danh sách khung không còn khung 12:00 (hoặc ENDED)', !s.slots.some((x) => x.title === 'W248 12:00' && x.status !== 'ENDED'), JSON.stringify(s.slots.map((x) => x.title + ':' + x.status)));
// 6) khung 20:00
await clear(U[7]); await setClock('2026-12-12T12:58:00Z'); await call('POST', '/cart/items', U[7], { variationId: FC, quantity: 1 });
r = await lagAt('2026-12-12T13:00:00Z', () => priceOf(U[7], FC), (v) => isFlash(v, FC, 0.5));
ck('khung 20:00 mở đúng 20:00:00', !r.seenBefore && r.lag !== null && r.lag <= 1, JSON.stringify(r));
// 7) cuối ngày: mã còn tới 23:59:58, hết 00:00 13/12
await setClock('2026-12-12T16:59:50Z'); await clear(U[8]); await call('POST', '/cart/items', U[8], { variationId: fx.variationIds[60], quantity: 2 }); const noCp = await call('POST', '/checkout/quote', U[8], { addressId: U[8].addressId });
c = await call('POST', '/cart/coupon', U[8], { code: 'TUBU1212' }); ck('12/12 23:59:50 mã còn dùng', c.s < 300, `${c.s} ${c.j?.message ?? ''}`);
const po = await call('POST', '/checkout/place-order', U[8], { addressId: U[8].addressId, paymentMethod: 'COD' }, { 'idempotency-key': `w248-c-${Math.random()}` });
ck('12/12 23:59:50 đặt đơn có mã', po.s < 300 && JSON.stringify(po.j).includes('TUBU1212'), `${po.s} ${po.j?.message ?? ''} ${JSON.stringify(po.j).slice(0, 200)}`);
await clear(U[9]); await call('POST', '/cart/items', U[9], { variationId: fx.variationIds[61], quantity: 2 });
r = await lagAt('2026-12-12T16:59:59Z', async () => (await call('POST', '/cart/coupon', U[9], { code: 'TUBU1212' })).s, (v) => v === 400);
ck('mã hết hạn đúng 23:59:59 12/12 (endAt = 23:59:59)', !r.seenBefore && r.lag !== null && r.lag <= 1, JSON.stringify(r));
console.log(JSON.stringify({ bad, total: res.length }));
writeFileSync('/tmp/w248-result.json', JSON.stringify({ res, bad }));
