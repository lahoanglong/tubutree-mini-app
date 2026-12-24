import { describe, expect, it } from 'vitest';
import { CHODELI_CLEANING, CHODELI_FOOD, CHODELI_SUPPLIES } from './commerce/chodeli-goods.fixture';
import { flowerOccasionTags } from '@tubutree/shared-types';
import {
  collectionPageJsonLd, isFoodZoneLdItem, flowerFilterHref, flowerFilterLabel, flowerFilterQuery, foodFilterHref, foodFilterQuery, isFiltered, parseFlowerFilter, parseFoodFilter,
} from './zone-filters';

describe('parseFlowerFilter / parseFoodFilter', () => {
  it('chỉ nhận khoá trong danh sách trắng; giá trị lạ, mảng, thiếu → null', () => {
    expect(parseFlowerFilter({ dip: 'sinh-nhat', gia: 'duoi-500k' })).toEqual({ occasion: 'sinh-nhat', band: 'duoi-500k', kind: null });
    expect(parseFlowerFilter({ dip: ['tet', 'x'], gia: 'x; DROP' })).toEqual({ occasion: 'tet', band: null, kind: null });
    expect(parseFlowerFilter({ loai: 'gio-hoa' })).toEqual({ occasion: null, band: null, kind: 'gio-hoa' });
    expect(parseFlowerFilter({ loai: 'nuoc-hoa' }).kind).toBeNull();
    expect(parseFlowerFilter({ dip: '__proto__' })).toEqual({ occasion: null, band: null, kind: null });
    expect(parseFlowerFilter(undefined)).toEqual({ occasion: null, band: null, kind: null });
    expect(parseFoodFilter({ nhom: 'hai-san' })).toEqual({ group: 'hai-san' });
    expect(parseFoodFilter({ nhom: 'thit-ca' })).toEqual({ group: null });
    expect(parseFoodFilter({ nhom: 'rau' })).toEqual({ group: null });
  });
});

describe('flowerFilterQuery', () => {
  it('không lọc: {} (cuộc gọi API giữ nguyên)', () => expect(flowerFilterQuery({ occasion: null, band: null, kind: null })).toEqual({}));
  it('dịp → tags: thẻ dip-* kèm bộ sưu tập nguồn thật; không bao giờ là chữ khách gõ', () => {
    expect(flowerFilterQuery({ occasion: 'khai-truong', band: null, kind: null })).toEqual({ tags: 'dip-khai-truong,ke-hoa-chuc-mung,hoa-su-kien' });
    expect(flowerFilterQuery({ occasion: 'chia-buon', band: null, kind: null })).toEqual({ tags: 'dip-chia-buon,ke-hoa-chia-buon' });
  });
  it('ba dải giá: biên 500.000 và 1.000.000 thuộc dải giữa, không chồng nhau', () => {
    expect(flowerFilterQuery({ occasion: null, band: 'duoi-500k', kind: null })).toEqual({ maxPrice: 499_999 });
    expect(flowerFilterQuery({ occasion: null, band: '500k-1tr', kind: null })).toEqual({ minPrice: 500_000, maxPrice: 1_000_000 });
    expect(flowerFilterQuery({ occasion: null, band: 'tren-1tr', kind: null })).toEqual({ minPrice: 1_000_001 });
  });
  it('kết hợp dịp + giá', () => expect(flowerFilterQuery({ occasion: 'tet', band: 'tren-1tr', kind: null })).toEqual({ tags: 'dip-tet', minPrice: 1_000_001 }));
  it('dịp Noel lọc theo thẻ dip-noel', () => expect(flowerFilterQuery({ occasion: 'noel', band: null, kind: null })).toEqual({ tags: 'dip-noel' }));
});

describe('thực phẩm', () => {
  it('nhóm lọc trên danh sách đã tải: không thêm tham số API', () => {
    expect(foodFilterQuery({ group: 'rau-cu' })).toEqual({});
    expect(foodFilterQuery({ group: null })).toEqual({});
  });
});

describe('href / nhãn', () => {
  it('đường dẫn gọn, bỏ khoá rỗng', () => {
    expect(flowerFilterHref('/hoa-tuoi', { occasion: null, band: null, kind: null })).toBe('/hoa-tuoi');
    expect(flowerFilterHref('/hoa-tuoi', { occasion: 'tet', band: '500k-1tr', kind: null })).toBe('/hoa-tuoi?dip=tet&gia=500k-1tr');
    expect(foodFilterHref('/thuc-pham', { group: 'trai-cay' })).toBe('/thuc-pham?nhom=trai-cay')
    expect(flowerFilterHref('/hoa-tuoi', { occasion: null, band: null, kind: 'lan-ho-diep' })).toBe('/hoa-tuoi?loai=lan-ho-diep');
    expect(isFiltered({ occasion: null, band: null, kind: null })).toBe(false);
    expect(isFiltered({ group: 'rau-cu' })).toBe(true);
  });
  it('nhãn lọc', () => expect(flowerFilterLabel({ occasion: 'sinh-nhat', band: 'duoi-500k', kind: null })).toBe('Sinh nhật · Dưới 500k'));
  it('nhãn lọc có hình thức đứng đầu', () => expect(flowerFilterLabel({ occasion: 'tet', band: null, kind: 'gio-hoa' })).toBe('Giỏ hoa · Tết'));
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

describe('collectionPageJsonLd: vệt breadcrumb và trần riêng', () => {
  const many = Array.from({ length: 50 }, (_, i) => ({ slug: `s${i}`, name: `n${i}` }));
  const base = { siteUrl: 'https://x.vn', path: '/p', name: 'n', description: 'd', products: many };
  it('có `crumbs`: thêm BreadcrumbList URL tuyệt đối, CollectionPage trỏ tới nó', () => {
    const g = (collectionPageJsonLd({ ...base, crumbs: [{ name: 'Trang chủ', path: '/' }, { name: 'n', path: '/p' }] }) as { '@graph': Record<string, unknown>[] })['@graph'];
    expect(g.map((n) => n['@type'])).toEqual(['CollectionPage', 'ItemList', 'BreadcrumbList']);
    expect(g[0]!.breadcrumb).toEqual({ '@id': g[2]!['@id'] });
    expect(g[2]!.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Trang chủ', item: 'https://x.vn/' },
      { '@type': 'ListItem', position: 2, name: 'n', item: 'https://x.vn/p' },
    ]);
  });
  it('không `crumbs`: khu Hoa giữ nguyên, không khai breadcrumb; `maxItems` nâng trần', () => {
    expect(JSON.stringify(collectionPageJsonLd(base))).not.toMatch(/breadcrumb/i);
    const g = (collectionPageJsonLd({ ...base, maxItems: 48 }) as { '@graph': { numberOfItems?: number }[] })['@graph'];
    expect(g[1]!.numberOfItems).toBe(48);
  });
});

describe('isFoodZoneLdItem: món được khai trong ItemList của khu Thực phẩm', () => {
  it.each([...CHODELI_CLEANING, ...CHODELI_SUPPLIES])('tẩy rửa, vật dụng: bỏ %s', (n) => expect(isFoodZoneLdItem(n)).toBe(false));
  it.each(['Bia Tiger (Nâu) 330ml, 24 lon/thùng (Thùng)', 'Bia Heineken 0.0 250ml', 'Strongbow Lon Mix 3 mùi 330ml', 'Rượu vang đỏ Đà Lạt', 'RƯỢU nếp', 'Soju Jinro', 'Vang Đà Lạt 750ml', 'Bia Việt'.normalize('NFD')])('đồ có cồn: bỏ %s', (n) => expect(isFoodZoneLdItem(n)).toBe(false));
  it.each([...CHODELI_FOOD, 'Chanh vàng (kg)', 'Bìa đậu hũ', 'Coca Chai 390ml', 'Men rượu 100g', 'Trà C2 (Chanh) 355ml'])('đồ ăn, nước ngọt: giữ %s', (n) => expect(isFoodZoneLdItem(n)).toBe(true));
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
