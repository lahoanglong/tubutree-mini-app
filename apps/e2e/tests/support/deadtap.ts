import type { Page } from '@playwright/test';

export interface Blocked {
  target: string;
  by: string;
  at: [number, number];
}

/**
 * Pha quét:
 * - `top`: trang đang ở đầu (không cuộn lên thêm được). Điều khiển bị một lớp cố định/dính ở NỬA TRÊN màn che là chạm không ăn thật. Lớp ở nửa
 *   dưới (thanh đáy, thanh mua) che nội dung ở mép gập là đúng thiết kế: khách cuộn thêm là thấy.
 * - `overlay`: trang đã cuộn. Chỉ xét điều khiển tự nó nằm trong lớp cố định hoặc lớp dính ĐANG dính (nội dung thường trôi dưới thanh dính là đúng thiết kế):
 *   các lớp đó không được che nhau.
 * - `bottom`: trang đã cuộn hết (không cuộn xuống thêm được). Điều khiển bị lớp cố định/dính ở NỬA DƯỚI màn che là chạm không ăn thật.
 */
export type SweepPhase = 'top' | 'overlay' | 'bottom';

/** Điều khiển đang thấy trong khung nhìn mà điểm chạm (tâm) rơi vào một phần tử KHÁC thuộc lớp cố định/dính, theo luật của pha quét. */
export function blockedControls(page: Page, phase: SweepPhase): Promise<Blocked[]> {
  return page.evaluate((ph) => {
    const describe = (el: Element) => {
      const label = el.getAttribute('aria-label') ?? el.getAttribute('data-testid') ?? (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      const cls = typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/).slice(0, 2).join('.')}` : '';
      return `${el.tagName.toLowerCase()}${cls}${label ? ` "${label}"` : ''}`;
    };
    const pinned = (el: Element | null): Element | null => {
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
        const pos = getComputedStyle(n).position;
        if (pos === 'fixed' || pos === 'sticky') return n;
      }
      return null;
    };
    // Khối dính đã chạm đáy khối chứa của nó (khung tóm tắt giỏ ngắn hơn trang) thì trôi theo trang như nội dung thường: chưa "dính" lúc này.
    const scrollportTop = (n: Element) => {
      for (let p = n.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p.getBoundingClientRect().top + p.clientTop;
      }
      return 0;
    };
    const stuckNow = (n: Element) => {
      const cs = getComputedStyle(n);
      if (cs.position !== 'sticky') return true;
      const r = n.getBoundingClientRect();
      if (cs.top !== 'auto' && Math.abs(r.top - scrollportTop(n) - parseFloat(cs.top)) <= 2) return true;
      return cs.bottom !== 'auto' && Math.abs(vh - parseFloat(cs.bottom) - r.bottom) <= 2;
    };
    const pinnedNow = (el: Element | null): Element | null => {
      for (let n = pinned(el); n; n = pinned(n.parentElement)) if (stuckNow(n)) return n;
      return null;
    };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const out: { target: string; by: string; at: [number, number] }[] = [];
    const controls = document.querySelectorAll<HTMLElement>('a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="link"]');
    for (const el of controls) {
      if (el.closest('[aria-hidden="true"], [inert]')) continue;
      if ((el as HTMLButtonElement).disabled) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none' || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (x < 0 || x >= vw || y < 0 || y >= vh) continue;
      if (ph === 'overlay' && !pinnedNow(el)) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || hit === el || el.contains(hit) || hit.contains(el)) continue;
      // Nhãn bọc ô nhập, hay hai điều khiển lồng trong cùng một thẻ bấm được: chạm vẫn tới đúng điều khiển.
      const label = hit.closest('label');
      if (label && (label.contains(el) || (label as HTMLLabelElement).control === el)) continue;
      const cover = pinned(hit);
      if (!cover || cover.contains(el)) continue;
      const mid = cover.getBoundingClientRect();
      const coverInTopHalf = (mid.top + mid.bottom) / 2 < vh / 2;
      if ((ph === 'top' && !coverInTopHalf) || (ph === 'bottom' && coverInTopHalf)) continue;
      out.push({ target: describe(el), by: describe(cover), at: [Math.round(x), Math.round(y)] });
    }
    return out;
  }, phase);
}

/**
 * Cuộn vùng cuộn của trang (cửa sổ ở web, `.zaui-page` cuối cùng ở Mini App) xuống hết. Trả false khi trang còn dài thêm sau mỗi lần chạm đáy
 * (lưới cuộn vô tận như "Gợi ý cho bạn" ở Trang chủ): trang đó không có "cuối trang" để quét.
 */
export function scrollToEnd(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const pages = document.querySelectorAll<HTMLElement>('.zaui-page');
    const box = pages[pages.length - 1] ?? null;
    const height = () => (box ? box.scrollHeight : document.documentElement.scrollHeight);
    const toEnd = () => (box ? box.scrollTo(0, height()) : window.scrollTo(0, height()));
    let last = -1;
    for (let i = 0; i < 4; i += 1) {
      toEnd();
      await new Promise((r) => setTimeout(r, 500));
      if (height() === last) return true;
      last = height();
    }
    return false;
  });
}
