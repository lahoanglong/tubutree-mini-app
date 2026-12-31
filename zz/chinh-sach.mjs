import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const SHORT = [
  ['Đổi trả trong 7 ngày kể từ khi nhận hàng', true],
  ['Nhận khi: hàng lỗi, bể vỡ, giao sai, hết hạn, không đúng mô tả. Lý do khác: Tubu Tree xem từng trường hợp.'],
  ['Không nhận khi: quá 7 ngày, dùng hoặc bảo quản sai, đã mở nắp mà không do lỗi, mất tem nhãn, hàng ghi rõ "không đổi trả". Đơn đại lý trả cả đơn.'],
  ['Cách gửi: mở đơn đã giao, bấm "Yêu cầu đổi/trả", chọn món và lý do, kèm ảnh. Tubu Tree trả lời trong 24 giờ.'],
  ['Phí gửi trả: lỗi của Tubu Tree, nhà sản xuất hoặc vận chuyển thì Tubu Tree trả. Trường hợp khác được báo trước.'],
  ['Hoàn tiền: hoàn số bạn thực trả. Về Ví Tubu ngay khi duyệt, hoặc về ngân hàng trong 7 ngày làm việc. Đơn trả bằng Ví chỉ hoàn về Ví.'],
  ['Điểm Xanh: điểm đã dùng được hoàn, điểm đã tích từ hàng trả bị thu lại.'],
];

mkdirSync('anh', { recursive: true });
const browser = await chromium.launch();
for (const [w, h] of [[390, 844], [1440, 900]]) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block', locale: 'vi-VN' });
  // Trang thật: chỉ đọc, không để lượt chụp này lọt vào số đo hay ghi gì.
  await context.route('**/*', (route) => {
    const r = route.request();
    if (r.method() !== 'GET' || /events|analytics|gtag|gtm|facebook|tiktok|clarity|affiliate/i.test(r.url())) return route.abort();
    return route.continue();
  });
  const page = await context.newPage();
  await page.goto('https://tubutree.com/chinh-sach/doi-tra', { waitUntil: 'load', timeout: 60_000 });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `anh/doi-tra-truoc-${w}.jpg`, type: 'jpeg', quality: 70, scale: 'css' });
  await page.evaluate((lines) => {
    const h1 = document.querySelector('main h1');
    const box = document.createElement('div');
    box.style.cssText = 'margin:12px 0;padding:14px 16px;border:2px solid #2f6b4f;border-radius:12px;background:#f1f7f3;font-size:15px;line-height:1.5';
    for (const [text, bold] of lines) {
      const p = document.createElement('p');
      p.textContent = text;
      p.style.cssText = `margin:0 0 6px;font-weight:${bold ? 700 : 400}`;
      box.appendChild(p);
    }
    h1.after(box);
  }, SHORT);
  await page.screenshot({ path: `anh/doi-tra-sau-${w}.jpg`, type: 'jpeg', quality: 70, scale: 'css' });
  await context.close();
}
await browser.close();
