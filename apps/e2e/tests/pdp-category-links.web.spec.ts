import { test, expect, type APIRequestContext } from '@playwright/test';

/**
 * Khối "Cùng danh mục" và BreadcrumbList theo nhóm hàng của trang món, dựng ở máy chủ từ API THẬT (DB tạm của web-gate.sh), không mock: GET /products/:slug
 * từng không trả danh mục trong khi test trang mock có, nên cả khối lẫn vệt nhóm vắng trên PROD mà test vẫn xanh. Khối chỉ hiện từ md; ở điện thoại
 * HTML vẫn có đủ liên kết cho bot. PDP_CAT_SHOTS=<thư mục> thì chụp ảnh.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const MIN_PEERS = 4;

type Trail = { id: string; name: string; slug?: string }[];
type Ld = { '@type'?: string; itemListElement?: { name: string }[] } | null;

async function json<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(`${API}${path}`);
  expect(res.status(), path).toBe(200);
  return (await res.json()) as T;
}

/** Món đầu tiên có nhóm hàng mà nhóm đó còn món khác ngoài các món cùng thương hiệu (dải ngay trên đã có). */
async function pickProduct(request: APIRequestContext): Promise<{ slug: string; name: string; trail: Trail }> {
  const { data } = await json<{ data: { slug: string }[] }>(request, '/products?limit=30');
  for (const { slug } of data) {
    const path = `/products/${encodeURIComponent(slug)}`;
    const d = await json<{ id: string; name: string; categoryTrail?: Trail }>(request, path);
    const leaf = d.categoryTrail?.at(-1);
    if (!leaf) continue;
    const related = await json<{ id: string }[]>(request, `${path}/related`);
    const peers = await json<{ data: { id: string }[] }>(request, `/products?limit=12&sort=best_seller&category=${encodeURIComponent(leaf.id)}`);
    const skip = new Set([d.id, ...related.map((r) => r.id)]);
    if (peers.data.filter((p) => !skip.has(p.id)).length >= MIN_PEERS) return { slug, name: d.name, trail: d.categoryTrail! };
  }
  throw new Error('API thật không trả categoryTrail dùng được cho món nào trong 30 món đầu danh sách');
}

for (const vp of [
  { name: '360', width: 360, height: 740 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`trang món ${vp.name}: khối Cùng danh mục và BreadcrumbList có nhóm hàng, theo API thật`, async ({ page, request }) => {
    const { slug, name, trail } = await pickProduct(request);
    const hrefOf = (c: Trail[number]) => (c.slug ? `/danh-muc/${c.slug}` : `/san-pham?category=${encodeURIComponent(c.id)}`);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto(`/san-pham/${encodeURIComponent(slug)}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();

    const block = page.getByTestId('pdp-same-category');
    await expect(block).toHaveCount(1);
    const crumbs = block.getByTestId('pdp-category-trail').locator('a');
    expect(await crumbs.evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute('href')]))).toEqual(trail.map((c) => [c.name, hrefOf(c)]));
    const peers = await block.locator('ul a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    expect(peers.length).toBeGreaterThanOrEqual(MIN_PEERS);
    expect(peers).not.toContain(`/san-pham/${encodeURIComponent(slug)}`);

    if (vp.width >= 768) {
      await block.scrollIntoViewIfNeeded();
      await expect(block.getByRole('heading', { name: 'Cùng danh mục' })).toBeVisible();
    } else {
      await expect(block).toBeHidden();
    }

    const lds = (await page
      .locator('script[type="application/ld+json"]')
      .evaluateAll((els) => els.map((el) => JSON.parse(el.textContent ?? 'null') as unknown))) as Ld[];
    const lists = lds.filter((d) => d?.['@type'] === 'BreadcrumbList').map((d) => d!.itemListElement!.map((i) => i.name));
    expect(lists).toHaveLength(2);
    expect(lists[1]!.slice(2)).toEqual([...trail.map((c) => c.name), name]);

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.PDP_CAT_SHOTS) await page.screenshot({ path: `${process.env.PDP_CAT_SHOTS}/${vp.name}.png`, fullPage: true });

    expect((await request.get(hrefOf(trail.at(-1)!))).status()).toBe(200);
  });
}
