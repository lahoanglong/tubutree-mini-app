import type { Locator } from '@playwright/test';

/**
 * Chữ bị cắt trong một vùng: phần tử cao hơn khung của nó (`scrollHeight > clientHeight`), hoặc có chữ mà khung cắt tràn với dòng thấp hơn 1,3 lần cỡ chữ
 * (mất chân chữ "g", "đ" dù `scrollHeight` không báo). `zoom` phóng cỡ chữ như máy để chữ lớn.
 */
export async function clippedText(region: Locator, zoom = 1): Promise<string[]> {
  return region.evaluate((root, factor) => {
    const all = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))] as HTMLElement[];
    if (factor !== 1) {
      const sizes = all.map((el) => [el, parseFloat(getComputedStyle(el).fontSize), parseFloat(getComputedStyle(el).lineHeight)] as const);
      for (const [el, font, line] of sizes) {
        el.style.fontSize = `${font * factor}px`;
        if (line) el.style.lineHeight = `${line * factor}px`;
      }
    }
    const problems: string[] = [];
    for (const el of all) {
      const box = el.getBoundingClientRect();
      const text = (el.textContent ?? '').trim();
      // Bản chỉ dành cho trình đọc màn hình cao 1px: cố ý cắt.
      if (!text || box.width <= 1 || box.height <= 1) continue;
      const style = getComputedStyle(el);
      // Khung để tràn (`visible`) không cắt chữ nào, dù `scrollHeight` lớn hơn (vd khung chữ nút ZaUI bù lề âm).
      if (style.overflowY !== 'visible' && el.scrollHeight > el.clientHeight) problems.push(`"${text}": scrollHeight ${el.scrollHeight} > clientHeight ${el.clientHeight}`);
      const ownText = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
      const clips = style.overflowY !== 'visible' || getComputedStyle(el.parentElement!).overflowY !== 'visible';
      if (ownText && clips && parseFloat(style.lineHeight) < parseFloat(style.fontSize) * 1.3) {
        problems.push(`"${text}": dòng ${style.lineHeight} thấp cho cỡ ${style.fontSize} trong khung cắt tràn`);
      }
    }
    return problems;
  }, zoom);
}
