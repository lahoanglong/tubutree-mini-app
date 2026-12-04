// Quét hàm thuần giờ VN qua cả ngày 12/12/2026 theo từng phút, kiểm ranh giới ngày/khung. Chạy với nhiều TZ host.
import { slotStartsFor, vnClock, vnDayStart, vnHorizonEnd, slotStatus, FLASH_SLOT_MINUTES } from '../../src/modules/flash-sale/flash-slots';

const clocks = ['12:00', '20:00'];
const day0 = Date.parse('2026-12-11T17:00:00Z'); // 00:00 12/12 giờ VN
let bad = 0;
const fail = (m: string) => { bad++; if (bad < 20) console.log('FAIL', m); };
for (let m = -60; m < 24 * 60 + 60; m++) {
  const now = new Date(day0 + m * 60e3);
  const inDay = m >= 0 && m < 1440;
  const ds = vnDayStart(now).getTime();
  const expectDs = inDay ? day0 : m < 0 ? day0 - 86400e3 : day0 + 86400e3;
  if (ds !== expectDs) fail(`vnDayStart m=${m} got ${new Date(ds).toISOString()}`);
  if (vnHorizonEnd(now).getTime() !== ds + 2 * 86400e3) fail(`horizon m=${m}`);
  const hhmm = vnClock(now);
  const em = ((m % 1440) + 1440) % 1440;
  const exp = `${String(Math.floor(em / 60)).padStart(2, '0')}:${String(em % 60).padStart(2, '0')}`;
  if (hhmm !== exp) fail(`vnClock m=${m} ${hhmm}!=${exp}`);
  const starts = slotStartsFor(now, clocks, 2);
  const want = [];
  for (let d = 0; d < 2; d++) for (const c of clocks) { const s = ds + d * 86400e3 + (Number(c.slice(0, 2)) * 60 + Number(c.slice(3))) * 60e3; if (s > now.getTime()) want.push(s); }
  if (JSON.stringify(starts.map((s) => s.getTime())) !== JSON.stringify(want)) fail(`slotStartsFor m=${m}`);
}
// status quanh khung 12:00–14:00 và 20:00–22:00
for (const c of clocks) {
  const start = new Date(day0 + (Number(c.slice(0, 2)) * 60) * 60e3);
  const end = new Date(start.getTime() + FLASH_SLOT_MINUTES * 60e3);
  const s = { startAt: start, endAt: end };
  const chk = (dt: number, want: string) => { const g = slotStatus(s, new Date(dt)); if (g !== want) fail(`status ${c} ${dt - start.getTime()} ${g}!=${want}`); };
  chk(start.getTime() - 1, 'UPCOMING'); chk(start.getTime(), 'LIVE'); chk(end.getTime() - 1, 'LIVE'); chk(end.getTime(), 'ENDED');
}
console.log(`TZ=${process.env.TZ ?? '(unset)'} bad=${bad}`);
process.exit(bad ? 1 : 0);
