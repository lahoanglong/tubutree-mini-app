import { appendFileSync, mkdirSync } from 'fs';
import type { Page } from '@playwright/test';
import { tourEntries } from './tour';
import { installVisualMode, settle } from './visual';

export const ANH_ENTRIES = tourEntries().filter((e) => e.key === '/recycle' || e.key === '/group-buy');

const dir = () => {
  const d = `anh-mc/${process.env.ANH_NHAN ?? 'sau'}`;
  mkdirSync(d, { recursive: true });
  return d;
};

/** Ghi số đo cạnh ảnh: tràn ngang, chữ bị cắt, chiều cao khối, để chấm không chỉ bằng mắt. */
async function ghiSoDo(page: Page, ten: string): Promise<void> {
  const so = await page.evaluate(() => {
    const h = (s: string) => Math.round(document.querySelector(s)?.getBoundingClientRect().height ?? 0);
    const cat = [...document.querySelectorAll<HTMLElement>('h1,h2,h3,p,span,div,button,a')]
      .filter((el) => el.childElementCount === 0 && (el.textContent ?? '').trim() && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
      .map((el) => (el.textContent ?? '').trim().slice(0, 60));
    return {
      trang: document.documentElement.scrollHeight,
      tranNgang: document.documentElement.scrollWidth - window.innerWidth,
      chuBiCat: cat,
      theLe: h('[data-testid="waste-rules"]'),
      keMoNhom: h('[data-testid="group-buy-starter-shelf"]'),
    };
  });
  appendFileSync(`${dir()}/so-do.jsonl`, `${JSON.stringify({ ten, ...so })}\n`);
}

export async function chup(page: Page, ten: string, fullPage = true): Promise<void> {
  await settle(page);
  await page.screenshot({ path: `${dir()}/${ten}.jpg`, type: 'jpeg', quality: 70, scale: 'css', fullPage });
  await ghiSoDo(page, ten);
}

/** Mở sheet Thể lệ trên màn cao 1600 để thấy hết nội dung. */
export async function chupTheLe(page: Page, ten: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 1600 });
  await page.getByRole('button', { name: 'Thể lệ', exact: true }).click();
  await page.getByTestId('waste-rules').waitFor();
  await chup(page, ten, false);
}

export { installVisualMode };
