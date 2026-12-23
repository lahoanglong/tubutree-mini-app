// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ http: vi.fn(), getFoodZonePage: vi.fn(), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));
vi.mock('@/lib/api', () => ({ getFoodZonePage: mocks.getFoodZonePage }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: () => ({ get: mocks.http }) }));
vi.mock('next/link', () => ({ default: ({ href, rel, children, 'aria-current': current }: { href: string; rel?: string; children: unknown; 'aria-current'?: 'true' }) => <a href={href} rel={rel} aria-current={current}>{children as never}</a> }));
vi.mock('@/components/food-zone/meal-kit-section', () => ({ MealKitSection: () => null }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/components/home/home-quick-add', () => ({ HomeQuickAddProvider: ({ children }: { children: unknown }) => <>{children as never}</> }));
vi.mock('@/components/mini/product-card', () => ({ PRIORITY_CARDS: 4, ProductCard: ({ note }: { note?: string }) => <b data-partner-badge="">{note}</b> }));
vi.mock('@/components/zone/zone-search-results', () => ({ ZoneSearchResults: (p: { q: string; storefront: string; base: string; zone: string }) => <i data-search-results="" data-q={p.q} data-storefront={p.storefront} data-base={p.base} data-zone={p.zone} /> }));

import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { classifyFoodSub } from '@tubutree/app-core/zone-subcategories';
import FoodZonePage, { generateMetadata } from './page';
import { FOOD_PAGE_SIZE, parsePage } from '@/lib/zone-paging';

const ZONE = { slug: 'an-ngon', badge: 'Giao bởi Chợ Deli', cutoff: null };
const NAMES = ['Cá hồi 300g', 'Tôm sú 500g', 'Trứng gà 10 quả', 'Thịt ba chỉ 500g', 'Táo Envy 1kg', 'Cà chua 500g', 'Muối biển 1kg'];
const prod = (i: number) => ({ id: `p${i}`, slug: `p${i}`, name: `${NAMES[i % NAMES.length]} #${i}`, basePrice: 10000, inStock: true });
/** Máy chủ giả: danh mục `total` món, trả đúng `page`/`limit` như API thật. */
const serve = (total: number) => mocks.http.mockImplementation(async (_p: string, o: { query: { page: number; limit: number } }) => {
  const { page, limit } = o.query;
  const from = (page - 1) * limit;
  return { data: Array.from({ length: Math.max(0, Math.min(limit, total - from)) }, (_, i) => prod(from + i)), meta: { page, limit, total } };
});
const all = (total: number) => Array.from({ length: total }, (_, i) => prod(i));
const render = async (sp?: Record<string, string>) => new DOMParser().parseFromString(renderToStaticMarkup(await FoodZonePage({ searchParams: Promise.resolve(sp ?? {}) })), 'text/html');
const chips = (doc: Document) => [...doc.querySelectorAll('[data-testid=food-filters] a')];

describe('/thuc-pham', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.getFoodZonePage.mockResolvedValue(ZONE); });

  it('cờ tắt (không có foodZone): 404, không gọi danh sách món', async () => {
    mocks.getFoodZonePage.mockResolvedValue(null);
    await expect(FoodZonePage({})).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.http).not.toHaveBeenCalled();
    expect(await generateMetadata({})).toEqual({ robots: { index: false, follow: false } });
  });

  it('793 món: đọc cả danh mục theo trang 100 (8 lần gọi), HTML chỉ dựng 48 thẻ, canonical trang gốc, metadata đúng chữ', async () => {
    serve(793);
    const doc = await render();
    expect(mocks.http).toHaveBeenCalledTimes(8);
    expect(mocks.http).toHaveBeenCalledWith('/products', { query: { storefront: 'an-ngon', inStock: 'true', limit: 100, page: 1 } });
    expect(doc.querySelectorAll('[data-zone-market] li')).toHaveLength(FOOD_PAGE_SIZE);
    expect(doc.querySelector('[data-zone-pager]')!.textContent).toContain('Trang 1/17');
    const meta = await generateMetadata({});
    expect(meta.alternates).toEqual({ canonical: '/thuc-pham' });
    expect(meta.title).toBe(fillWebCopy('foodZone.metaTitle'));
    expect(meta.description).toBe(fillWebCopy('foodZone.metaDescription'));
    expect(`${String(meta.title)} ${String(meta.description)}`).not.toMatch(/tươi|chọn lọc|đóng gói/iu);
  });

  it('trang N: liên kết trước/sau là đường dẫn thật; trang cuối lẻ; quá số trang kẹp về trang cuối; ?trang lạ về trang 1; canonical tự trỏ', async () => {
    serve(793);
    const mid = await render({ trang: '2' });
    expect(mid.querySelector('a[rel="prev"]')!.getAttribute('href')).toBe('/thuc-pham');
    expect(mid.querySelector('a[rel="next"]')!.getAttribute('href')).toBe('/thuc-pham?trang=3');
    expect((await render({ trang: '17' })).querySelectorAll('[data-zone-market] li')).toHaveLength(793 - 16 * FOOD_PAGE_SIZE);
    expect((await render({ trang: '999' })).querySelector('[data-zone-pager]')!.textContent).toContain('Trang 17/17');
    expect((await render({ trang: 'abc' })).querySelector('[data-zone-pager]')!.textContent).toContain('Trang 1/17');
    expect((await generateMetadata({ searchParams: Promise.resolve({ trang: '3' }) })).alternates).toEqual({ canonical: '/thuc-pham?trang=3' });
  });

  it('17 trang liên tiếp phủ đủ 793 món, mỗi món đúng một lần (Google đi theo liên kết "Trang sau" tới hết)', async () => {
    serve(793);
    const seen = new Set<string>();
    let href: string | null | undefined = '/thuc-pham';
    let guard = 0;
    while (href && guard++ < 30) {
      const n = Number(new URL(href, 'http://x').searchParams.get('trang') ?? 1);
      const doc = await render(n > 1 ? { trang: String(n) } : {});
      doc.querySelectorAll('[data-zone-market] li').forEach((_, i) => seen.add(`${n}-${i}`));
      href = doc.querySelector('a[rel="next"]')?.getAttribute('href');
    }
    expect(guard).toBe(17);
    expect(seen.size).toBe(793);
  });

  it('ít món: không phân trang; parsePage chịu đầu vào lạ; API lỗi: vẫn dựng trang rỗng, không 500', async () => {
    expect([parsePage(undefined), parsePage('0'), parsePage('-3'), parsePage('2.5'), parsePage(['4', '5']), parsePage('7')]).toEqual([1, 1, 1, 1, 4, 7]);
    serve(5);
    expect((await render()).querySelector('[data-zone-pager]')).toBeNull();
    mocks.http.mockRejectedValue(new Error('down'));
    const doc = await render();
    expect(doc.querySelectorAll('[data-zone-market] li')).toHaveLength(0);
    expect(doc.body.textContent).toContain(fillWebCopy('foodZone.empty'));
  });

  it('chip nhóm con: số món mỗi nhóm đếm trên TOÀN danh mục (không phải trang đang mở) và khớp lọc', async () => {
    serve(793);
    const truth = all(793).reduce<Record<string, number>>((m, p) => { const k = classifyFoodSub(p.name); if (k) m[k] = (m[k] ?? 0) + 1; return m; }, {});
    const doc = await render();
    const labelOf = (key: string) => chips(doc).find((a) => a.getAttribute('href') === `/thuc-pham?nhom=${key}`)!.textContent!;
    for (const key of Object.keys(truth)) expect(Number(/\((\d+)\)/.exec(labelOf(key))![1])).toBe(truth[key]);
    expect(Object.values(truth).reduce((a, b) => a + b, 0)).toBeGreaterThan(48);
  });

  it('lọc nhóm trên toàn danh mục: trang 1 và trang 2 của nhóm đều chỉ có món nhóm đó; số trang theo số món khớp; phân trang giữ nhóm', async () => {
    serve(793);
    const matching = all(793).filter((p) => classifyFoodSub(p.name) === 'hai-san').length;
    expect(matching).toBeGreaterThan(FOOD_PAGE_SIZE);
    const pages = Math.ceil(matching / FOOD_PAGE_SIZE);
    const p1 = await render({ nhom: 'hai-san' });
    expect(p1.querySelectorAll('[data-zone-market] li')).toHaveLength(FOOD_PAGE_SIZE);
    expect(p1.querySelector('[data-zone-pager]')!.textContent).toContain(`Trang 1/${pages}`);
    expect(p1.querySelector('a[rel=next]')!.getAttribute('href')).toBe('/thuc-pham?nhom=hai-san&trang=2');
    const last = await render({ nhom: 'hai-san', trang: String(pages) });
    expect(last.querySelectorAll('[data-zone-market] li')).toHaveLength(matching - (pages - 1) * FOOD_PAGE_SIZE);
    expect(last.querySelector('a[rel=prev]')!.getAttribute('href')).toBe(pages === 2 ? '/thuc-pham?nhom=hai-san' : `/thuc-pham?nhom=hai-san&trang=${pages - 1}`);
    expect(chips(p1).find((a) => a.getAttribute('aria-current') === 'true')!.textContent).toContain('Hải sản');
    const meta = await generateMetadata({ searchParams: Promise.resolve({ nhom: 'hai-san' }) });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toEqual({ canonical: '/thuc-pham' });
    expect(String(meta.title)).toContain('Hải sản');
  });

  it('nhóm lạ trong URL bị bỏ: như không lọc', async () => {
    serve(793);
    const doc = await render({ nhom: "x' OR 1=1" });
    expect(doc.querySelector('[data-zone-pager]')!.textContent).toContain('Trang 1/17');
    expect((await generateMetadata({ searchParams: Promise.resolve({ nhom: 'khong-co' }) })).robots).toBeUndefined();
  });

  it('nhóm trống: câu riêng cho trang lọc, bộ lọc vẫn hiện để đổi nhóm', async () => {
    serve(0);
    const doc = await render({ nhom: 'trai-cay' });
    expect(doc.body.textContent).toContain(fillWebCopy('foodZone.emptyFiltered'));
    expect(chips(doc).length).toBeGreaterThan(3);
  });

  it('?q= từ "Xem tất cả": kết quả tìm trong khu thay lưới, máy chủ không đọc danh mục, không lập chỉ mục', async () => {
    serve(793);
    const doc = await render({ q: ' thịt bò ' });
    const box = doc.querySelector<HTMLElement>('[data-search-results]')!;
    expect({ ...box.dataset }).toMatchObject({ q: 'thịt bò', storefront: 'an-ngon', base: '/thuc-pham', zone: 'food' });
    expect(doc.querySelector('[data-zone-market]')).toBeNull();
    expect(doc.querySelector('[data-testid=food-filters]')).toBeNull();
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(mocks.http).not.toHaveBeenCalled();
    const meta = await generateMetadata({ searchParams: Promise.resolve({ q: 'thịt bò' }) });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toEqual({ canonical: '/thuc-pham' });
  });

  it('?q= quá ngắn bị bỏ: trang khu như thường', async () => {
    serve(5);
    const doc = await render({ q: 'a' });
    expect(doc.querySelector('[data-search-results]')).toBeNull();
    expect(doc.querySelectorAll('[data-zone-market] li')).toHaveLength(5);
  });
});
