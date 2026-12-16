// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getFoodZonePage: vi.fn(), getStorefront: vi.fn(), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));
vi.mock('@/lib/api', () => ({ getFoodZonePage: mocks.getFoodZonePage, getStorefront: mocks.getStorefront }));
vi.mock('next/link', () => ({ default: ({ href, rel, children }: { href: string; rel?: string; children: unknown }) => <a href={href} rel={rel}>{children as never}</a> }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/components/mini/product-card', () => ({ PRIORITY_CARDS: 4, ProductCard: ({ note }: { note?: string }) => <b data-partner-badge="">{note}</b> }));

import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import FoodZonePage, { FOOD_PAGE_SIZE, generateMetadata, parsePage } from './page';

const ZONE = { slug: 'an-ngon', badge: 'Giao bởi Chợ Deli', cutoff: null };
const item = (id: string, inStock = true) => ({ id: `i${id}`, product: { id, slug: id, name: `Món ${id} 500g`, basePrice: 10000, inStock } });

describe('/thuc-pham', () => {
  beforeEach(() => vi.clearAllMocks());

  it('cờ tắt (không có foodZone): 404 và không đọc gian hàng', async () => {
    mocks.getFoodZonePage.mockResolvedValue(null);
    await expect(FoodZonePage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.getStorefront).not.toHaveBeenCalled();
    expect(await generateMetadata()).toEqual({ robots: { index: false, follow: false } });
  });

  it('gian hàng không đọc được: 404', async () => {
    mocks.getFoodZonePage.mockResolvedValue(ZONE);
    mocks.getStorefront.mockResolvedValue(null);
    await expect(FoodZonePage()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('cờ bật: dựng trang, mỗi món một thẻ (dedupe, bỏ món hết hàng), có nhãn đối tác', async () => {
    mocks.getFoodZonePage.mockResolvedValue(ZONE);
    mocks.getStorefront.mockResolvedValue({ collections: [{ id: 'c1', title: 'A', items: [item('a'), item('b', false)] }, { id: 'c2', title: 'B', items: [item('a'), item('c')] }] });
    const container = new DOMParser().parseFromString(renderToStaticMarkup(await FoodZonePage()), 'text/html');
    expect(container.querySelectorAll('[data-zone-market] li')).toHaveLength(2);
    expect(container.querySelectorAll('[data-partner-badge]')).toHaveLength(3);
    expect((await generateMetadata()).alternates).toEqual({ canonical: '/thuc-pham' });
    const meta = await generateMetadata();
    expect(meta.title).toBe(fillWebCopy('foodZone.metaTitle'));
    expect(meta.description).toBe(fillWebCopy('foodZone.metaDescription'));
    expect(`${String(meta.title)} ${String(meta.description)}`).not.toMatch(/tươi|chọn lọc|đóng gói/iu);
  });

  it('hàng trăm món: mỗi trang 48 thẻ, có phân trang; trang cuối lẻ; ?trang lạ về trang 1, quá số trang kẹp ở trang cuối', async () => {
    mocks.getFoodZonePage.mockResolvedValue(ZONE);
    const many = Array.from({ length: 793 }, (_, i) => item(String(i)));
    mocks.getStorefront.mockResolvedValue({ collections: [{ id: 'c1', title: 'A', items: many }] });
    const render = async (trang?: string) => new DOMParser().parseFromString(renderToStaticMarkup(await FoodZonePage({ searchParams: Promise.resolve(trang === undefined ? {} : { trang }) })), 'text/html');
    const first = await render();
    expect(first.querySelectorAll('[data-zone-market] li')).toHaveLength(FOOD_PAGE_SIZE);
    expect(first.querySelector('[data-zone-pager]')!.textContent).toContain('Trang 1/17');
    expect(first.querySelector('a[rel="next"]')!.getAttribute('href')).toBe('/thuc-pham?trang=2');
    expect(first.querySelector('a[rel="prev"]')).toBeNull();
    expect((await render('17')).querySelectorAll('[data-zone-market] li')).toHaveLength(793 - 16 * FOOD_PAGE_SIZE);
    expect((await render('999')).querySelector('[data-zone-pager]')!.textContent).toContain('Trang 17/17');
    expect((await render('abc')).querySelector('[data-zone-pager]')!.textContent).toContain('Trang 1/17');
    expect((await render('2')).querySelector('a[rel="prev"]')!.getAttribute('href')).toBe('/thuc-pham');
  });

  it('ít món: không phân trang; parsePage chịu đầu vào lạ', async () => {
    expect([parsePage(undefined), parsePage('0'), parsePage('-3'), parsePage('2.5'), parsePage(['4', '5']), parsePage('7')]).toEqual([1, 1, 1, 1, 4, 7]);
    mocks.getFoodZonePage.mockResolvedValue(ZONE);
    mocks.getStorefront.mockResolvedValue({ collections: [{ id: 'c1', title: 'A', items: [item('a')] }] });
    expect(new DOMParser().parseFromString(renderToStaticMarkup(await FoodZonePage()), 'text/html').querySelector('[data-zone-pager]')).toBeNull();
  });

  it('metadata trang N: canonical trỏ chính trang đó', async () => {
    mocks.getFoodZonePage.mockResolvedValue(ZONE);
    expect((await generateMetadata({ searchParams: Promise.resolve({ trang: '3' }) })).alternates).toEqual({ canonical: '/thuc-pham?trang=3' });
  });
});
