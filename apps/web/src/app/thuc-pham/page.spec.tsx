// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getFoodZonePage: vi.fn(), getStorefront: vi.fn(), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));
vi.mock('@/lib/api', () => ({ getFoodZonePage: mocks.getFoodZonePage, getStorefront: mocks.getStorefront }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/components/mini/product-card', () => ({ PRIORITY_CARDS: 4, ProductCard: ({ note }: { note?: string }) => <b data-partner-badge="">{note}</b> }));

import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import FoodZonePage, { generateMetadata } from './page';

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

  it('?nhom=hai-san: chỉ món hải sản, noindex + canonical về /thuc-pham; nhóm lạ bị bỏ', async () => {
    mocks.getFoodZonePage.mockResolvedValue(ZONE);
    const named = (id: string, name: string) => ({ id: `i${id}`, product: { id, slug: id, name, basePrice: 10000, inStock: true } });
    mocks.getStorefront.mockResolvedValue({ collections: [{ id: 'c', title: 'A', items: [named('a', 'Cá hồi 300g'), named('b', 'Cà chua 500g'), named('c', 'Tôm sú 500g')] }] });
    const doc = (el: unknown) => new DOMParser().parseFromString(renderToStaticMarkup(el as never), 'text/html');
    const filtered = doc(await FoodZonePage({ searchParams: Promise.resolve({ nhom: 'hai-san' }) }));
    expect(filtered.querySelectorAll('[data-zone-market] li')).toHaveLength(2);
    expect(filtered.querySelector('[data-testid="food-filters"] [aria-current="true"]')!.textContent).toContain('Hải sản');
    const unknown = doc(await FoodZonePage({ searchParams: Promise.resolve({ nhom: "x' OR 1=1" }) }));
    expect(unknown.querySelectorAll('[data-zone-market] li')).toHaveLength(3);
    const meta = await generateMetadata({ searchParams: Promise.resolve({ nhom: 'hai-san' }) });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toEqual({ canonical: '/thuc-pham' });
    expect(String(meta.title)).toContain('Hải sản');
    expect((await generateMetadata({ searchParams: Promise.resolve({}) })).robots).toBeUndefined();
  });
});
