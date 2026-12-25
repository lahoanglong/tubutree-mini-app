import { describe, expect, it, vi } from 'vitest';
import type { BrandCount, ProductCard } from '@tubutree/app-core/api/catalog';
import type { HttpClient } from '@tubutree/app-core/http';
import { BRAND_RAIL_MAX, BRAND_RAILS_MAX, brandRailItems, loadHomeBrandRails, pickHomeBrands } from './home-brands';

const row = (brand: string, slug: string | null, count = 5): BrandCount => ({ brand, slug, count });
const card = (id: string, over: Partial<ProductCard> = {}): ProductCard => ({
  id, slug: id, brand: 'B', name: id, thumbnail: `https://img.test/${id}.webp`, basePrice: 50_000, salePrice: null, isFeatured: false, inStock: true, ...over,
});
const slugs = (items: readonly { slug: string }[]) => items.map((p) => p.slug);

describe('pickHomeBrands', () => {
  it('xếp theo thứ tự chủ cửa hàng chọn, thương hiệu khác nối sau theo số món', () => {
    const rows = [row('Tubu Tree', 'tubu-tree', 12), row('Mới ít', 'moi-it', 1), row('Mới nhiều', 'moi-nhieu', 40), row('Visante', 'visante', 13), row('Sokfarm', 'sokfarm', 21), row('Fuwa3e', 'fuwa3e', 52)];
    expect(slugs(pickHomeBrands(rows))).toEqual(['fuwa3e', 'sokfarm', 'visante', 'tubu-tree', 'moi-nhieu', 'moi-it']);
  });

  it('bỏ thương hiệu chưa có trang, không còn món, trùng slug; có trần số dải', () => {
    expect(pickHomeBrands([row('FUSE Lab', null), row('Hết', 'het', 0), row('Hector', 'hector'), row('HECTOR', 'hector')])).toEqual([{ name: 'Hector', slug: 'hector' }]);
    expect(pickHomeBrands(Array.from({ length: 30 }, (_, i) => row(`N${i}`, `n${i}`)))).toHaveLength(BRAND_RAILS_MAX);
    expect(pickHomeBrands(undefined)).toEqual([]);
  });
});

describe('brandRailItems', () => {
  it('chỉ giữ món còn hàng, có ảnh, có giá, đúng thứ tự bán chạy, tối đa một hàng', () => {
    const items = [card('het', { inStock: false }), card('a'), card('khong-anh', { thumbnail: null }), card('khong-gia', { basePrice: 0 }), card('b')];
    expect(slugs(brandRailItems(items, new Set()))).toEqual(['a', 'b']);
    expect(brandRailItems(Array.from({ length: 12 }, (_, i) => card(`p${i}`)), new Set())).toHaveLength(BRAND_RAIL_MAX);
  });

  it('bỏ món đang Giá sốc khi dải còn đủ món; thương hiệu ít món thì giữ để dải không trống', () => {
    const many = ['a', 'b', 'c', 'd'].map((id) => card(id));
    expect(slugs(brandRailItems(many, new Set(['a'])))).toEqual(['b', 'c', 'd']);
    expect(slugs(brandRailItems([card('a'), card('b')], new Set(['a'])))).toEqual(['a', 'b']);
  });
});

describe('loadHomeBrandRails', () => {
  const http = (byBrand: Record<string, ProductCard[] | Error>) => {
    const get = vi.fn(async (_path: string, o: { query: { brand: string } }) => {
      const found = byBrand[o.query.brand] ?? [];
      if (found instanceof Error) throw found;
      return { data: found, meta: { page: 1, limit: 12, total: found.length } };
    });
    return { get, client: { get } as unknown as HttpClient };
  };

  it('hỏi từng thương hiệu theo lượt bán, còn hàng; thương hiệu không có món để vẽ thì không có dải', async () => {
    const h = http({ Fuwa3e: [card('f', { thumbnail: null })], Sokfarm: [card('s')], Hector: [card('h')] });
    const out = await loadHomeBrandRails(h.client, [row('Hector', 'hector'), row('Fuwa3e', 'fuwa3e'), row('Sokfarm', 'sokfarm')]);
    expect(h.get.mock.calls[0]).toEqual(['/products', { query: { brand: 'Fuwa3e', sort: 'best_seller', inStock: 'true', limit: 12 } }]);
    expect(slugs(out.brands)).toEqual(['sokfarm', 'hector']);
    expect(slugs(out.lead)).toEqual(['s']);
  });

  it('một thương hiệu lỗi tải vẫn giữ dải nhưng không đứng đầu; mọi thương hiệu lỗi thì rỗng để Trang chủ vẽ kệ chung', async () => {
    const rows = [row('Fuwa3e', 'fuwa3e'), row('Sokfarm', 'sokfarm')];
    const one = await loadHomeBrandRails(http({ Fuwa3e: new Error('503'), Sokfarm: [card('s')] }).client, rows);
    expect(slugs(one.brands)).toEqual(['sokfarm', 'fuwa3e']);
    expect(await loadHomeBrandRails(http({ Fuwa3e: new Error('503'), Sokfarm: new Error('503') }).client, rows)).toEqual({ brands: [], lead: [] });
  });
});
