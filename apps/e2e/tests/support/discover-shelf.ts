import { expect, type Page } from '@playwright/test';
import type { MockApi } from './mock-api';
import { CATALOG, catalogHandler, toCard } from './discovery-mocks';

export const SHELF_Q = 'túi vải';
export const SHELF_SLUG = 'cho-deli';
export const SHELF_ITEMS = ['Thịt bò xay Úc', 'Rau muống 500g', 'Cá hồi phi lê'].map((name, i) => ({ ...toCard(CATALOG[4 + i]!), id: `zone-${i}`, slug: `zone-${i}`, name, thumbnail: null, brand: 'Chodeli' }));

/** Kệ Thực phẩm. `late`: trả sau lưới 2 giây; không thì lưới chỉ trả sau kệ, nên thứ tự không phụ thuộc máy nhanh hay chậm. */
export function mockShelf(api: MockApi, late: boolean): void {
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  let served!: () => void;
  const shelfServed = new Promise<void>((r) => (served = r));
  api.get('/search/discover', async () => {
    if (late) await wait(2000);
    served();
    return { intent: null, rails: [{ zone: 'food', storefrontSlug: SHELF_SLUG, queryHit: true, items: SHELF_ITEMS }] };
  });
  if (late) return;
  const list = catalogHandler();
  api.get('/products', async (ctx) => {
    await shelfServed;
    await wait(100);
    return list(ctx);
  });
}

/** Cộng dồn điểm xê dịch bố cục (CLS) từ lúc trang mở; chỉ Chromium có 'layout-shift'. */
export async function trackCls(page: Page): Promise<() => Promise<{ cls: number; log: string }>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number; __shifts: string[] };
    w.__cls = 0;
    w.__shifts = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { hadRecentInput: boolean; value: number; startTime: number; sources: { node: Node | null }[] }[]) {
        if (e.hadRecentInput) continue;
        w.__cls += e.value;
        w.__shifts.push(`${e.value.toFixed(4)} @${Math.round(e.startTime)}ms ${e.sources.map((s) => (s.node?.textContent ?? '').trim().slice(0, 30)).join(' | ')}`);
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  return () =>
    page.evaluate(async () => {
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      const w = window as unknown as { __cls: number; __shifts: string[] };
      return { cls: w.__cls, log: w.__shifts.join('\n') };
    });
}

/** Kệ nằm trên hay dưới lưới, theo toạ độ thật. */
export async function shelfIsAboveGrid(page: Page): Promise<boolean> {
  const shelf = page.locator('#browse-discover-food');
  const grid = page.getByTestId('catalog-grid');
  await expect(shelf).toBeVisible({ timeout: 30_000 });
  await expect(grid).toBeVisible();
  return (await shelf.boundingBox())!.y < (await grid.boundingBox())!.y;
}
