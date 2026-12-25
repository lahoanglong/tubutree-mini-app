/**
 * Dấu "máy đo của mình": gọi cho MỌI context Playwright mở web thật (kể cả bản dựng trên máy trỏ API thật) trước khi mở trang đầu tiên. Web vẫn đo như
 * với khách nhưng không gửi số nào (`LAB_KEY` ở apps/web/src/lib/vitals/web-vitals.ts), nên lượt đo không lẫn vào số của khách.
 * Đo tay trên điện thoại hay trình duyệt thường: chạy `localStorage.tubu_lab = 1` trong bảng điều khiển của trang.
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
