import type { Page } from '@playwright/test';

/**
 * Kiểm toán bố cục ở 375px (tubu-w114): tràn ngang, chữ bị cắt (hộp `overflow:hidden` mà chữ dài hơn hộp, không có dấu "…" hay line-clamp chủ ý),
 * chữ nhỏ hơn 11px nhìn thấy được, và phần tử nhìn thấy vượt mép phải khung nhìn. Chỉ ĐO và liệt kê (không đỏ), kèm đường dẫn CSS ngắn để tìm nguồn.
 * Vùng chạm dưới 44px đo riêng bằng `probeTapTargets` (touch-probe.ts).
 */
export const AUDIT375_WIDTH = 375;
export const AUDIT375_HEIGHT = 812;

export interface Audit375 {
  scrollWidth: number;
  overflowX: boolean;
  /** Phần tử nhìn thấy có mép phải > khung nhìn + 1 (loại phần tử trong vùng cuộn ngang chủ ý hay `position: fixed` ngoài màn). */
  offscreen: string[];
  /** Chữ bị cắt âm thầm: hộp cắt (`overflow: hidden/clip`) mà `scrollWidth` > `clientWidth` + 1, không `text-overflow: ellipsis`, không line-clamp, không vùng cuộn. */
  clippedText: string[];
  /** Chữ < 11px đang nhìn thấy (trừ nhãn rỗng). */
  tinyText: string[];
  /** Chữ bị cắt bằng "…" (`text-overflow: ellipsis` mà `scrollWidth` > `clientWidth`): cắt chủ ý, chỉ liệt kê để xem có cắt mất chữ quan trọng (giá, nhãn nút, trạng thái). */
  ellipsized: string[];
}

export async function audit375(page: Page): Promise<Audit375> {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const short = (el: Element): string => {
      const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.trim().split(/\s+/).slice(0, 2).join('.') : '';
      const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 28);
      const id = (el as HTMLElement).dataset?.testid ? `[${(el as HTMLElement).dataset.testid}]` : '';
      return `${el.tagName.toLowerCase()}${id}${cls ? `.${cls}` : ''}${text ? ` "${text}"` : ''}`;
    };
    const visible = (el: Element): boolean => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0' && !el.closest('[aria-hidden="true"], [hidden], [inert], [data-audit-ignore]');
    };
    const inHScroll = (el: Element): boolean => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1) return true;
      }
      return false;
    };
    const all = Array.from(document.body.querySelectorAll('*')).filter((el) => !['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'PATH', 'DEFS', 'G'].includes(el.tagName.toUpperCase()));
    const offscreen: string[] = [];
    const clipped: string[] = [];
    const tiny: string[] = [];
    const ell: string[] = [];
    for (const el of all) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (r.right > vw + 1 && s.position !== 'fixed' && !inHScroll(el)) offscreen.push(`${short(el)} (right ${Math.round(r.right)})`);
      const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '');
      if (hasText) {
        const size = parseFloat(s.fontSize);
        if (size < 11) tiny.push(`${short(el)} (${size}px)`);
        const hidden = s.overflowX === 'hidden' || s.overflowX === 'clip';
        const lineClamp = s.webkitLineClamp !== 'none' && s.webkitLineClamp !== '' && (s.display === '-webkit-box' || s.display === 'flow-root' || s.webkitLineClamp !== 'none');
        if (s.textOverflow === 'ellipsis' && hidden && el.scrollWidth > el.clientWidth + 1) ell.push(`${short(el)} (${el.clientWidth}/${el.scrollWidth})`);
        if (hidden && s.textOverflow !== 'ellipsis' && !lineClamp && el.scrollWidth > el.clientWidth + 1 && !inHScroll(el)) clipped.push(`${short(el)} (scroll ${el.scrollWidth} > ${el.clientWidth})`);
      }
    }
    const uniq = (a: string[]) => [...new Set(a)].slice(0, 25);
    const sw = document.scrollingElement?.scrollWidth ?? 0;
    return { scrollWidth: sw, overflowX: sw > vw + 1, offscreen: uniq(offscreen), clippedText: uniq(clipped), tinyText: uniq(tiny), ellipsized: uniq(ell) };
  });
}
