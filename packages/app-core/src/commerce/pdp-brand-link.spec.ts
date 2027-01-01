import { describe, expect, it } from 'vitest';
import { pdpBrandLink, type BrandLinkProduct } from './pdp-brand-link';

const ON = { foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'food', slug: 'cho-deli' }], flowerZoneEnabled: true };
const LIST = '/danh-sach?brand=A%26B+c%20d';
const p = (slug: string, brand: string, sku: string | null = 'X-1', subscribeProgram?: BrandLinkProduct['subscribeProgram']): BrandLinkProduct => ({ slug, brand, variations: [{ sku }], subscribeProgram });
const both = (item: BrandLinkProduct, config: Parameters<typeof pdpBrandLink>[1]) => (['web', 'miniapp'] as const).map((platform) => pdpBrandLink(item, config, platform, LIST));

const FOOD: [string, BrandLinkProduct][] = [
  ['slug cdl-', p('cdl-tom-su', 'Chợ Deli')],
  ['SKU CDL-', p('tom-su', 'Chợ Deli', 'CDL-MH-abc')],
  ['nhãn Chodeli, không phân loại', { slug: 'tom-su', brand: 'Chodeli', variations: [] }],
  ['đối tác tự đăng, chỉ API biết', p('rau-muong-a1b2', 'Vườn Nhà', 'MCH-1', 'food')],
];
const FLOWER: [string, BrandLinkProduct][] = [
  ['slug lveb-', p('lveb-bo-hong', 'La Vie Est Belle')],
  ['đối tác tự đăng, chỉ API biết', p('bo-cuc-a1b2', 'Tiệm Cúc', 'MCH-2', 'flower')],
];

describe('pdpBrandLink', () => {
  it.each(FOOD)('Thực phẩm mở (%s): web về trang khu, Mini về gian hàng khu', (_ten, item) => {
    expect(both(item, ON)).toEqual(['/thuc-pham', '/s/cho-deli']);
  });

  it.each(FLOWER)('Hoa mở (%s): web về trang khu, Mini về gian hàng hoa', (_ten, item) => {
    expect(both(item, ON)).toEqual(['/hoa-tuoi', '/s/la-vie-est-belle']);
  });

  it.each(FOOD)('Thực phẩm đóng (%s): không có đích, dù khu Hoa còn mở', (_ten, item) => {
    for (const config of [undefined, null, {}, { ...ON, foodZone: undefined }, { ...ON, zoneCards: undefined }]) expect(both(item, config)).toEqual([null, null]);
  });

  it.each(FLOWER)('Hoa đóng (%s): không có đích, dù khu Thực phẩm còn mở', (_ten, item) => {
    for (const config of [undefined, null, {}, { ...ON, flowerZoneEnabled: undefined }]) expect(both(item, config)).toEqual([null, null]);
  });

  it('thương hiệu đã có trang: web và Mini cùng vào thẳng trang đó; hàng của khu vẫn theo khu', () => {
    expect(both({ ...p('nuoc-rua-chen', 'Fuwa3e'), brandSlug: 'fuwa3e' }, ON)).toEqual(['/brand/fuwa3e', '/brand/fuwa3e']);
    expect(both({ ...p('cdl-tom-su', 'Chợ Deli'), brandSlug: 'cho-deli' }, ON)).toEqual(['/thuc-pham', '/s/cho-deli']);
  });

  it('hàng khác giữ nguyên đích từng ký tự, không phụ thuộc cờ khu', () => {
    for (const config of [undefined, {}, ON]) expect(both(p('nuoc-giat', 'Tubu Tree', null), config)).toEqual([LIST, LIST]);
  });
});
