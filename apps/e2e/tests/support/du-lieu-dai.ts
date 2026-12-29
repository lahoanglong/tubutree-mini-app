import type { Page } from '@playwright/test';

/**
 * Dữ liệu mẫu DÀI NHƯ THẬT, dùng chung cho mọi spec đo bố cục. Mã chào mừng thật là `WELCOME-` cộng mã tài khoản 25 ký tự không có chỗ ngắt; mẫu
 * ngắn kiểu WELCOME30 không bao giờ lộ lỗi tràn. Mọi giá trị ở đây là bịa, không phải mã hay người có thật.
 */
export const MA_DAI = 'WELCOME-CMWMWMWMWM0123456789MWMWM';
export const TEN_MON_DAI = 'Combo Nước Giặt Sinh Học Tubu Hương Oải Hương Dung Tích Lớn Tiết Kiệm Cho Cả Gia Đình 3 Lít';
export const PHAN_LOAI_DAI = 'Hương Oải Hương Pháp và Cam Ngọt · Can 3,8 lít kèm vòi bơm';
export const NGUOI_NHAN_DAI = 'Nguyễn Thị Phương Thảo Nguyên Hồng Ngọc';
export const DIA_CHI_DAI = 'Số 123/45/6 Ngõ 78 Đường Nguyễn Thị Minh Khai, Khu phố 3, Chung cư Thử Nghiệm Grand Park, Tòa S5.02, Tầng 12, Căn 1208';

/**
 * Chữ và nút thò ra khỏi KHUNG chứa nó (thẻ, viền, nền), không chỉ khỏi màn hình: khung hẹp ở máy tính tràn mà trang vẫn không cuộn ngang.
 * Không thấy hai loại: chữ bị khối `overflow` cắt mất, và chữ trong thanh dính `position: fixed`. Trả mỗi chỗ một dòng, kèm số px thò ra.
 */
export async function tranKhung(page: Page): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    const see = (c: string) => !/^(?:transparent|rgba\(.*, 0\))$/.test(c);
    const framed = (s: CSSStyleDeclaration) => see(s.backgroundColor) || (parseFloat(s.borderLeftWidth) > 0 && parseFloat(s.borderRightWidth) > 0 && see(s.borderLeftColor));
    const check = (el: Element, r: DOMRect, name: string) => {
      if (r.width < 1 || r.height < 1) return;
      for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.position === 'fixed' || s.visibility === 'hidden' || s.opacity === '0') return;
        const box = p.getBoundingClientRect();
        if (p !== el || name.startsWith('chữ')) {
          if (/auto|scroll|hidden|clip/.test(s.overflowX)) return;
          if (framed(s) && box.width > 0) {
            const over = Math.max(r.right - box.right, box.left - r.left);
            if (over > 1) out.push(`${name} thò ${Math.round(over)}px khỏi khung ${Math.round(box.width)}px`);
            return;
          }
        }
      }
      if (r.right > vw + 1) out.push(`${name} thò ${Math.round(r.right - vw)}px khỏi màn hình`);
    };
    const short = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 48);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = short(walker.currentNode.textContent ?? '');
      const el = walker.currentNode.parentElement;
      if (!text || !el || el.closest('script, style, noscript, .sr-only, [hidden], [inert]')) continue;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      check(el, range.getBoundingClientRect(), `chữ [${text}]`);
    }
    for (const b of document.querySelectorAll('button, a[href], input, select, textarea')) {
      if (b.closest('.sr-only, [hidden], [inert]')) continue;
      check(b, b.getBoundingClientRect(), `nút [${short(b.getAttribute('aria-label') ?? b.textContent ?? b.tagName)}]`);
    }
    return [...new Set(out)];
  });
}
