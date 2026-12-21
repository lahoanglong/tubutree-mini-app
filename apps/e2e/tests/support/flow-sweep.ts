import type { Page } from '@playwright/test';
import { probeTapTargets } from './touch-probe';
import { probeLayout } from './layout-probe';
import { probeUnnamedControls } from './narrow-audit';

/**
 * Quét cả chiều dài trang ở khổ hẹp: cuộn vùng cuộn chính (cửa sổ ở web, `Page` của zmp-ui ở Mini App) từng khung một và đo lại ở mỗi bước,
 * để bắt cả phần chỉ vẽ ra khi khách cuộn tới (danh sách tải dần, khối hiện khi lọt khung). Gộp lỗi trùng.
 */
export interface SweepFindings {
  overflow: string[];
  stickyBar: string[];
  taps: string[];
  unnamed: string[];
  textClip: string[];
}

/**
 * Chữ bị cắt mà khách không biết còn tiếp, đo trên cả trang (không chỉ khung nhìn):
 * - chữ tràn hộp của chính nó (rộng hơn, hoặc cao hơn khi `overflow-y` ẩn);
 * - hộp có chữ (kể cả `span`) thò ra ngoài một tổ tiên `overflow: hidden|clip` mà vẫn lộ một phần.
 * Bỏ qua khi có dấu "…" (`text-overflow: ellipsis`) hay `line-clamp`, và khi gặp vùng cuộn được trước tổ tiên cắt (khách cuộn tới được).
 */
export async function probeTextClip(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // Trình duyệt chưa hỗ trợ `line-clamp` trả chuỗi rỗng: coi như không kẹp dòng.
    const clamped = (v: string) => v !== '' && v !== 'none';
    const marked = (s: CSSStyleDeclaration) => s.textOverflow === 'ellipsis' || clamped(s.webkitLineClamp) || clamped(s.getPropertyValue('line-clamp'));
    const scrolls = (v: string) => v === 'auto' || v === 'scroll';
    const cuts = (v: string) => v === 'hidden' || v === 'clip';
    const out: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      const own = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0);
      if (!own) continue;
      const s = getComputedStyle(el);
      if (s.display === 'none' || s.display === 'contents' || s.visibility === 'hidden' || Number(s.opacity) === 0) continue;
      if (el.closest('[aria-hidden="true"], svg, [data-probe-ignore], .sr-only')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || marked(s)) continue;
      const label = () => {
        const id = el.getAttribute('data-testid');
        return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ''} "${(el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`;
      };
      if (s.display !== 'inline') {
        const wide = el.scrollWidth - el.clientWidth > 1 && !scrolls(s.overflowX);
        const tall = cuts(s.overflowY) && el.scrollHeight - el.clientHeight > 2;
        if (wide || tall) {
          out.push(`${label()}: chữ ${wide ? `rộng ${el.scrollWidth} > hộp ${el.clientWidth}` : `cao ${el.scrollHeight} > hộp ${el.clientHeight}`}`);
          continue;
        }
      }
      for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        const sa = getComputedStyle(a);
        if (marked(sa) || scrolls(sa.overflowX) || scrolls(sa.overflowY)) break;
        const cx = cuts(sa.overflowX);
        const cy = cuts(sa.overflowY);
        if (!cx && !cy) continue;
        const ar = a.getBoundingClientRect();
        // Hộp cắt bé xíu (chữ chỉ cho trình đọc màn hình, khối đang thu gọn) không phải chữ khách nhìn thấy.
        if (ar.width < 2 || ar.height < 2) break;
        const shows = r.left < ar.right && r.right > ar.left && r.top < ar.bottom && r.bottom > ar.top;
        const outX = cx && (r.right > ar.right + 1 || r.left < ar.left - 1);
        const outY = cy && (r.bottom > ar.bottom + 2 || r.top < ar.top - 2);
        if (shows && (outX || outY)) out.push(`${label()}: hộp ${Math.round(r.width)}×${Math.round(r.height)} bị ${a.tagName.toLowerCase()} ${Math.round(ar.width)}×${Math.round(ar.height)} cắt`);
        break;
      }
    }
    return out;
  });
}

/** Chọn vùng cuộn chính; trả số bước (mỗi bước 3/4 khung) cần để đi hết trang. */
async function scrollSteps(page: Page): Promise<number> {
  return page.evaluate(() => {
    const vh = window.innerHeight;
    let main: HTMLElement | null = null;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
      const s = getComputedStyle(el);
      if (!(s.overflowY === 'auto' || s.overflowY === 'scroll')) continue;
      if (el.clientHeight < vh * 0.5 || el.scrollHeight <= el.clientHeight + 1) continue;
      if (!main || el.scrollHeight > main.scrollHeight) main = el;
    }
    (window as unknown as { __sweepMain: HTMLElement | null }).__sweepMain = main;
    const total = main ? main.scrollHeight - main.clientHeight : document.documentElement.scrollHeight - vh;
    return Math.max(0, Math.ceil(total / (vh * 0.75)));
  });
}

async function scrollTo(page: Page, step: number): Promise<void> {
  await page.evaluate((i) => {
    const y = Math.round(i * window.innerHeight * 0.75);
    const main = (window as unknown as { __sweepMain: HTMLElement | null }).__sweepMain;
    if (main) main.scrollTo(0, y);
    else window.scrollTo(0, y);
  }, step);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await page.waitForTimeout(150);
}

/** Đo trang từ đầu tới đáy (tối đa `maxSteps` bước), rồi cuộn về đầu. */
export async function sweepPage(page: Page, maxSteps = 14): Promise<SweepFindings> {
  const acc: Record<keyof SweepFindings, Set<string>> = { overflow: new Set(), stickyBar: new Set(), taps: new Set(), unnamed: new Set(), textClip: new Set() };
  // Cuộn bằng script làm Chromium hiện thanh cuộn phủ của vùng cuộn ở mép phải, và `elementFromPoint` trúng thanh đó: điều khiển sát mép bị đo hụt 1px.
  // Màn cảm ứng không bấm vào thanh cuộn, nên ẩn nó trong lúc đo.
  await page.addStyleTag({ content: '*::-webkit-scrollbar{display:none!important}*{scrollbar-width:none!important}' });
  const steps = Math.min(await scrollSteps(page), maxSteps);
  for (let i = 0; i <= steps; i++) {
    await scrollTo(page, i);
    const layout = await probeLayout(page);
    layout.overflow.forEach((x) => acc.overflow.add(x));
    layout.stickyBar.forEach((x) => acc.stickyBar.add(x));
    (await probeTextClip(page)).forEach((x) => acc.textClip.add(x));
    // `probeTapTargets` tự cuộn từng điều khiển vào giữa khung và không cuộn trả lại: chạy sau các phép đo theo vị trí cuộn.
    (await probeTapTargets(page)).forEach((x) => acc.taps.add(x));
    (await probeUnnamedControls(page)).forEach((x) => acc.unnamed.add(x));
  }
  await scrollTo(page, 0);
  return { overflow: [...acc.overflow], stickyBar: [...acc.stickyBar], taps: [...acc.taps], unnamed: [...acc.unnamed], textClip: [...acc.textClip] };
}
