import { afterEach, describe, expect, it, vi } from 'vitest';
import { getFooterBrands } from './api';
import { FOOTER_BRAND_MAX, footerBrandHref, pickFooterBrands } from './footer-brands';

afterEach(() => vi.unstubAllGlobals());

describe('pickFooterBrands', () => {
  it('bỏ thương hiệu chưa có trang, hết món hoặc trùng slug; nhiều món đứng trước, cùng số món thì theo tên', () => {
    expect(
      pickFooterBrands([
        { brand: 'Visante', count: 4, slug: 'visante' },
        { brand: 'Ánh Dương', count: 4, slug: 'anh-duong' },
        { brand: 'Chưa công khai', count: 40 },
        { brand: 'Trống slug', count: 5, slug: '  ' },
        { brand: 'Hết hàng', count: 0, slug: 'het-hang' },
        { brand: 'Sokfram', count: 2, slug: 'sokfarm' },
        { brand: 'Sokfarm', count: 7, slug: 'sokfarm' },
        { brand: 'Pineboo', count: 9, slug: 'pineboo' },
      ]),
    ).toEqual([
      { name: 'Pineboo', slug: 'pineboo' },
      { name: 'Ánh Dương', slug: 'anh-duong' },
      { name: 'Visante', slug: 'visante' },
      { name: 'Sokfram', slug: 'sokfarm' },
    ]);
  });

  it(`tối đa ${FOOTER_BRAND_MAX} link (trần DOM trang chủ), giữ các thương hiệu nhiều món nhất`, () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ brand: `B${i}`, count: i + 1, slug: `b${i}` }));
    const picked = pickFooterBrands(many);
    expect(picked).toHaveLength(FOOTER_BRAND_MAX);
    expect(picked[0]).toEqual({ name: 'B29', slug: 'b29' });
    expect(picked.at(-1)).toEqual({ name: `B${30 - FOOTER_BRAND_MAX}`, slug: `b${30 - FOOTER_BRAND_MAX}` });
  });

  it('href mã hoá slug như sitemap', () => {
    expect(footerBrandHref('le plateau')).toBe('/brand/le%20plateau');
  });
});

describe('getFooterBrands', () => {
  it('200 → danh sách; làm mới 3600 giây như cấu hình công khai của chân trang', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify([{ brand: 'Pineboo', count: 9, slug: 'pineboo' }]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(getFooterBrands()).resolves.toEqual([{ brand: 'Pineboo', count: 9, slug: 'pineboo' }]);
    expect(fetchMock.mock.calls[0]![0]).toMatch(/\/brands$/);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ next: { revalidate: 3600 } });
  });

  it('API lỗi, mất kết nối hay trả sai dạng → rỗng, không ném (chân trang nằm trên mọi trang)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })));
    await expect(getFooterBrands()).resolves.toEqual([]);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(getFooterBrands()).resolves.toEqual([]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"data":[]}', { status: 200 })));
    await expect(getFooterBrands()).resolves.toEqual([]);
  });
});
