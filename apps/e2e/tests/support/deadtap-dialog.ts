import type { Page } from '@playwright/test';

/**
 * Quét "chạm không ăn" BÊN TRONG hộp thoại/sheet đang mở (lớp trên cùng có `role="dialog"`/`alertdialog"`): mỗi điều khiển đang thấy mà điểm chạm
 * (tâm) rơi vào một phần tử khác (thanh đáy, nút lùi nổi, dải mời, lớp phủ của chính sheet) là chạm không ăn. Điều khiển bị vùng cuộn của sheet cắt
 * (cuộn thêm mới thấy) không tính. Trả mô tả từng điều khiển bị che; không có hộp thoại nào đang mở thì trả một dòng báo.
 */
export function blockedInDialog(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const describe = (el: Element) => {
      const label = el.getAttribute('aria-label') ?? el.getAttribute('data-testid') ?? (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      const cls = typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/).slice(0, 2).join('.')}` : '';
      return `${el.tagName.toLowerCase()}${cls}${label ? ` "${label}"` : ''}`;
    };
    const open = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')).filter((d) => {
      const r = d.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(d).visibility !== 'hidden';
    });
    const dialog = open[open.length - 1];
    if (!dialog) return ['không có hộp thoại nào đang mở'];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const out: string[] = [];
    const controls = dialog.querySelectorAll<HTMLElement>(
      'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="option"]',
    );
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
      let clipped = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowY)) continue;
        const pr = p.getBoundingClientRect();
        if (y < pr.top || y > pr.bottom) {
          clipped = true;
          break;
        }
      }
      if (clipped) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || hit === el || el.contains(hit)) continue;
      const label = hit.closest('label');
      if (label && (label.contains(el) || (label as HTMLLabelElement).control === el)) continue;
      out.push(`${describe(el)} bị ${describe(hit)} che tại ${Math.round(x)},${Math.round(y)}`);
    }
    return out;
  });
}
