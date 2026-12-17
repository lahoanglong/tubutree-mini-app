import { describe, expect, it } from 'vitest';
import { flowerOccasionTags } from '@tubutree/shared-types';
import {
  collectionPageJsonLd, flowerFilterHref, flowerFilterLabel, flowerFilterQuery, foodFilterHref, foodFilterQuery, isFiltered, parseFlowerFilter, parseFoodFilter,
} from './zone-filters';

describe('parseFlowerFilter / parseFoodFilter', () => {
  it('chỉ nhận khoá trong danh sách trắng; giá trị lạ, mảng, thiếu → null', () => {
    expect(parseFlowerFilter({ dip: 'sinh-nhat', gia: 'duoi-500k' })).toEqual({ occasion: 'sinh-nhat', band: 'duoi-500k' });
    expect(parseFlowerFilter({ dip: ['tet', 'x'], gia: 'x; DROP' })).toEqual({ occasion: 'tet', band: null });
    expect(parseFlowerFilter({ dip: '__proto__' })).toEqual({ occasion: null, band: null });
    expect(parseFlowerFilter(undefined)).toEqual({ occasion: null, band: null });
    expect(parseFoodFilter({ nhom: 'thit-ca' })).toEqual({ group: 'thit-ca' });
    expect(parseFoodFilter({ nhom: 'rau' })).toEqual({ group: null });
  });
});

describe('flowerFilterQuery', () => {
  it('không lọc: {} (cuộc gọi API giữ nguyên)', () => expect(flowerFilterQuery({ occasion: null, band: null })).toEqual({}));
  it('dịp → q là thẻ dip-*; không bao giờ là chữ khách gõ', () => expect(flowerFilterQuery({ occasion: 'khai-truong', band: null })).toEqual({ q: 'dip-khai-truong' }));
  it('ba dải giá: biên 500.000 và 1.000.000 thuộc dải giữa, không chồng nhau', () => {
    expect(flowerFilterQuery({ occasion: null, band: 'duoi-500k' })).toEqual({ maxPrice: 499_999 });
    expect(flowerFilterQuery({ occasion: null, band: '500k-1tr' })).toEqual({ minPrice: 500_000, maxPrice: 1_000_000 });
    expect(flowerFilterQuery({ occasion: null, band: 'tren-1tr' })).toEqual({ minPrice: 1_000_001 });
  });
  it('dịp Noel lọc theo thẻ dip-noel', () => expect(flowerFilterQuery({ occasion: 'noel', band: null })).toEqual({ q: 'dip-noel' }));
  it('kết hợp dịp + giá', () => expect(flowerFilterQuery({ occasion: 'tet', band: 'tren-1tr' })).toEqual({ q: 'dip-tet', minPrice: 1_000_001 }));
});

describe('thực phẩm', () => {
  it('nhóm → q là thẻ nhom-*; không nhóm → {}', () => {
    expect(foodFilterQuery({ group: 'rau-cu' })).toEqual({ q: 'nhom-rau-cu' });
    expect(foodFilterQuery({ group: null })).toEqual({});
  });
});

describe('href / nhãn', () => {
  it('đường dẫn gọn, bỏ khoá rỗng', () => {
    expect(flowerFilterHref('/hoa-tuoi', { occasion: null, band: null })).toBe('/hoa-tuoi');
    expect(flowerFilterHref('/hoa-tuoi', { occasion: 'tet', band: '500k-1tr' })).toBe('/hoa-tuoi?dip=tet&gia=500k-1tr');
    expect(foodFilterHref('/thuc-pham', { group: 'do-kho' })).toBe('/thuc-pham?nhom=do-kho');
    expect(isFiltered({ occasion: null, band: null })).toBe(false);
    expect(isFiltered({ group: 'rau-cu' })).toBe(true);
  });
  it('nhãn lọc', () => expect(flowerFilterLabel({ occasion: 'sinh-nhat', band: 'duoi-500k' })).toBe('Sinh nhật · Dưới 500k'));
});

describe('collectionPageJsonLd', () => {
  const P = [{ slug: 'a', name: 'Hoa A', thumbnail: 'https://cdn.x/a.jpg' }, { slug: 'a', name: 'Trùng' }, { slug: 'b', name: 'Hoa B', thumbnail: 'data:image/png;base64,xx' }];
  it('CollectionPage + ItemList, bỏ trùng slug, chỉ ảnh https, không có giá', () => {
    const ld = collectionPageJsonLd({ siteUrl: 'https://tubutree.com', path: '/hoa-tuoi', name: 'Hoa', description: 'd', products: P }) as { '@graph': Record<string, unknown>[] };
    const [page, list] = ld['@graph'] as [Record<string, unknown>, { itemListElement: Record<string, unknown>[]; numberOfItems: number }];
    expect(page).toMatchObject({ '@type': 'CollectionPage', url: 'https://tubutree.com/hoa-tuoi' });
    expect(list.numberOfItems).toBe(2);
    expect(list.itemListElement[0]).toMatchObject({ position: 1, url: 'https://tubutree.com/san-pham/a', image: 'https://cdn.x/a.jpg' });
    expect(list.itemListElement[1]).not.toHaveProperty('image');
    expect(JSON.stringify(ld)).not.toMatch(/price|offers/i);
  });
  it('không sản phẩm: chỉ CollectionPage, không ItemList rỗng', () => {
    const ld = collectionPageJsonLd({ siteUrl: 'https://tubutree.com', path: '/hoa-tuoi', name: 'Hoa', description: 'd', products: [] }) as { '@graph': unknown[] };
    expect(ld['@graph']).toHaveLength(1);
  });
  it('trần 30 món', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ slug: `s${i}`, name: `n${i}` }));
    const ld = collectionPageJsonLd({ siteUrl: 'https://x.vn', path: '/p', name: 'n', description: 'd', products: many }) as { '@graph': { numberOfItems?: number }[] };
    expect(ld['@graph'][1]!.numberOfItems).toBe(30);
  });
});

describe('flowerOccasionTags (importer)', () => {
  it('dịp từ bộ sưu tập → thẻ dip-*; Tết nhận theo tên sản phẩm', () => {
    expect(flowerOccasionTags(['Chúc mừng', 'Khai trương'], 'Kệ hoa')).toEqual(['dip-khai-truong']);
    expect(flowerOccasionTags(['Sinh nhật'], 'Bó hoa Tết Đoàn Viên')).toEqual(['dip-sinh-nhat', 'dip-tet']);
    expect(flowerOccasionTags([], 'Hoa Tet 2027')).toEqual(['dip-tet']);
    expect(flowerOccasionTags([], 'Hoa Tetra')).toEqual([]);
    expect(flowerOccasionTags([], 'Kệ chia buồn')).toEqual([]);
    expect(flowerOccasionTags(['Chia buồn'], 'Kệ')).toEqual(['dip-chia-buon']);
    expect(flowerOccasionTags([], 'Vòng thông Noel để bàn')).toEqual(['dip-noel']);
    expect(flowerOccasionTags([], 'Hoa Giáng Sinh 2026')).toEqual(['dip-noel']);
    expect(flowerOccasionTags([], 'Hoa Noelle')).toEqual([]);
  });
});
