// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ http: vi.fn(), getFoodZonePage: vi.fn(), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));
vi.mock('@/lib/api', () => ({ getFoodZonePage: mocks.getFoodZonePage }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: () => ({ get: mocks.http }) }));
vi.mock('next/link', () => ({ default: ({ href, rel, children }: { href: string; rel?: string; children: unknown }) => <a href={href} rel={rel}>{children as never}</a> }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/components/mini/product-card', () => ({ PRIORITY_CARDS: 4, ProductCard: ({ note }: { note?: string }) => <b data-partner-badge="">{note}</b> }));

import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import FoodZonePage, { generateMetadata } from './page';
import { FOOD_PAGE_SIZE, parsePage } from '@/lib/zone-paging';

const ZONE = { slug: 'an-ngon', badge: 'Giao bởi Chợ Deli', cutoff: null };
const prod = (id: string) => ({ id, slug: id, name: `Món ${id} 500g`, basePrice: 10000, inStock: true });
const page = (n: number, total: number, count = Math.min(FOOD_PAGE_SIZE, Math.max(0, total - (n - 1) * FOOD_PAGE_SIZE))) => ({ data: Array.from({ length: count }, (_, i) => prod(`p${n}-${i}`)), meta: { page: n, limit: FOOD_PAGE_SIZE, total } });
const render = async (sp?: Record<string, string>) => new DOMParser().parseFromString(renderToStaticMarkup(await FoodZonePage({ searchParams: Promise.resolve(sp ?? {}) })), 'text/html');
const queryOf = (call: number) => (mocks.http.mock.calls[call] as [string, { query: Record<string, unknown> }])[1].query;

describe('/thuc-pham', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.getFoodZonePage.mockResolvedValue(ZONE); });

  it('cờ tắt (không có foodZone): 404, không gọi danh sách món', async () => {
    mocks.getFoodZonePage.mockResolvedValue(null);
    await expect(FoodZonePage({})).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.http).not.toHaveBeenCalled();
    expect(await generateMetadata({})).toEqual({ robots: { index: false, follow: false } });
  });

  it('cờ bật: một lần gọi API theo gian hàng khu, còn hàng, 48/trang; mỗi món một thẻ (cộng nhãn đối tác ở đầu trang); metadata đúng chữ', async () => {
    mocks.http.mockResolvedValue(page(1, 793));
    const doc = await render();
    expect(mocks.http).toHaveBeenCalledTimes(1);
    expect(mocks.http).toHaveBeenCalledWith('/products', { query: { storefront: 'an-ngon', limit: FOOD_PAGE_SIZE, page: 1, inStock: 'true' } });
    expect(doc.querySelectorAll('[data-zone-market] li')).toHaveLength(48);
    expect(doc.querySelectorAll('[data-partner-badge]')).toHaveLength(49);
    expect(doc.querySelector('[data-zone-pager]')!.textContent).toContain('Trang 1/17');
    const meta = await generateMetadata({});
    expect(meta.alternates).toEqual({ canonical: '/thuc-pham' });
    expect(meta.title).toBe(fillWebCopy('foodZone.metaTitle'));
    expect(meta.description).toBe(fillWebCopy('foodZone.metaDescription'));
    expect(`${String(meta.title)} ${String(meta.description)}`).not.toMatch(/tươi|chọn lọc|đóng gói/iu);
  });

  it('trang N: gọi đúng page, liên kết trước/sau; trang cuối lẻ; trang quá số kẹp về trang cuối; ?trang lạ về trang 1', async () => {
    mocks.http.mockImplementation(async (_p: string, o: { query: { page: number } }) => (o.query.page > 17 ? { data: [], meta: { page: o.query.page, limit: 48, total: 793 } } : page(o.query.page, 793)));
    const mid = await render({ trang: '2' });
    expect(mid.querySelector('a[rel="prev"]')!.getAttribute('href')).toBe('/thuc-pham');
    expect(mid.querySelector('a[rel="next"]')!.getAttribute('href')).toBe('/thuc-pham?trang=3');
    expect((await render({ trang: '17' })).querySelectorAll('[data-zone-market] li')).toHaveLength(793 - 16 * 48);
    mocks.http.mockClear();
    const clamped = await render({ trang: '999' });
    expect(queryOf(1).page).toBe(17);
    expect(clamped.querySelector('[data-zone-pager]')!.textContent).toContain('Trang 17/17');
    mocks.http.mockClear();
    await render({ trang: '999999' });
    expect(queryOf(0).page).toBe(1000);
    expect((await render({ trang: 'abc' })).querySelector('[data-zone-pager]')!.textContent).toContain('Trang 1/17');
    expect((await generateMetadata({ searchParams: Promise.resolve({ trang: '3' }) })).alternates).toEqual({ canonical: '/thuc-pham?trang=3' });
  });

  it('ít món: không phân trang; parsePage chịu đầu vào lạ; API lỗi: vẫn dựng trang rỗng, không 500', async () => {
    expect([parsePage(undefined), parsePage('0'), parsePage('-3'), parsePage('2.5'), parsePage(['4', '5']), parsePage('7')]).toEqual([1, 1, 1, 1, 4, 7]);
    mocks.http.mockResolvedValue(page(1, 5));
    expect((await render()).querySelector('[data-zone-pager]')).toBeNull();
    mocks.http.mockRejectedValue(new Error('down'));
    const doc = await render();
    expect(doc.querySelectorAll('[data-zone-market] li')).toHaveLength(0);
    expect(doc.body.textContent).toContain(fillWebCopy('foodZone.empty'));
  });

  it('lọc nhóm (?nhom=): API lọc theo thẻ; phân trang giữ nhóm; chip hiện; trang lọc noindex, canonical gốc', async () => {
    mocks.http.mockResolvedValue(page(2, 150));
    const doc = await render({ nhom: 'rau-cu', trang: '2' });
    expect(mocks.http).toHaveBeenCalledWith('/products', { query: { storefront: 'an-ngon', limit: FOOD_PAGE_SIZE, page: 2, inStock: 'true', tags: 'veggie,fruit' } });
    expect(doc.querySelector('a[rel=prev]')?.getAttribute('href')).toBe('/thuc-pham?nhom=rau-cu');
    expect(doc.querySelector('a[rel=next]')?.getAttribute('href')).toBe('/thuc-pham?nhom=rau-cu&trang=3');
    const links = [...doc.querySelectorAll('[data-testid=food-filters] a')];
    expect(links.filter((a) => a.getAttribute('href') === '/thuc-pham').map((a) => a.textContent)).toEqual(['Rau củ quả', 'Bỏ lọc']);
    expect(links.map((a) => a.getAttribute('href'))).toContain('/thuc-pham?nhom=thit-ca');
    const meta = await generateMetadata({ searchParams: Promise.resolve({ nhom: 'rau-cu' }) });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toEqual({ canonical: '/thuc-pham' });
  });

  it('nhóm lạ trong URL bị bỏ (không có tags trong truy vấn)', async () => {
    mocks.http.mockResolvedValue(page(1, 10));
    await render({ nhom: 'khong-co' });
    expect(queryOf(0)).not.toHaveProperty('tags');
  });

  it('nhóm trống: câu riêng cho trang lọc, bộ lọc vẫn hiện để đổi nhóm', async () => {
    mocks.http.mockResolvedValue(page(1, 0));
    const doc = await render({ nhom: 'do-uong' });
    expect(doc.body.textContent).toContain(fillWebCopy('foodZone.emptyFiltered'));
    expect(doc.querySelectorAll('[data-testid=food-filters] li a').length).toBeGreaterThan(3);
  });
});
