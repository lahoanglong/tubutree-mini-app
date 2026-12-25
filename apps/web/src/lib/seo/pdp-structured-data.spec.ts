import { describe, expect, it } from 'vitest';
import type { ProductDetail } from '../api';
import type { FlashItem } from '../flash-price';
import type { ProductQuestions } from '@tubutree/app-core/api/product-questions';
import { jsonLdScript } from '../product-seo';
import { shownProductQuestions } from '@tubutree/app-core/api/product-questions';
import { checkProductJsonLd } from './rich-results-check';
import { pdpBrandHref, pdpCategoryCrumbs, pdpCrumbs, pdpJsonLd, vnDateOf } from './pdp-structured-data';

const URL = 'https://tubutree.com/san-pham/dau-goi';
const NOW = Date.parse('2026-11-21T05:00:00Z');

const BASE: ProductDetail = {
  id: 'p1', slug: 'dau-goi', brand: 'Xanh Việt', name: 'Dầu gội bồ kết', shortDesc: 'Sạch dịu nhẹ', description: 'Mô tả dài.',
  images: [], thumbnail: null, basePrice: 200000, salePrice: 150000, certifications: [],
  variations: [{ id: 'v1', sku: 'DG-250', name: '250ml', retailPrice: 200000, salePrice: 150000, stock: 5 }],
};
const TWO: ProductDetail = {
  ...BASE,
  variations: [
    { id: 'v1', sku: 'DG-250', name: '250ml', retailPrice: 200000, salePrice: 150000, stock: 0 },
    { id: 'v2', sku: ' DG-500 ', name: '500ml', retailPrice: 300000, salePrice: null, stock: 4 },
  ],
};
const flashItem = (variationId: string, flashPrice: number, endAt = '2026-11-21T14:30:00Z'): FlashItem => ({
  itemId: `f-${variationId}`, variationId, productSlug: 'dau-goi', flashPrice, retailPrice: 200000, soldCount: 1, quota: 10, endAt,
});

const blocks = (p: ProductDetail, flash: FlashItem[] = [], policy?: Parameters<typeof pdpJsonLd>[0]['policy']) => pdpJsonLd({ product: p, url: URL, policy, flash, now: NOW });
const byType = (list: Record<string, unknown>[], type: string) => list.find((b) => b['@type'] === type) as Record<string, any> | undefined;

describe('pdpJsonLd — Product', () => {
  it('Product + BreadcrumbList, @id ổn định, giá VND, sku, tình trạng theo tồn kho', () => {
    const list = blocks(BASE);
    expect(list.map((b) => b['@type'])).toEqual(['Product', 'BreadcrumbList']);
    const product = byType(list, 'Product')!;
    expect(product['@id']).toBe(`${URL}#product`);
    expect(product.sku).toBe('DG-250');
    expect(product.brand).toEqual({ '@type': 'Brand', name: 'Xanh Việt' });
    expect(product.offers).toMatchObject({
      '@type': 'Offer', url: URL, priceCurrency: 'VND', price: 150000, availability: 'https://schema.org/InStock', itemCondition: 'https://schema.org/NewCondition',
    });
    // Không có giá có hạn thật thì không bịa ngày hết hạn.
    expect(product.offers).not.toHaveProperty('priceValidUntil');
  });

  it('Giờ vàng đang chạy và rẻ hơn: giá trong JSON-LD là giá khách thấy, priceValidUntil là ngày kết thúc theo giờ Việt Nam', () => {
    const product = byType(blocks(BASE, [flashItem('v1', 99000, '2026-11-21T18:30:00Z')]), 'Product')!;
    expect(product.offers.price).toBe(99000);
    // 18:30 UTC = 01:30 ngày 22/11 giờ Việt Nam.
    expect(product.offers.priceValidUntil).toBe('2026-11-22');
  });

  it('Giờ vàng đã hết giờ hoặc không rẻ hơn giá đang bán: giá thường, không priceValidUntil', () => {
    for (const flash of [[flashItem('v1', 99000, '2026-11-21T04:59:59Z')], [flashItem('v1', 160000)], [flashItem('v-khac', 50000)]]) {
      const product = byType(blocks(BASE, flash), 'Product')!;
      expect(product.offers.price, JSON.stringify(flash)).toBe(150000);
      expect(product.offers, JSON.stringify(flash)).not.toHaveProperty('priceValidUntil');
    }
  });

  it('nhiều phân loại: AggregateOffer khoảng giá đã gồm Giờ vàng, mỗi phân loại một Offer có sku, giá và tồn kho riêng', () => {
    const product = byType(blocks(TWO, [flashItem('v2', 250000)]), 'Product')!;
    expect(product).not.toHaveProperty('sku');
    expect(product.offers).toMatchObject({ '@type': 'AggregateOffer', priceCurrency: 'VND', lowPrice: 150000, highPrice: 250000, offerCount: 2, availability: 'https://schema.org/InStock' });
    expect(product.offers.offers).toEqual([
      { '@type': 'Offer', name: '250ml', sku: 'DG-250', priceCurrency: 'VND', price: 150000, availability: 'https://schema.org/OutOfStock', itemCondition: 'https://schema.org/NewCondition' },
      {
        '@type': 'Offer', name: '500ml', sku: 'DG-500', priceCurrency: 'VND', price: 250000, availability: 'https://schema.org/InStock',
        itemCondition: 'https://schema.org/NewCondition', priceValidUntil: '2026-11-21',
      },
    ]);
  });

  it('phân loại không có sku thì Offer của nó không khai sku (không bịa mã)', () => {
    const product = byType(blocks({ ...TWO, variations: TWO.variations.map((v) => ({ ...v, sku: '  ' })) }), 'Product')!;
    for (const o of product.offers.offers) expect(o).not.toHaveProperty('sku');
  });

  it('gian hàng đã ngừng bán: mọi Offer theo tình trạng của sản phẩm (Discontinued), kể cả phân loại còn tồn', () => {
    const closed = { ...TWO, fulfiller: { kind: 'UNAVAILABLE' as const, name: 'Shop', shippingFee: null, freeShipFrom: null, reason: 'STORE_CLOSED' as const } };
    const product = byType(blocks(closed), 'Product')!;
    expect(product.offers.availability).toBe('https://schema.org/Discontinued');
    expect(product.offers.offers.map((o: { availability: string }) => o.availability)).toEqual(['https://schema.org/Discontinued', 'https://schema.org/Discontinued']);
  });

  it('AggregateRating chỉ khi có đánh giá trong app (appRating.count > 0); đánh giá sàn (ratingAvg/reviewCount) không đủ', () => {
    expect(byType(blocks({ ...BASE, ratingAvg: 4.8, reviewCount: 9 }), 'Product')).not.toHaveProperty('aggregateRating');
    expect(byType(blocks({ ...BASE, appRating: { average: 4.8, count: 0 } }), 'Product')).not.toHaveProperty('aggregateRating');
    expect(byType(blocks({ ...BASE, appRating: undefined }), 'Product')).not.toHaveProperty('aggregateRating');
    expect(byType(blocks({ ...BASE, ratingAvg: 4.5, reviewCount: 3, appRating: { average: 4.5, count: 3 } }), 'Product')!.aggregateRating).toEqual({
      '@type': 'AggregateRating', ratingValue: 4.5, reviewCount: 3, bestRating: 5, worstRating: 1,
    });
  });

  it('ngưỡng miễn phí vận chuyển xét trên giá đã khai: Giờ vàng kéo giá dưới ngưỡng thì phí ship là phí thật, không phải 0 đ', () => {
    const shipping = { shipping: { freeThreshold: 120000, flatFee: 19000 } };
    const flashed = byType(blocks(BASE, [flashItem('v1', 99000)], shipping), 'Product')!;
    expect(flashed.offers.price).toBe(99000);
    expect(flashed.offers.shippingDetails.shippingRate.value).toBe(19000);
    const regular = byType(blocks(BASE, [], shipping), 'Product')!;
    expect(regular.offers.price).toBe(150000);
    expect(regular.offers.shippingDetails.shippingRate.value).toBe(0);
  });

  it('priceValidUntil là ngày cuối còn giá: đợt hết đúng 00:00 giờ Việt Nam thì là ngày hôm trước', () => {
    const atMidnight = byType(blocks(BASE, [flashItem('v1', 99000, '2026-11-21T17:00:00Z')]), 'Product')!;
    expect(atMidnight.offers.priceValidUntil).toBe('2026-11-21');
    const afterMidnight = byType(blocks(BASE, [flashItem('v1', 99000, '2026-11-21T17:00:01Z')]), 'Product')!;
    expect(afterMidnight.offers.priceValidUntil).toBe('2026-11-22');
  });

  it('tên chứa </script> và "<" vẫn an toàn khi nhúng: không đóng được thẻ, đọc lại đúng chữ', () => {
    const evil = { ...BASE, name: 'X</script><script>alert(1)</script>', description: '<h3>Dùng </script> thế nào?</h3><p>a < b</p>' };
    for (const ld of blocks(evil)) {
      const out = jsonLdScript(ld);
      expect(out).not.toMatch(/<\/script/i);
      expect(out).not.toContain('<');
      expect(JSON.parse(out)).toEqual(ld);
    }
  });
});

describe('pdpJsonLd — BreadcrumbList', () => {
  it('Trang chủ › nhãn (canonical của trang nhãn) › sản phẩm, URL tuyệt đối', () => {
    const crumbs = byType(blocks(BASE), 'BreadcrumbList')!;
    expect(crumbs.itemListElement.map((i: { name: string; item: string }) => [i.name, i.item])).toEqual([
      ['Trang chủ', 'https://tubutree.com/'],
      ['Xanh Việt', 'https://tubutree.com/san-pham?brand=Xanh+Vi%E1%BB%87t'],
      ['Dầu gội bồ kết', 'https://tubutree.com/san-pham/dau-goi'],
    ]);
  });

  it('nhãn trống không tạo mục tên rỗng; chính tả cũ của nhãn đổi sang tên và canonical của nhãn hiện hành', () => {
    expect(pdpCrumbs({ ...BASE, brand: '  ' }).map((c) => c.name)).toEqual(['Trang chủ', 'Dầu gội bồ kết']);
    expect(pdpCrumbs({ ...BASE, brand: 'Sokfram' })[1]).toEqual({ name: 'Sokfarm', href: '/san-pham?brand=Sokfarm' });
  });

  it('pdpBrandHref: hàng của khu về trang khu, nhận theo slug, SKU hoặc nhãn; hàng khác giữ địa chỉ lọc theo nhãn', () => {
    const zonesOn = { foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'food', slug: 'cho-deli' }], flowerZoneEnabled: true };
    const sku = (v: string) => [{ ...BASE.variations[0]!, sku: v }];
    expect(pdpBrandHref({ slug: 'cdl-tom-su', brand: 'Chợ Deli', variations: sku('X') }, zonesOn)).toBe('/thuc-pham');
    expect(pdpBrandHref({ slug: 'tom-su', brand: 'Chợ Deli', variations: sku('CDL-MH-abc') }, zonesOn)).toBe('/thuc-pham');
    expect(pdpBrandHref({ slug: 'tom-su', brand: 'Chodeli', variations: [] }, zonesOn)).toBe('/thuc-pham');
    expect(pdpBrandHref({ slug: 'lveb-bo-hong', brand: 'La Vie Est Belle', variations: sku('X') }, zonesOn)).toBe('/hoa-tuoi');
    // Món đối tác tự đăng ở cổng gian hàng: slug và SKU thường, chỉ API biết gian hàng thật (`subscribeProgram`).
    expect(pdpBrandHref({ slug: 'rau-muong-a1b2', brand: 'Chợ Deli', variations: sku('MCH-1'), subscribeProgram: 'food' }, zonesOn)).toBe('/thuc-pham');
    expect(pdpBrandHref({ slug: 'bo-cuc-a1b2', brand: 'La Vie Est Belle', variations: sku('MCH-2'), subscribeProgram: 'flower' }, zonesOn)).toBe('/hoa-tuoi');
    for (const config of [undefined, zonesOn]) {
      expect(pdpBrandHref({ slug: 'nuoc-giat', brand: 'Tubu Tree', variations: sku('NG-1') }, config)).toBe('/san-pham?brand=Tubu%20Tree');
      expect(pdpBrandHref({ slug: 'x', brand: 'A&B', variations: [] }, config)).toBe('/san-pham?brand=A%26B');
    }
    const food = { ...BASE, slug: 'cdl-tom-su', brand: 'Chợ Deli' };
    expect(pdpCrumbs(food, zonesOn).map((c) => c.href)).toEqual(['/', '/thuc-pham', '/san-pham/cdl-tom-su']);
    expect(pdpCrumbs(food, {}).map((c) => c.href)).toEqual(['/', '/san-pham/cdl-tom-su']);
  });

  it('có vệt danh mục: thêm BreadcrumbList thứ hai Trang chủ › Danh mục › cha › lá › sản phẩm, cùng URL với breadcrumb của trang danh mục', () => {
    const trail = [{ id: 'c-nha', name: 'Nhà cửa' }, { id: 'c gội', name: 'Gội & xả' }];
    const list = pdpJsonLd({ product: BASE, url: URL, now: NOW, categoryTrail: trail });
    expect(list.map((b) => b['@type'])).toEqual(['Product', 'BreadcrumbList', 'BreadcrumbList']);
    expect((list[2] as Record<string, any>).itemListElement.map((i: { position: number; name: string; item: string }) => [i.position, i.name, i.item])).toEqual([
      [1, 'Trang chủ', 'https://tubutree.com/'],
      [2, 'Danh mục', 'https://tubutree.com/san-pham'],
      [3, 'Nhà cửa', 'https://tubutree.com/san-pham?category=c-nha'],
      [4, 'Gội & xả', 'https://tubutree.com/san-pham?category=c%20g%E1%BB%99i'],
      [5, 'Dầu gội bồ kết', 'https://tubutree.com/san-pham/dau-goi'],
    ]);
  });

  it('không có danh mục (vệt rỗng hoặc không truyền): chỉ một BreadcrumbList theo nhãn', () => {
    expect(pdpCategoryCrumbs(BASE, [])).toEqual([]);
    expect(pdpCategoryCrumbs(BASE, undefined)).toEqual([]);
    expect(pdpJsonLd({ product: BASE, url: URL, now: NOW, categoryTrail: [] }).filter((b) => b['@type'] === 'BreadcrumbList')).toHaveLength(1);
  });
});

describe('pdpJsonLd — FAQPage', () => {
  it('chỉ khai khi mô tả có tiêu đề dạng câu hỏi kèm câu trả lời; câu hỏi và trả lời đúng chữ trên trang', () => {
    const p = { ...BASE, description: '<p>Giới thiệu.</p><h3>Dùng cho da nhạy cảm được không?</h3><p>Được, công thức dịu nhẹ.</p><h3>Thành phần</h3><p>Bồ kết.</p>' };
    const faq = byType(blocks(p), 'FAQPage')!;
    expect(faq.mainEntity).toEqual([{ '@type': 'Question', name: 'Dùng cho da nhạy cảm được không?', acceptedAnswer: { '@type': 'Answer', text: 'Được, công thức dịu nhẹ.' } }]);
  });

  it('mô tả không có câu hỏi: không có FAQPage', () => {
    expect(byType(blocks({ ...BASE, description: '<h3>Hướng dẫn sử dụng</h3><p>Thoa lên tóc ướt.</p>' }), 'FAQPage')).toBeUndefined();
  });

  it('hỏi–đáp của khối "Hỏi nhanh": MỘT FAQPage, câu của mô tả đứng trước, câu trùng (khác hoa thường, khoảng trắng) giữ câu của mô tả', () => {
    const p = { ...BASE, description: '<h3>Dầu gội bồ kết có thành phần gì?</h3><p>Bồ kết, gừng và bưởi.</p>' };
    const list = pdpJsonLd({
      product: p,
      url: URL,
      now: NOW,
      faq: [
        { q: 'dầu gội  bồ kết có thành phần gì?', a: 'Thành phần: Bồ kết.' },
        { q: 'Dùng Dầu gội bồ kết thế nào?', a: 'Thoa lên tóc ướt.\nXả sạch.' },
        { q: 'Câu không có trả lời?', a: '  ' },
      ],
    });
    expect(list.filter((b) => b['@type'] === 'FAQPage')).toHaveLength(1);
    expect(byType(list, 'FAQPage')!.mainEntity).toEqual([
      { '@type': 'Question', name: 'Dầu gội bồ kết có thành phần gì?', acceptedAnswer: { '@type': 'Answer', text: 'Bồ kết, gừng và bưởi.' } },
      { '@type': 'Question', name: 'Dùng Dầu gội bồ kết thế nào?', acceptedAnswer: { '@type': 'Answer', text: 'Thoa lên tóc ướt.\nXả sạch.' } },
    ]);
  });

  it('chỉ có hỏi–đáp của khối "Hỏi nhanh" (mô tả không có câu hỏi): vẫn có FAQPage', () => {
    const faq = byType(pdpJsonLd({ product: BASE, url: URL, now: NOW, faq: [{ q: 'Dầu gội bồ kết có bản Refill không?', a: 'Có: Túi Refill 1L.' }] }), 'FAQPage')!;
    expect(faq.mainEntity).toEqual([{ '@type': 'Question', name: 'Dầu gội bồ kết có bản Refill không?', acceptedAnswer: { '@type': 'Answer', text: 'Có: Túi Refill 1L.' } }]);
  });
});

describe('pdpJsonLd — khối "Hỏi đáp" vào FAQPage chỉ bằng câu trả lời của nhân viên Tubu', () => {
  const qa = (id: string, title: string, answer: string, badge: 'EXPERT' | null = 'EXPERT'): ProductQuestions['items'][number] => ({
    id, title, body: title, createdAt: '2026-11-20T03:00:00.000Z', answerCount: 1, answer: { body: answer, badge, createdAt: '2026-11-20T04:00:00.000Z' },
  });
  const QUESTIONS: ProductQuestions = {
    enabled: true,
    total: 3,
    items: [qa('q1', 'Dùng được cho bình sữa không?', 'Được, xả lại nước sạch là xong.'), qa('q2', 'Một chai dùng được bao lâu?', 'Khoảng một tháng cho gia đình ba người.', null), qa('q3', 'Có bản Refill không?', 'Có túi Refill 1L.')],
  };
  const faqs = (list: Record<string, unknown>[]) => list.filter((b) => b['@type'] === 'FAQPage') as Record<string, any>[];
  const names = (f: Record<string, any>) => f.mainEntity.map((q: { name: string }) => q.name);

  it('chỉ MỘT FAQPage; câu trả lời của khách thường (không nhãn) không được khai, không kèm tên người', () => {
    const list = pdpJsonLd({ product: BASE, url: URL, now: NOW, questions: QUESTIONS });
    expect(list.map((b) => b['@type'])).toEqual(['Product', 'BreadcrumbList', 'FAQPage']);
    expect(faqs(list)[0]).toEqual({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        { '@type': 'Question', name: 'Dùng được cho bình sữa không?', acceptedAnswer: { '@type': 'Answer', text: 'Được, xả lại nước sạch là xong.' } },
        { '@type': 'Question', name: 'Có bản Refill không?', acceptedAnswer: { '@type': 'Answer', text: 'Có túi Refill 1L.' } },
      ],
    });
    expect(JSON.stringify(list)).not.toMatch(/author|Chuyên gia|một tháng/);
  });

  it('gộp vào FAQPage viết sẵn của trang (một khối), câu của nhân viên đứng sau, câu trùng giữ câu của trang', () => {
    const p = { ...BASE, description: '<h3>Dầu gội bồ kết có thành phần gì?</h3><p>Bồ kết, gừng và bưởi.</p><h3>Có bản Refill không?</h3><p>Có, túi 500ml.</p>' };
    const list = faqs(pdpJsonLd({ product: p, url: URL, now: NOW, questions: QUESTIONS }));
    expect(list).toHaveLength(1);
    expect(names(list[0]!)).toEqual(['Dầu gội bồ kết có thành phần gì?', 'Có bản Refill không?', 'Dùng được cho bình sữa không?']);
    expect(list[0]!.mainEntity[1].acceptedAnswer.text).toBe('Có, túi 500ml.');
  });

  it('chỉ khai các câu khối vẽ: tối đa 3, bỏ câu thiếu tiêu đề hoặc thiếu chữ trả lời', () => {
    const many: ProductQuestions = {
      enabled: true,
      total: 6,
      items: [qa('a', 'Câu A?', 'Trả lời A.'), qa('b', '  ', 'Trả lời B.'), qa('c', 'Câu C?', '   '), qa('d', 'Câu D?', 'Trả lời D.'), qa('e', 'Câu E?', 'Trả lời E.'), qa('f', 'Câu F?', 'Trả lời F.')],
    };
    expect(names(faqs(pdpJsonLd({ product: BASE, url: URL, now: NOW, questions: many }))[0]!)).toEqual(['Câu A?', 'Câu D?', 'Câu E?']);
  });

  it('cờ tắt, không có câu nào, chỉ có câu của khách, API bản cũ hay lỗi (undefined): không có FAQPage', () => {
    const onlyGuests: ProductQuestions = { enabled: true, total: 1, items: [qa('g', 'Câu của khách?', 'Khách trả lời.', null)] };
    for (const questions of [{ enabled: false, total: 0, items: [] }, { enabled: true, total: 0, items: [] }, onlyGuests, undefined, { items: QUESTIONS.items } as unknown as ProductQuestions]) {
      expect(faqs(pdpJsonLd({ product: BASE, url: URL, now: NOW, questions })), JSON.stringify(questions)).toHaveLength(0);
    }
  });

  it('khớp W230: mỗi câu trong FAQPage nằm trong khối vẽ VÀ có nhãn Chuyên gia; câu khách (cờ câu khách bật) hiện ở khối nhưng không vào FAQPage', () => {
    // Cờ khách tắt: API chỉ trả câu chuyên gia. Cờ bật: có thêm câu "hay nhất" của khách (badge null) xen giữa.
    const flagOff: ProductQuestions = { enabled: true, total: 2, items: [qa('e1', 'Câu chuyên gia 1?', 'Trả lời 1.'), qa('e2', 'Câu chuyên gia 2?', 'Trả lời 2.')] };
    const flagOn: ProductQuestions = { enabled: true, total: 3, items: [flagOff.items[0]!, qa('g1', 'Câu của khách?', 'Khách trả lời.', null), flagOff.items[1]!] };
    for (const questions of [flagOff, flagOn]) {
      const list = pdpJsonLd({ product: BASE, url: URL, now: NOW, questions });
      const faq = faqs(list)[0]!;
      const shown = shownProductQuestions(questions);
      const shownTitles = shown.map((i) => i.title);
      const expertTitles = shown.filter((i) => i.answer.badge === 'EXPERT').map((i) => i.title);
      expect(names(faq)).toEqual(expertTitles);
      for (const n of names(faq)) expect(shownTitles).toContain(n);
      expect(JSON.stringify(list)).not.toContain('Khách trả lời');
      expect(checkProductJsonLd(list, URL)).toEqual([]);
    }
    expect(shownProductQuestions(flagOn)).toHaveLength(3);
  });

  it('chữ có "<" hay </script> vẫn an toàn khi nhúng', () => {
    const risky: ProductQuestions = { enabled: true, total: 1, items: [qa('x', 'Giá < 100k </script>?', 'Có <b>.')] };
    const ld = faqs(pdpJsonLd({ product: BASE, url: URL, now: NOW, questions: risky }))[0]!;
    const out = jsonLdScript(ld);
    expect(out).not.toContain('<');
    expect(JSON.parse(out)).toEqual(ld);
    expect(ld.mainEntity[0].name).toBe('Giá < 100k </script>?');
  });
});

describe('vnDateOf', () => {
  it('ngày theo giờ Việt Nam (+07, không đổi giờ); mốc hỏng hoặc thiếu thì undefined', () => {
    expect(vnDateOf('2026-11-21T16:59:59Z')).toBe('2026-11-21');
    expect(vnDateOf('2026-11-21T17:00:00Z')).toBe('2026-11-22');
    expect(vnDateOf('không phải ngày')).toBeUndefined();
    expect(vnDateOf(undefined)).toBeUndefined();
  });
});
