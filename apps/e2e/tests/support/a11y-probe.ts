import { mkdirSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { audit375 } from './audit-375';
import { probeTapTargets } from './touch-probe';

/**
 * Bộ đo a11y + bố cục cho một trạng thái màn ở khổ bất kỳ: axe mọi mức (gồm best-practice), tràn ngang, chữ bị cắt, nút/ô không tên truy cập,
 * và (khổ điện thoại) vùng chạm ≥ 44px. Trả danh sách lỗi dạng chữ; rỗng là sạch. Đặt `shotDir` để chụp ảnh cả trang.
 */
const ALL_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'];

export async function axeAll(page: Page): Promise<string[]> {
  const src = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))), new Promise((r) => setTimeout(r, 2_000))]));
  await page.addScriptTag({ content: src });
  return page.evaluate(async (tags) => {
    const w = window as unknown as { axe: { run(c: Document, o: object): Promise<{ violations: { id: string; impact: string | null; nodes: { target: string[] }[] }[] }> } };
    const r = await w.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return r.violations.map((v) => `axe ${v.id} [${v.impact}] ${v.nodes.length} nút, vd ${v.nodes[0]?.target.join(' ') ?? '?'}`);
  }, ALL_TAGS);
}

export async function unnamedControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[aria-hidden="true"], [hidden]');
    };
    const bad: string[] = [];
    for (const el of Array.from(document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea'))) {
      if (!visible(el)) continue;
      const labelled = ((el as HTMLInputElement).labels?.length ?? 0) > 0;
      const text = (el.getAttribute('aria-label') ?? el.getAttribute('aria-labelledby') ?? el.getAttribute('title') ?? el.textContent ?? '').trim();
      if (!labelled && !text && !el.querySelector('img[alt]:not([alt=""])')) bad.push(`${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}`);
    }
    return bad;
  });
}

export interface ProbeOptions {
  shotDir?: string;
  /** Đo vùng chạm 44px (điện thoại). Máy tính để tắt. */
  tapTargets: boolean;
}

export async function findingsAt(page: Page, name: string, opts: ProbeOptions): Promise<string[]> {
  const out: string[] = [];
  for (const n of await unnamedControls(page)) out.push(`${name}: không có tên truy cập: ${n}`);
  const a = await audit375(page);
  if (a.overflowX) out.push(`${name}: tràn ngang (scrollWidth ${a.scrollWidth}), ${a.offscreen.slice(0, 3).join('; ')}`);
  if (a.clippedText.length) out.push(`${name}: chữ bị cắt: ${a.clippedText.slice(0, 3).join('; ')}`);
  if (opts.tapTargets) for (const t of await probeTapTargets(page, { ignore: ['nextjs-portal', '[data-nextjs-dev-overlay]'] })) out.push(`${name}: vùng chạm: ${t}`);
  if (opts.shotDir) {
    mkdirSync(opts.shotDir, { recursive: true });
    await page.screenshot({ path: `${opts.shotDir}/${name}.png`, fullPage: true });
  }
  for (const v of await axeAll(page)) out.push(`${name}: ${v}`);
  return out;
}
