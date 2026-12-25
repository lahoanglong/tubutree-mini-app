import { describe, expect, it } from 'vitest';
import type { ProductDetail } from '../api';
import type { FlashItem } from '../flash-price';
import { jsonLdScript } from '../product-seo';
import { pdpJsonLd } from './pdp-structured-data';
import { checkProductJsonLd } from './rich-results-check';

const URL = 'https://app.tubutree.com/san-pham/dau-goi';
const NOW = Date.parse('2026-12-04T05:00:00Z');
const ONE = { id: 'v1', sku: 'DG-250', name: '250ml', retailPrice: 200000, salePrice: 150000, stock: 5 };
const BASE: ProductDetail = {
  id: 'p1', slug: 'dau-goi', brand: 'Xanh Việt', name: 'Dầu gội bồ kết', shortDesc: 'Sạch dịu nhẹ', description: '<p>Mô tả dài.</p><h3>Cách dùng</h3><p>Thoa lên tóc ướt.</p>',
  images: ['https://res.cloudinary.com/x/a.jpg'], thumbnail: 'https://res.cloudinary.com/x/t.jpg', basePrice: 200000, salePrice: 150000, certifications: [], variations: [ONE],
};
const flash = (variationId: string, flashPrice: number): FlashItem => ({ itemId: `f-${variationId}`, variationId, productSlug: 'dau-goi', flashPrice, retailPrice: 200000, soldCount: 1, quota: 10, endAt: '2026-12-04T14:30:00Z' });
const policy = { returnWindowDays: 7, shipping: { freeThreshold: 300000, flatFee: 30000 } };
const render = (p: ProductDetail & { appRating?: { average: number; count: number } }, o: { flash?: FlashItem[]; withPolicy?: boolean } = {}) =>
  pdpJsonLd({ product: p, url: URL, policy: o.withPolicy === false ? undefined : policy, flash: o.flash, now: NOW, categoryTrail: [{ id: 'c1', name: 'Chăm sóc tóc' }] });

const CASES: [string, ProductDetail & { appRating?: { average: number; count: number } }, { flash?: FlashItem[]; withPolicy?: boolean }?][] = [
  ['một phân loại, còn hàng, có chính sách', BASE],
  ['không ảnh, không chính sách', { ...BASE, images: [], thumbnail: null }, { withPolicy: false }],
  ['hết hàng', { ...BASE, variations: [{ ...ONE, stock: 0 }] }],
  ['nhiều phân loại (một hết hàng)', { ...BASE, variations: [{ ...ONE, stock: 0 }, { id: 'v2', sku: 'DG-500', name: '500ml', retailPrice: 300000, salePrice: null, stock: 4 }] }],
  ['Giờ vàng đang chạy', BASE, { flash: [flash('v1', 99000)] }],
  ['Giờ vàng trên một trong hai phân loại', { ...BASE, variations: [ONE, { id: 'v2', sku: 'DG-500', name: '500ml', retailPrice: 300000, salePrice: null, stock: 4 }] }, { flash: [flash('v2', 250000)] }],
  ['có đánh giá trong app', { ...BASE, ratingAvg: 4.6, reviewCount: 12, appRating: { average: 4.6, count: 12 } }],
  ['chỉ có đánh giá sàn (ratingAvg cao, appRating trống)', { ...BASE, ratingAvg: 5, reviewCount: 40, appRating: { average: 0, count: 0 } }],
  ['đánh giá sàn nhiều, đánh giá app ít (đã có nhãn Đã mua theo đơn sàn, W200)', { ...BASE, ratingAvg: 4.9, reviewCount: 40, appRating: { average: 4, count: 2 } }],
  ['mô tả rỗng, tên có ký tự đặc biệt', { ...BASE, description: '', shortDesc: '', name: 'Xà phòng "Bồ kết" <b>&</b> 100g' }],
  ['gian hàng đối tác tạm nghỉ', { ...BASE, fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED' } as ProductDetail['fulfiller'] }],
];

describe('JSON-LD trang sản phẩm đạt kiểm Rich Results cục bộ (W204)', () => {
  it.each(CASES)('%s: không lỗi', (_name, product, opts) => {
    expect(checkProductJsonLd(render(product, opts), URL)).toEqual([]);
  });

  it('mọi khối nhúng được vào <script> không đóng được thẻ và đọc lại đúng JSON', () => {
    for (const [, product, opts] of CASES) {
      for (const block of render(product, opts)) {
        const script = jsonLdScript(block);
        expect(script).not.toContain('</script');
        expect(script).not.toMatch(/<(?!\\u003c)/);
        expect(JSON.parse(script)).toEqual(JSON.parse(JSON.stringify(block)));
      }
    }
  });

  it('đánh giá: aggregateRating chỉ khi mọi đánh giá đang hiện là của khách trong app; có đánh giá sàn (dù có nhãn Đã mua) thì không khai; không có khối review rời', () => {
    const productOf = (p: Parameters<typeof render>[0]) => render(p).find((b) => b['@type'] === 'Product') as Record<string, any>;
    const appOnly = productOf({ ...BASE, ratingAvg: 4, reviewCount: 2, appRating: { average: 4, count: 2 } });
    expect(appOnly.aggregateRating).toMatchObject({ ratingValue: 4, reviewCount: 2 });
    expect(appOnly).not.toHaveProperty('review');
    expect(productOf({ ...BASE, ratingAvg: 4.9, reviewCount: 40, appRating: { average: 4, count: 2 } })).not.toHaveProperty('aggregateRating');
    const marketOnly = render({ ...BASE, ratingAvg: 5, reviewCount: 40, appRating: { average: 0, count: 0 } }).find((b) => b['@type'] === 'Product') as Record<string, any>;
    expect(marketOnly).not.toHaveProperty('aggregateRating');
  });

  describe('bộ kiểm bắt được lỗi thật (để kiểm không phải luôn xanh)', () => {
    const good = () => JSON.parse(JSON.stringify(render(BASE))) as Record<string, any>[];
    const product = (l: Record<string, any>[]) => l.find((b) => b['@type'] === 'Product')!;
    const mutate = (fn: (l: Record<string, any>[]) => void) => {
      const l = good();
      fn(l);
      return checkProductJsonLd(l, URL);
    };

    it('bản gốc sạch', () => expect(checkProductJsonLd(good(), URL)).toEqual([]));
    it('giá 0 / sai tiền tệ / tình trạng lạ / giá chữ', () => {
      expect(mutate((l) => (product(l).offers.price = 0)).join()).toMatch(/price/);
      expect(mutate((l) => (product(l).offers.priceCurrency = 'USD')).join()).toMatch(/priceCurrency/);
      expect(mutate((l) => (product(l).offers.availability = 'InStock')).join()).toMatch(/availability/);
      expect(mutate((l) => (product(l).offers.price = '150000')).join()).toMatch(/price/);
    });
    it('thiếu tên / mô tả rỗng / ảnh rỗng / URL khác canonical', () => {
      expect(mutate((l) => delete product(l).name).join()).toMatch(/name/);
      expect(mutate((l) => (product(l).description = ' ')).join()).toMatch(/description/);
      expect(mutate((l) => (product(l).image = [])).join()).toMatch(/image/);
      expect(mutate((l) => (product(l).url = 'https://app.tubutree.com/san-pham/khac')).join()).toMatch(/canonical/);
    });
    it('aggregateRating sai thang / đếm 0, có review rời', () => {
      expect(mutate((l) => (product(l).aggregateRating = { '@type': 'AggregateRating', ratingValue: 6, reviewCount: 3 })).join()).toMatch(/ratingValue/);
      expect(mutate((l) => (product(l).aggregateRating = { '@type': 'AggregateRating', ratingValue: 4, reviewCount: 0 })).join()).toMatch(/reviewCount/);
      expect(mutate((l) => (product(l).review = [{ '@type': 'Review' }])).join()).toMatch(/review/);
    });
    it('AggregateOffer: offerCount/low/high lệch', () => {
      const two = JSON.parse(JSON.stringify(render(CASES[3]![1]))) as Record<string, any>[];
      const p = product(two);
      expect(checkProductJsonLd(two, URL)).toEqual([]);
      p.offers.offerCount = 5;
      expect(checkProductJsonLd(two, URL).join()).toMatch(/offerCount/);
      p.offers.offerCount = 2;
      p.offers.lowPrice = 1;
      expect(checkProductJsonLd(two, URL).join()).toMatch(/lowPrice/);
    });
    it('breadcrumb sai thứ tự / thiếu item; FAQ rỗng hoặc trùng; khối lạ; NaN', () => {
      expect(mutate((l) => (l.find((b) => b['@type'] === 'BreadcrumbList')!.itemListElement[1].position = 5)).join()).toMatch(/position/);
      expect(mutate((l) => delete l.find((b) => b['@type'] === 'BreadcrumbList')!.itemListElement[0].item).join()).toMatch(/item/);
      expect(mutate((l) => l.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [] })).join()).toMatch(/FAQPage/);
      expect(mutate((l) => l.push({ '@context': 'https://schema.org', '@type': 'Thing' })).join()).toMatch(/lạ/);
      expect(mutate((l) => (product(l).offers.price = Number.NaN)).join()).toMatch(/price|hữu hạn/);
    });
  });
});
