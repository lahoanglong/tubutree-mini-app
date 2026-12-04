// Chỉ chạy cục bộ: giả đồng hồ cho tiến trình Node. FAKE_NOW=ISO đặt thời điểm bắt đầu; FAKE_CLOCK_FILE (tuỳ chọn)
// chứa ISO mốc mới, đổi được lúc chạy (đọc lại tối đa 100 ms/lần); đồng hồ chạy tiếp từ mốc đó theo giờ thật. Không có tệp thì chạy tiếp từ FAKE_NOW.
const fs = require('node:fs');
const RealDate = Date;
const realNow = RealDate.now.bind(RealDate);
const start = realNow();
let base = RealDate.parse(process.env.FAKE_NOW || '');
if (Number.isNaN(base)) throw new Error('FAKE_NOW không hợp lệ');
const file = process.env.FAKE_CLOCK_FILE;
let anchor = null; // { at: ms giả, since: ms thật lúc đặt }
let lastRead = 0;
function now() {
  if (file) {
    const t = realNow();
    if (t - lastRead > 100) {
      lastRead = t;
      try {
        const st = fs.statSync(file);
        if (!anchor || anchor.mtime !== st.mtimeMs) {
          const v = RealDate.parse(fs.readFileSync(file, 'utf8').trim());
          anchor = Number.isNaN(v) ? null : { at: v, since: t, mtime: st.mtimeMs };
        }
      } catch { anchor = null; }
    }
    if (anchor) return anchor.at + (realNow() - anchor.since);
  }
  return base + (realNow() - start);
}
class FakeDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(now()); else super(...a); }
  static now() { return now(); }
}
global.Date = FakeDate;
