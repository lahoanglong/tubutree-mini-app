/**
 * Dấu "máy đo của mình": gọi cho MỌI context Playwright mở web thật (kể cả bản dựng trên máy trỏ API thật) trước khi mở trang đầu tiên. Web không gửi
 * web vitals khi có dấu (`LAB_KEY` ở apps/web/src/lib/vitals/web-vitals.ts).
 * Playwright không che `navigator.webdriver` thì web không tải cả bộ đo web vitals: số lab thiếu phần tốn của bộ đo, không so thẳng với lượt đo
 * trên bản dựng trước commit 02fc26fbcf. Dấu này vẫn cần cho kịch bản có che cờ đó.
 * Đo tay trên điện thoại hay trình duyệt thường: chạy `localStorage.tubu_lab = 1` trong bảng điều khiển của trang. Web vẫn đo như với khách, chỉ không
 * gửi web vitals; sự kiện hành vi vẫn gửi, muốn chặn cả thì bật Do Not Track và đừng mở link CTV có `l=` (lượt bấm link vẫn được đếm).
 *
 * @param {{ addInitScript: (fn: (key: string) => void, key: string) => Promise<unknown> }} context
 */
export async function markLab(context) {
  await context.addInitScript((key) => {
    try {
      localStorage.setItem(key, '1');
    } catch {
      /* trang trống chưa có localStorage */
    }
  }, 'tubu_lab');
}
