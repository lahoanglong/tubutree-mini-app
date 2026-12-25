import { describe, expect, it } from 'vitest';
import { SITE_URL } from './site';
import type { ProductDetail } from './api';
import { brandMetaDescription, shareCardDescription, breadcrumbJsonLd, galleryImages, jsonLdScript, plainText, productAvailability, productJsonLd, productMetaDescription, productTitle, trimAtWord } from './product-seo';

const BASE: ProductDetail = {
  id: 'p1', slug: 'dau-goi', brand: 'Xanh Việt', name: 'Dầu gội bồ kết', shortDesc: 'Sạch dịu nhẹ', description: 'Mô tả dài.',
  images: [], thumbnail: null, basePrice: 200000, salePrice: 150000, certifications: [],
  variations: [{ id: 'v1', sku: 'DG-250', name: '250ml', retailPrice: 200000, salePrice: 150000, stock: 5 }],
};

describe('galleryImages — ảnh sản phẩm cho thư viện ảnh và og:image (BUYERWEB-17)', () => {
  it('thumbnail đứng đầu, theo sau là images, bỏ trùng', () => {
    expect(
      galleryImages({ thumbnail: 'https://cdn/a.jpg', images: ['https://cdn/a.jpg', 'https://cdn/b.jpg', 'https://cdn/c.jpg'] }),
    ).toEqual(['https://cdn/a.jpg', 'https://cdn/b.jpg', 'https://cdn/c.jpg']);
  });

  it('không có thumbnail thì ảnh đầu của images làm ảnh chính', () => {
    expect(galleryImages({ thumbnail: null, images: ['https://cdn/b.jpg'] })).toEqual(['https://cdn/b.jpg']);
  });

  it('bỏ giá trị rỗng/không phải http(s) (javascript:, data:), không có ảnh nào thì mảng rỗng', () => {
    expect(galleryImages({ thumbnail: '', images: ['', 'javascript:alert(1)', 'data:image/png;base64,AA', '  https://cdn/x.jpg  '] })).toEqual([
      'https://cdn/x.jpg',
    ]);
    expect(galleryImages({ thumbnail: null, images: [] })).toEqual([]);
  });

  it('API cũ không trả images: vẫn chạy với thumbnail', () => {
    expect(galleryImages({ thumbnail: 'https://cdn/a.jpg' } as Pick<ProductDetail, 'thumbnail' | 'images'>)).toEqual(['https://cdn/a.jpg']);
  });

  it('chặn ở 12 ảnh', () => {
    const images = Array.from({ length: 30 }, (_, i) => `https://cdn/${i}.jpg`);
    expect(galleryImages({ thumbnail: null, images })).toHaveLength(12);
  });
});

describe('mô tả 5 mục, không có mô tả ngắn: meta và JSON-LD lấy Điểm nổi bật', () => {
  const p: ProductDetail = {
    ...BASE, brand: 'Chợ Deli', name: 'Tương Ớt Chinsu 250g', shortDesc: null, partnerOwned: true,
    description: '## Điểm nổi bật\nMỗi chai 250g, bán nguyên thùng.\n\n## Câu hỏi thường gặp\nHỏi: Một thùng có bao nhiêu chai?\nĐáp: 24 chai, tổng 6kg.',
  };
  it('không mang tên đề mục hay nhãn Hỏi/Đáp ra kết quả tìm kiếm', () => {
    for (const text of [productMetaDescription(p), productJsonLd(p, `${SITE_URL}/san-pham/x`).description as string]) {
      expect(text).toBe('Tương Ớt Chinsu 250g. Mỗi chai 250g, bán nguyên thùng.');
    }
  });
  it('thiếu mục Điểm nổi bật: dựng từ tên và nhãn, không lùi về cả chuỗi có đề mục', () => {
    const q = { ...p, name: 'Cần tây ép nước', description: '## Hướng dẫn sử dụng\nÉp nước.\n\n## Câu hỏi thường gặp\nHỏi: Giá tính theo đơn vị nào?\nĐáp: 1 kg.' };
    for (const text of [productMetaDescription(q), productJsonLd(q, `${SITE_URL}/san-pham/x`).description as string]) expect(text).toBe('Cần tây ép nước — Chợ Deli.');
  });
  it('Điểm nổi bật mở bằng tên sản phẩm thì không nhắc tên lần nữa', () => {
    const q = { ...p, description: p.description!.replace('Mỗi chai', 'Tương Ớt Chinsu 250g mỗi chai') };
    expect(productJsonLd(q, `${SITE_URL}/san-pham/x`).description).toBe('Tương Ớt Chinsu 250g mỗi chai 250g, bán nguyên thùng.');
  });
});

describe('plainText — mô tả sản phẩm đã làm sạch HTML (BUYERWEB-17)', () => {
  it('văn bản thường giữ nguyên, xuống dòng giữ nguyên', () => {
    expect(plainText('Dòng 1\nDòng 2')).toBe('Dòng 1\nDòng 2');
    expect(plainText('## Điểm nổi bật\n• Sạch nhanh\n\n## Hướng dẫn sử dụng\nPha loãng.')).toBe('Điểm nổi bật\n• Sạch nhanh\n\nHướng dẫn sử dụng\nPha loãng.');
  });

  it('thẻ khối thành xuống dòng, <li> thành gạch đầu dòng, thẻ khác bị bỏ', () => {
    expect(plainText('<p>Thành phần</p><ul><li>Bồ kết</li><li>Gừng</li></ul><b>Dùng:</b> gội<br/>mỗi ngày')).toBe(
      'Thành phần\n• Bồ kết\n• Gừng\nDùng: gội\nmỗi ngày',
    );
  });

  it('script/style bị bỏ cả nội dung, không còn thẻ nào sống sót', () => {
    const out = plainText('a<script>alert(1)</script><style>p{}</style><img src=x onerror=alert(1)>b');
    expect(out).toBe('ab');
  });

  it('giải mã thực thể thường gặp, không giải mã hai lần', () => {
    expect(plainText('Tinh dầu &amp; gừng&nbsp;&quot;sạch&quot; &#39;xanh&#39; &lt;b&gt; &amp;lt;')).toBe('Tinh dầu & gừng "sạch" \'xanh\' <b> &lt;');
  });

  it('gộp dòng trống thừa, cắt khoảng trắng đầu/cuối; rỗng/null thì chuỗi rỗng', () => {
    expect(plainText('\n\n a \n\n\n\n b \n')).toBe('a\n\nb');
    expect(plainText('')).toBe('');
    expect(plainText(null)).toBe('');
  });
});

describe('productJsonLd — dữ liệu có cấu trúc cho Google (BUYERWEB-16)', () => {
  const URL = 'https://tubutree.com/san-pham/dau-goi';

  it('một phân loại: Offer với giá khuyến mãi, VND, còn hàng', () => {
    const ld = productJsonLd({ ...BASE, thumbnail: 'https://cdn/a.jpg', images: ['https://cdn/b.jpg'] }, URL);
    expect(ld).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Dầu gội bồ kết',
      sku: 'DG-250',
      url: URL,
      image: ['https://cdn/a.jpg', 'https://cdn/b.jpg'],
      brand: { '@type': 'Brand', name: 'Xanh Việt' },
      description: 'Sạch dịu nhẹ',
      offers: { '@type': 'Offer', url: URL, priceCurrency: 'VND', price: 150000, availability: 'https://schema.org/InStock' },
    });
  });

  it('nhiều phân loại: AggregateOffer với giá thấp nhất–cao nhất và số phân loại', () => {
    const ld = productJsonLd(
      {
        ...BASE,
        variations: [
          { id: 'v1', sku: 'a', name: '250ml', retailPrice: 200000, salePrice: 150000, stock: 0 },
          { id: 'v2', sku: 'b', name: '500ml', retailPrice: 300000, salePrice: null, stock: 4 },
        ],
      },
      URL,
    );
    expect(ld.offers).toEqual({
      '@type': 'AggregateOffer', priceCurrency: 'VND', lowPrice: 150000, highPrice: 300000, offerCount: 2, availability: 'https://schema.org/InStock',
      offers: [
        { '@type': 'Offer', name: '250ml', sku: 'a', priceCurrency: 'VND', price: 150000, availability: 'https://schema.org/OutOfStock', itemCondition: 'https://schema.org/NewCondition' },
        { '@type': 'Offer', name: '500ml', sku: 'b', priceCurrency: 'VND', price: 300000, availability: 'https://schema.org/InStock', itemCondition: 'https://schema.org/NewCondition' },
      ],
    });
  });

  it('mọi phân loại hết hàng (hoặc không có phân loại) → OutOfStock', () => {
    const out = productJsonLd({ ...BASE, variations: [{ ...BASE.variations[0]!, stock: 0 }] }, URL);
    expect((out.offers as { availability: string }).availability).toBe('https://schema.org/OutOfStock');
    const none = productJsonLd({ ...BASE, variations: [] }, URL);
    expect((none.offers as { availability: string; price: number }).availability).toBe('https://schema.org/OutOfStock');
    expect((none.offers as { price: number }).price).toBe(150000);
  });

  it('chỉ có aggregateRating khi đã có đánh giá khách viết trong app (appRating); không bịa ảnh khi không có ảnh', () => {
    expect(productJsonLd(BASE, URL)).not.toHaveProperty('aggregateRating');
    expect(productJsonLd(BASE, URL)).not.toHaveProperty('image');
    expect(productJsonLd({ ...BASE, ratingAvg: 4.6, reviewCount: 12, appRating: { average: 4.6, count: 12 } }, URL).aggregateRating).toEqual({
      '@type': 'AggregateRating', ratingValue: 4.6, reviewCount: 12, bestRating: 5, worstRating: 1,
    });
    expect(productJsonLd({ ...BASE, ratingAvg: 5, reviewCount: 1, appRating: { average: 5, count: 1 } }, URL).aggregateRating).toMatchObject({ ratingValue: 5, reviewCount: 1 });
    expect(productJsonLd({ ...BASE, appRating: { average: 0, count: 0 } }, URL)).not.toHaveProperty('aggregateRating');
    // Không bao giờ khai điểm khi chưa có đánh giá trong app, hay khi số lệch thang 1–5 (dữ liệu hỏng): không bịa sao.
    for (const bad of [{ average: 4.5, count: 0 }, { average: 0, count: 3 }, { average: 6, count: 3 }, { average: 0.5, count: 3 }, { average: 4, count: 1.5 }]) {
      expect(productJsonLd({ ...BASE, ratingAvg: bad.average, reviewCount: bad.count, appRating: bad }, URL)).not.toHaveProperty('aggregateRating');
    }
  });
  it('đánh giá nhập từ sàn không vào AggregateRating: sản phẩm chỉ có đánh giá Shopee (ratingAvg/reviewCount cao, appRating trống hoặc thiếu) không khai sao', () => {
    expect(productJsonLd({ ...BASE, ratingAvg: 5, reviewCount: 10, appRating: { average: 0, count: 0 } }, URL)).not.toHaveProperty('aggregateRating');
    expect(productJsonLd({ ...BASE, ratingAvg: 5, reviewCount: 10 }, URL)).not.toHaveProperty('aggregateRating');
  });

  it('số khai cho Google phải đúng số khách thấy trên trang: có thêm đánh giá từ sàn, hoặc trang không hiện điểm, thì không khai', () => {
    const appRating = { average: 4, count: 2 };
    for (const shown of [
      { ratingAvg: 4.9, reviewCount: 40 },
      { ratingAvg: 4, reviewCount: 3 },
      { ratingAvg: 4.5, reviewCount: 2 },
      { ratingAvg: undefined, reviewCount: undefined },
    ]) {
      expect(productJsonLd({ ...BASE, ...shown, appRating }, URL)).not.toHaveProperty('aggregateRating');
    }
    expect(productJsonLd({ ...BASE, ratingAvg: 4, reviewCount: 2, appRating }, URL).aggregateRating).toMatchObject({ ratingValue: 4, reviewCount: 2 });
  });

  it('mô tả lấy từ bản đã làm sạch, rút gọn 500 ký tự', () => {
    const ld = productJsonLd({ ...BASE, shortDesc: null, description: `<p>${'a'.repeat(900)}</p>` }, URL);
    expect((ld.description as string).length).toBe(500);
  });
});

describe('productJsonLd — đổi trả và vận chuyển (W184)', () => {
  const URL = 'https://tubutree.com/san-pham/dau-goi';
  const one = (price: number) => ({ ...BASE, variations: [{ id: 'v1', sku: 'a', name: '250ml', retailPrice: price, salePrice: null, stock: 3 }] });
  const offers = (ld: Record<string, unknown>) => ld.offers as Record<string, unknown>;

  it('không truyền chính sách: Offer không có hasMerchantReturnPolicy và shippingDetails (hàng đối tác, hoặc API lỗi)', () => {
    const o = offers(productJsonLd(one(150000), URL));
    expect(o).not.toHaveProperty('hasMerchantReturnPolicy');
    expect(o).not.toHaveProperty('shippingDetails');
  });

  it('đổi trả theo số ngày cấu hình, trỏ về trang chính sách trên host chính', () => {
    const o = offers(productJsonLd(one(150000), URL, { returnWindowDays: 7 }));
    expect(o.hasMerchantReturnPolicy).toEqual({
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'VN',
      merchantReturnLink: `${SITE_URL}/chinh-sach/doi-tra`,
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: 7,
    });
  });

  it('0 ngày là không nhận đổi trả; số ngày hỏng thì không khai', () => {
    const none = offers(productJsonLd(one(150000), URL, { returnWindowDays: 0 })).hasMerchantReturnPolicy as Record<string, unknown>;
    expect(none.returnPolicyCategory).toBe('https://schema.org/MerchantReturnNotPermitted');
    expect(none).not.toHaveProperty('merchantReturnDays');
    for (const bad of [-1, 1.5, 9999, Number.NaN]) expect(offers(productJsonLd(one(150000), URL, { returnWindowDays: bad }))).not.toHaveProperty('hasMerchantReturnPolicy');
  });

  it('giá đạt ngưỡng: miễn phí (rate 0) tới Việt Nam, không khai deliveryTime (chỉ có tổng ngày giao dự kiến, thiếu handlingTime)', () => {
    const o = offers(productJsonLd(one(250000), URL, { shipping: { freeThreshold: 199000, flatFee: 19000 } }));
    expect(o.shippingDetails).toEqual({
      '@type': 'OfferShippingDetails',
      shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'VND' },
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'VN' },
    });
  });

  it('giá dưới ngưỡng: phí cố định; đúng ngưỡng thì miễn phí', () => {
    const paid = offers(productJsonLd(one(150000), URL, { shipping: { freeThreshold: 199000, flatFee: 19000 } })).shippingDetails as Record<string, unknown>;
    expect(paid.shippingRate).toEqual({ '@type': 'MonetaryAmount', value: 19000, currency: 'VND' });
    expect(paid).not.toHaveProperty('deliveryTime');
    const edge = offers(productJsonLd(one(199000), URL, { shipping: { freeThreshold: 199000, flatFee: 19000 } })).shippingDetails as { shippingRate: { value: number } };
    expect(edge.shippingRate.value).toBe(0);
  });

  it('nhiều phân loại nằm hai bên ngưỡng: không khai vận chuyển; cùng một phía thì khai (AggregateOffer)', () => {
    const variations = (a: number, b: number) => [
      { id: 'v1', sku: 'a', name: 'S', retailPrice: a, salePrice: null, stock: 1 },
      { id: 'v2', sku: 'b', name: 'L', retailPrice: b, salePrice: null, stock: 1 },
    ];
    const policy = { shipping: { freeThreshold: 199000, flatFee: 19000 } };
    expect(offers(productJsonLd({ ...BASE, variations: variations(150000, 300000) }, URL, policy))).not.toHaveProperty('shippingDetails');
    const both = offers(productJsonLd({ ...BASE, variations: variations(250000, 300000) }, URL, policy));
    expect(both['@type']).toBe('AggregateOffer');
    expect((both.shippingDetails as { shippingRate: { value: number } }).shippingRate.value).toBe(0);
  });

  it('thiếu ngưỡng hoặc phí, hoặc số hỏng: không khai vận chuyển (không đoán)', () => {
    for (const shipping of [{ flatFee: 19000 }, { freeThreshold: 199000 }, { freeThreshold: -1, flatFee: 19000 }, { freeThreshold: Number.NaN, flatFee: 19000 }, {}]) {
      expect(offers(productJsonLd(one(150000), URL, { shipping }))).not.toHaveProperty('shippingDetails');
    }
  });
});

describe('jsonLdScript — nhúng an toàn vào <script>', () => {
  it('thoát "<" để tên sản phẩm không đóng được thẻ script', () => {
    const out = jsonLdScript({ name: '</script><script>alert(1)</script>' });
    expect(out).not.toContain('</script>');
    expect(JSON.parse(out).name).toBe('</script><script>alert(1)</script>');
  });
});

describe('productAvailability — gian hàng chưa nhận đơn (S6)', () => {
  const unavailable = (reason?: 'STORE_PAUSED' | 'STORE_CLOSED') => ({ ...BASE, fulfiller: { kind: 'UNAVAILABLE' as const, name: 'Shop', shippingFee: null, freeShipFrom: null, ...(reason ? { reason } : {}) } });
  it('STORE_PAUSED → OutOfStock dù còn tồn; lý do khác hoặc thiếu lý do → Discontinued', () => {
    expect(productAvailability(unavailable('STORE_PAUSED'))).toBe('https://schema.org/OutOfStock');
    expect(productAvailability(unavailable('STORE_CLOSED'))).toBe('https://schema.org/Discontinued');
    expect(productAvailability(unavailable())).toBe('https://schema.org/Discontinued');
  });
  it('còn lại theo tồn kho, cả khi fulfiller là TUBU/MERCHANT', () => {
    expect(productAvailability(BASE)).toBe('https://schema.org/InStock');
    expect(productAvailability({ ...BASE, fulfiller: { kind: 'MERCHANT', name: 'S', shippingFee: null, freeShipFrom: null } })).toBe('https://schema.org/InStock');
    expect(productAvailability({ ...BASE, variations: [{ ...BASE.variations[0]!, stock: 0 }] })).toBe('https://schema.org/OutOfStock');
  });
  it('productJsonLd dùng cùng quy tắc (Offer và AggregateOffer)', () => {
    const p = { ...unavailable('STORE_CLOSED') };
    expect((productJsonLd(p, 'u').offers as { availability: string }).availability).toBe('https://schema.org/Discontinued');
    const two = { ...p, variations: [BASE.variations[0]!, { ...BASE.variations[0]!, id: 'v2' }] };
    expect((productJsonLd(two, 'u').offers as { availability: string }).availability).toBe('https://schema.org/Discontinued');
  });
});

describe('trimAtWord — mô tả meta ≤ 160, cắt ở ranh giới từ', () => {
  it('ngắn thì giữ nguyên (gộp khoảng trắng/xuống dòng)', () => {
    expect(trimAtWord('một\n  hai')).toBe('một hai');
  });
  it('dài thì cắt ở từ, thêm …, không vượt max và không bỏ lửng giữa từ', () => {
    const text = Array.from({ length: 60 }, (_, i) => `từ${i}`).join(' ');
    const out = trimAtWord(text, 50);
    expect(out.length).toBeLessThanOrEqual(50);
    expect(out.endsWith('…')).toBe(true);
    expect(text.startsWith(out.slice(0, -1))).toBe(true);
    expect(text[out.length - 1]).toBe(' ');
  });
  it('từ đơn quá dài vẫn bị cắt cứng ở max', () => {
    expect(trimAtWord('x'.repeat(300)).length).toBeLessThanOrEqual(160);
  });
});

describe('productTitle / productMetaDescription (S9, S16)', () => {
  it('nhãn Tubu Tree không bị lặp trong tiêu đề; nhãn khác thì "Tên — Nhãn"; tên đã có tên nhãn thì không nối nhãn; đều kèm "chính hãng"', () => {
    expect(productTitle({ name: 'Xịt tràm 150ml', brand: 'Tubu Tree' })).toBe('Xịt tràm 150ml chính hãng');
    expect(productTitle({ name: 'Xịt tràm 150ml', brand: ' tubu tree ' })).toBe('Xịt tràm 150ml chính hãng');
    expect(productTitle({ name: 'Dầu gội', brand: 'Xanh Việt' })).toBe('Dầu gội — Xanh Việt chính hãng');
    expect(productTitle({ name: 'Xịt tràm cho bé Pineboo 150ml', brand: 'Pineboo' })).toBe('Xịt tràm cho bé Pineboo 150ml chính hãng');
  });
  it('mô tả: ngắn → đầy đủ khi ngắn rỗng ("" không lọt qua ??) → dựng từ tên + nhãn; dưới 120 ký tự thì nối câu nơi bán', () => {
    expect(productMetaDescription({ ...BASE, shortDesc: '', description: '<p>Mô tả   dài.</p>' })).toBe('Mô tả dài. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    expect(productMetaDescription({ ...BASE, shortDesc: null, description: '' })).toBe('Dầu gội bồ kết — Xanh Việt. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    expect(productMetaDescription({ ...BASE, brand: 'Tubu Tree', shortDesc: ' ', description: null as unknown as string })).toBe(
      'Dầu gội bồ kết — sản phẩm thiên nhiên. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.',
    );
  });
  it('mô tả dài bị cắt ≤ 160 ở ranh giới từ', () => {
    const long = Array.from({ length: 80 }, (_, i) => `từ${i}`).join(' ');
    const out = productMetaDescription({ ...BASE, shortDesc: long });
    expect(out.length).toBeLessThanOrEqual(160);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('W160 — metaTitle/metaDesc đã duyệt trong DB được ưu tiên', () => {
  it('productTitle dùng metaTitle đã duyệt; layout tự thêm " — Tubu Tree" nên hậu tố thương hiệu Tubu Tree của chính nó bị gỡ để khỏi lặp', () => {
    expect(productTitle({ name: 'Dầu gội', brand: 'Xanh Việt', metaTitle: 'Dầu gội bồ kết | Xanh Việt' })).toBe('Dầu gội bồ kết | Xanh Việt chính hãng');
    expect(productTitle({ name: 'Dầu gội', brand: 'Tubu Tree', metaTitle: 'Dầu gội bồ kết | Tubu Tree' })).toBe('Dầu gội bồ kết chính hãng');
    expect(productTitle({ name: 'Dầu gội', brand: 'Tubu Tree', metaTitle: 'Dầu gội bồ kết — Tubu Tree' })).toBe('Dầu gội bồ kết chính hãng');
    expect(productTitle({ name: 'Dầu gội', brand: 'Tubu Tree', metaTitle: 'Dầu gội bồ kết | TUBU TREE' })).toBe('Dầu gội bồ kết chính hãng');
  });

  it('metaTitle "Tên | Nhãn" mà tên đã chứa tên nhãn: bỏ đuôi nhãn lặp (dữ liệu PROD "Nước giặt cho bé Pineboo 2,1L | Pineboo")', () => {
    expect(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: 'Nước giặt cho bé Pineboo 2,1L | Pineboo' })).toBe('Nước giặt cho bé Pineboo 2,1L chính hãng');
    expect(productTitle({ name: 'x', brand: 'Fuwa3e', metaTitle: 'Nước rửa chén Fuwa3e 500ml — FUWA3E' })).toBe('Nước rửa chén Fuwa3e 500ml chính hãng');
    expect(productTitle({ name: 'x', brand: 'BH.Nong', metaTitle: 'Xoài sấy dẻo BH.Nong | BH.Nong' })).toBe('Xoài sấy dẻo BH.Nong chính hãng');
    // Tên nhãn chỉ ở đuôi: giữ đuôi, không mất tên nhãn.
    expect(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: 'Nước giặt cho bé 2,1L | Pineboo' })).toBe('Nước giặt cho bé 2,1L | Pineboo chính hãng');
  });

  it('"chính hãng" chỉ nối khi còn chỗ (cả <title> ≤ 65 ký tự) và tiêu đề chưa có chữ đó', () => {
    expect(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: 'Nước giặt Pineboo chính hãng 2,1L' })).toBe('Nước giặt Pineboo chính hãng 2,1L');
    const name42 = 'Nước ngâm rửa thực phẩm hữu cơ Tubu 1L xxx'; // 42 ký tự: 42 + 11 + 12 = 65
    expect(name42).toHaveLength(42);
    expect(productTitle({ name: name42, brand: 'Tubu Tree' })).toBe(`${name42} chính hãng`);
    const name43 = `${name42}x`;
    expect(productTitle({ name: name43, brand: 'Tubu Tree' })).toBe(name43);
    for (const name of ['Bọt rửa bình sữa cho bé Pineboo 500ml', 'Refill Nước ngâm rửa thực phẩm Fuwa3e 10L']) {
      expect(`${productTitle({ name, brand: 'x' })} — Tubu Tree`.length).toBeLessThanOrEqual(65);
    }
  });

  it('metaTitle trống, chỉ khoảng trắng hay null: rơi về cách dựng từ tên + nhãn', () => {
    for (const metaTitle of [null, undefined, '', '   ']) {
      expect(productTitle({ name: 'Dầu gội', brand: 'Xanh Việt', metaTitle })).toBe('Dầu gội — Xanh Việt chính hãng');
    }
  });

  it('metaTitle vượt trần 65 ký tự bị cắt an toàn ở ranh giới từ, không vượt trần', () => {
    const long = Array.from({ length: 30 }, (_, i) => `từ${i}`).join(' ');
    const out = productTitle({ name: 'Dầu gội', brand: 'Xanh Việt', metaTitle: long });
    expect(out.length).toBeLessThanOrEqual(65);
    expect(out.endsWith('…')).toBe(true);
    expect(long.startsWith(out.slice(0, -1))).toBe(true);
  });

  it('metaTitle đủ ngắn: giữ nguyên, chỉ cắt khoảng trắng hai đầu', () => {
    expect(productTitle({ name: 'x', brand: 'Xanh Việt', metaTitle: '  Dầu gội bồ kết | Xanh Việt  ' })).toBe('Dầu gội bồ kết | Xanh Việt chính hãng');
  });

  it('productMetaDescription dùng metaDesc đã duyệt trước mô tả ngắn/đầy đủ; trống thì như cũ', () => {
    expect(productMetaDescription({ ...BASE, metaDesc: 'Mô tả đã duyệt.' })).toBe('Mô tả đã duyệt. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    for (const metaDesc of [null, undefined, '', '  ']) {
      expect(productMetaDescription({ ...BASE, metaDesc })).toBe('Sạch dịu nhẹ. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    }
  });

  it('mô tả ngắn soạn tự động: bỏ câu "Mua tại Tubu Tree." cũ rồi nối câu nơi bán; đủ 120 ký tự thì giữ nguyên; đã có "chính hãng" thì không lặp', () => {
    const auto = 'Nước giặt cho bé Pineboo 2,1L. Nước giặt sinh học cho bé Pineboo, quy cách 2,1L. Mua tại Tubu Tree.';
    const out = productMetaDescription({ ...BASE, metaDesc: auto });
    expect(out).toBe('Nước giặt cho bé Pineboo 2,1L. Nước giặt sinh học cho bé Pineboo, quy cách 2,1L. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    expect(out.length).toBeGreaterThanOrEqual(120);
    expect(out.length).toBeLessThanOrEqual(155);
    expect(out.match(/Tubu Tree/g)).toHaveLength(1);
    const long = 'Gel rửa chén cho máy rửa bát, sạch dầu mỡ, không để lại vệt trên ly, chiết xuất enzyme từ vỏ trái cây lên men, an toàn cho cả nhà.';
    expect(long.length).toBeGreaterThanOrEqual(120);
    expect(productMetaDescription({ ...BASE, metaDesc: long })).toBe(long);
    expect(productMetaDescription({ ...BASE, metaDesc: 'Xà bông chính hãng từ dầu dừa' })).toBe('Xà bông chính hãng từ dầu dừa. Mua tại Tubu Tree, giao nhanh toàn quốc.');
  });

  it('metaDesc vượt trần 155 ký tự bị cắt an toàn ở ranh giới từ', () => {
    const long = Array.from({ length: 80 }, (_, i) => `từ${i}`).join(' ');
    const out = productMetaDescription({ ...BASE, metaDesc: long });
    expect(out.length).toBeLessThanOrEqual(155);
    expect(out.endsWith('…')).toBe(true);
  });

  it('productJsonLd: shortDesc rỗng ("" không lọt qua ??) thì mô tả lấy từ description, rồi metaDesc, rồi dựng từ tên + nhãn; không bao giờ rỗng', () => {
    const URL = 'https://tubutree.com/san-pham/dau-goi';
    expect(productJsonLd({ ...BASE, shortDesc: '', description: '<p>Mô tả dài.</p>' }, URL).description).toBe('Mô tả dài.');
    expect(productJsonLd({ ...BASE, shortDesc: ' ', description: '', metaDesc: 'Mô tả đã duyệt.' } as ProductDetail, URL).description).toBe('Mô tả đã duyệt.');
    // JSON-LD giữ mô tả gốc, không mang câu nơi bán của thẻ meta.
    expect(productJsonLd({ ...BASE, shortDesc: null, description: '' }, URL).description).toBe('Dầu gội bồ kết — Xanh Việt.');
  });

  it('productJsonLd: nhãn trống thì brand là "Tubu Tree" (JSON-LD không có name rỗng); có sku và offers khi một phân loại', () => {
    const URL = 'https://tubutree.com/san-pham/dau-goi';
    const ld = productJsonLd({ ...BASE, brand: '  ' }, URL);
    expect(ld.brand).toEqual({ '@type': 'Brand', name: 'Tubu Tree' });
    expect(ld.sku).toBe('DG-250');
    expect(ld.offers).toMatchObject({ '@type': 'Offer', priceCurrency: 'VND' });
  });
});

describe('Review 30/11 — chỉ hứa "chính hãng"/"giao nhanh" cho hàng Tubu Tree tự bán; câu nối không bị cắt; so tên nhãn theo nguyên từ', () => {
  const TUBU = { kind: 'TUBU' as const, name: 'Tubu Tree', shippingFee: null, freeShipFrom: null };
  it('gian hàng đối tác, hàng đối tác Tubu giao hộ, gian hàng ngừng nhận đơn: tiêu đề không có "chính hãng", mô tả không nối câu', () => {
    const others = [
      { fulfilment: 'MERCHANT' as const },
      { fulfiller: { kind: 'MERCHANT' as const, name: 'Gian hàng A', shippingFee: 20000, freeShipFrom: null } },
      { fulfiller: TUBU, partnerOwned: true },
      { fulfiller: { kind: 'UNAVAILABLE' as const, name: 'Gian hàng A', shippingFee: null, freeShipFrom: null, reason: 'STORE_PAUSED' as const } },
    ];
    for (const seller of others) {
      expect(productTitle({ name: 'Dầu gội', brand: 'Xanh Việt', ...seller }), JSON.stringify(seller)).toBe('Dầu gội — Xanh Việt');
      expect(productMetaDescription({ ...BASE, ...seller }), JSON.stringify(seller)).toBe('Sạch dịu nhẹ');
    }
    expect(productTitle({ name: 'Dầu gội', brand: 'Xanh Việt', fulfiller: TUBU })).toBe('Dầu gội — Xanh Việt chính hãng');
    expect(productTitle({ name: 'Dầu gội', brand: 'Xanh Việt', fulfilment: 'TUBU' })).toBe('Dầu gội — Xanh Việt chính hãng');
  });

  it('câu nối không vừa trần thì giữ mô tả gốc (không cắt "giao nhanh toàn…")', () => {
    const d110 = `${'x'.repeat(108)}.`; // 109 ký tự: + 1 + 52 = 162 > 160
    expect(productMetaDescription({ ...BASE, shortDesc: d110 })).toBe(d110);
    const a119 = `${'y'.repeat(118)}.`;
    expect(productMetaDescription({ ...BASE, metaDesc: a119 })).toBe(a119);
    const d100 = `${'z'.repeat(99)}.`; // 100 + 1 + 52 = 153 ≤ 155
    expect(productMetaDescription({ ...BASE, metaDesc: d100 })).toBe(`${d100} Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.`);
  });

  it('"mua tại Tubu Tree" giữa câu không bị cắt; dấu ":" hay "—" cuối được bỏ trước khi chấm câu', () => {
    expect(productMetaDescription({ ...BASE, shortDesc: 'Có thể mua tại Tubu Tree' })).toBe('Có thể mua tại Tubu Tree. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    expect(productMetaDescription({ ...BASE, shortDesc: 'Gội sạch. Mua tại Tubu Tree.' })).toBe('Gội sạch. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    expect(productMetaDescription({ ...BASE, shortDesc: 'Thành phần:' })).toBe('Thành phần. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    expect(productMetaDescription({ ...BASE, shortDesc: 'Dầu gội thảo mộc —' })).toBe('Dầu gội thảo mộc. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
  });

  it('tên nhãn so theo nguyên từ: nhãn "Co" không khớp "Coconut", nhãn "Nong" không khớp "Nông"', () => {
    expect(productTitle({ name: 'x', brand: 'Nong', metaTitle: 'Gạo Nông sản sạch | Nong' })).toBe('Gạo Nông sản sạch | Nong chính hãng');
    expect(productTitle({ name: 'Coconut oil 500ml', brand: 'Co' })).toBe('Coconut oil 500ml — Co chính hãng');
    expect(productTitle({ name: 'Dầu dừa Co 500ml', brand: 'Co' })).toBe('Dầu dừa Co 500ml chính hãng');
  });

  it('"chính hãng" dạng NFD hay không dấu đã có thì không nối thêm', () => {
    const nfd = 'Nước giặt chính hãng'.normalize('NFD');
    expect(productTitle({ name: nfd, brand: 'Tubu Tree' })).toBe(nfd);
    expect(productTitle({ name: 'Nuoc giat chinh hang 1L', brand: 'Tubu Tree' })).toBe('Nuoc giat chinh hang 1L');
  });
});

describe('brandMetaDescription (S2)', () => {
  it('khẩu hiệu → câu giới thiệu → dựng từ tên (+ xuất xứ)', () => {
    const tail = 'Mua sản phẩm Hector tại Tubu Tree, giao nhanh toàn quốc.';
    expect(brandMetaDescription({ name: 'Hector', tagline: 'Sống xanh', story: 'dài' })).toBe(`Sống xanh. ${tail}`);
    expect(brandMetaDescription({ name: 'Hector', tagline: '', story: '<p>Câu chuyện nhãn.</p>' })).toBe(`Hector: Câu chuyện nhãn. ${tail}`);
    expect(brandMetaDescription({ name: 'Hector', tagline: null, story: null, origin: 'Đà Lạt' })).toBe(`Hector đến từ Đà Lạt — thương hiệu sống xanh. ${tail}`);
    expect(brandMetaDescription({ name: 'Hector' })).toBe(`Hector — thương hiệu sống xanh. ${tail}`);
    expect(brandMetaDescription({ name: 'Hector', isVerified: true })).toBe('Hector — thương hiệu sống xanh. Mua sản phẩm Hector chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    expect(brandMetaDescription({ name: 'H', story: 'x '.repeat(300) }).length).toBeLessThanOrEqual(160);
    expect(brandMetaDescription({ name: 'Hector', tagline: 'Sống xanh:' })).toBe(`Sống xanh. ${tail}`);
    // Khẩu hiệu 116 ký tự: câu nối không vừa 160 thì giữ nguyên khẩu hiệu, không cắt câu nối giữa chừng.
    const t116 = 'a'.repeat(116);
    expect(brandMetaDescription({ name: 'Hector Nguyên Bản Thiên Nhiên', tagline: t116 })).toBe(t116);
    const story = 'Hector làm trà thảo mộc từ vườn Đà Lạt, sấy lạnh giữ hương, đóng túi giấy tái chế, không chất bảo quản, phù hợp cho cả nhà dùng mỗi ngày.';
    expect(brandMetaDescription({ name: 'Hector', tagline: story })).toBe(story);
  });
});

describe('breadcrumbJsonLd (S5)', () => {
  it('URL tuyệt đối, position từ 1; mục không có href thì không có item', () => {
    const ld = breadcrumbJsonLd([{ name: 'Trang chủ', href: '/' }, { name: 'Nhãn', href: '/san-pham?brand=A%20B' }, { name: 'SP' }]);
    expect(ld).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Trang chủ', item: 'https://tubutree.com/' },
        { '@type': 'ListItem', position: 2, name: 'Nhãn', item: 'https://tubutree.com/san-pham?brand=A%20B' },
        { '@type': 'ListItem', position: 3, name: 'SP' },
      ],
    });
  });
});

describe('W91 — metaTitle bị cắt giữa câu và mô tả lặp tên (bao-cao SEO §3 mục 2, 3)', () => {
  const NAME = 'Dầu gội bồ kết Xanh Việt 500ml';
  it('metaTitle kết thúc bằng từ nối dở dang ("– Cho", "bổ", "gồm") thì bỏ, dùng tiêu đề dựng từ tên', () => {
    for (const cut of ['Dầu gội bồ kết Giảm Gãy Rụng 500ml – Cho', 'Viên uống 50ml x 10 bổ', 'Combo 400g gồm', 'Dầu gội Xanh Việt và', 'Dầu gội Xanh Việt -']) {
      expect(productTitle({ name: NAME, brand: 'Tubu Tree', metaTitle: cut, partnerOwned: true }), cut).toBe(NAME);
    }
  });
  it('metaTitle trọn câu vẫn được giữ nguyên', () => {
    expect(productTitle({ name: NAME, brand: 'Tubu Tree', metaTitle: 'Dầu gội bồ kết 500ml cho tóc yếu', partnerOwned: true })).toBe('Dầu gội bồ kết 500ml cho tóc yếu');
  });
  it('mô tả mở đầu bằng đúng tên sản phẩm rồi lặp lại tên ở câu sau thì bỏ câu đầu', () => {
    const shortDesc = 'Nước giặt cho bé Pineboo 2,1L. Nước giặt sinh học cho bé Pineboo giặt sạch vết sữa, mềm vải, không để lại mùi hoá chất gắt.';
    const out = productMetaDescription({ name: 'Nước giặt cho bé Pineboo 2,1L', brand: 'Pineboo', shortDesc, description: '', partnerOwned: true });
    expect(out.startsWith('Nước giặt sinh học cho bé Pineboo giặt sạch')).toBe(true);
    expect(out).not.toContain('2,1L. Nước giặt');
  });
  it('mô tả chỉ có tên (không còn gì sau câu đầu) giữ nguyên', () => {
    expect(productMetaDescription({ name: 'Xịt tràm 150ml', brand: 'Tubu Tree', shortDesc: 'Xịt tràm 150ml.', description: '', partnerOwned: true })).toBe('Xịt tràm 150ml.');
  });
});

describe('shareCardDescription (tubu-w119): thẻ chia sẻ Zalo/Facebook hiện giá', () => {
  const v = (id: string, retail: number, sale: number | null = null) => ({ id, sku: id, name: id, retailPrice: retail, salePrice: sale, stock: 3 });
  it('một phân loại: "Giá X"; dùng giá đang bán (sale) khi có', () => {
    expect(shareCardDescription({ variations: [v('a', 200000, 150000)] }, 'Sạch dịu nhẹ.')).toBe('Giá 150.000đ. Sạch dịu nhẹ.');
    expect(shareCardDescription({ variations: [v('a', 200000)] }, 'Sạch dịu nhẹ.')).toBe('Giá 200.000đ. Sạch dịu nhẹ.');
  });
  it('nhiều phân loại: "Giá từ <thấp nhất>", bằng nhau thì "Giá"', () => {
    expect(shareCardDescription({ variations: [v('a', 90000), v('b', 250000, 120000)] }, 'Mô tả.')).toBe('Giá từ 90.000đ. Mô tả.');
    expect(shareCardDescription({ variations: [v('a', 90000), v('b', 90000)] }, 'Mô tả.')).toBe('Giá 90.000đ. Mô tả.');
  });
  it('giá lỗi (0đ, ≤ 1.000đ) không lên thẻ: bỏ phân loại đó; không còn giá nào thì chỉ có mô tả', () => {
    expect(shareCardDescription({ variations: [v('a', 880), v('b', 120000)] }, 'Mô tả.')).toBe('Giá 120.000đ. Mô tả.');
    expect(shareCardDescription({ variations: [v('a', 0), v('b', 880)] }, 'Mô tả.')).toBe('Mô tả.');
    expect(shareCardDescription({ variations: [] }, 'Mô tả.')).toBe('Mô tả.');
  });
  it('chỉ tính phân loại còn hàng (giá thấp nhất mà khách mua được); hết cả thì lùi về mọi phân loại', () => {
    const out = (stock: number) => ({ ...v('x', 90000), stock });
    expect(shareCardDescription({ variations: [out(0), { ...v('b', 250000), stock: 5 }] }, 'Mô tả.')).toBe('Giá 250.000đ. Mô tả.');
    expect(shareCardDescription({ variations: [out(0), { ...v('b', 250000), stock: 0 }] }, 'Mô tả.')).toBe('Giá từ 90.000đ. Mô tả.');
  });
  it('dài thì cắt ở ranh giới từ trong 200 ký tự, dòng giá luôn còn nguyên', () => {
    const out = shareCardDescription({ variations: [v('a', 150000)] }, 'từ '.repeat(120));
    expect(out.startsWith('Giá 150.000đ. từ')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(200);
  });
});

describe('cờ seo.hide_genuine_claim (TB-39): bật thì thẻ meta không có "chính hãng", tắt thì như cũ', () => {
  const HIDE = { hideGenuineClaim: true };
  const noGenuine = (t: string) => expect(t).not.toMatch(/chính hãng|chinh hang/i);

  it('tắt (hoặc không truyền) = đúng như trước: hàng Tubu Tree tự bán vẫn có "chính hãng"', () => {
    expect(productTitle({ name: 'Xịt tràm 150ml', brand: 'Tubu Tree' }, { hideGenuineClaim: false })).toBe('Xịt tràm 150ml chính hãng');
    expect(productTitle({ name: 'Xịt tràm 150ml', brand: 'Tubu Tree' }, {})).toBe(productTitle({ name: 'Xịt tràm 150ml', brand: 'Tubu Tree' }));
    expect(productMetaDescription({ ...BASE, shortDesc: '', description: '<p>Mô tả   dài.</p>' }, { hideGenuineClaim: false })).toBe(
      productMetaDescription({ ...BASE, shortDesc: '', description: '<p>Mô tả   dài.</p>' }),
    );
    expect(brandMetaDescription({ name: 'Xanh Việt', tagline: 'Sạch', isVerified: true }, { hideGenuineClaim: false })).toBe(brandMetaDescription({ name: 'Xanh Việt', tagline: 'Sạch', isVerified: true }));
  });

  it('bật: tiêu đề tự dựng không nối "chính hãng"', () => {
    expect(productTitle({ name: 'Xịt tràm 150ml', brand: 'Tubu Tree' }, HIDE)).toBe('Xịt tràm 150ml');
    expect(productTitle({ name: 'Dầu gội', brand: 'Xanh Việt' }, HIDE)).toBe('Dầu gội — Xanh Việt');
  });

  it('bật: tiêu đề đã duyệt có sẵn chữ đó cũng được bỏ, gọn dấu cách và dấu câu', () => {
    const t = productTitle({ name: 'x', brand: 'Tubu Tree', metaTitle: 'Dầu gội bồ kết chính hãng giá tốt' }, HIDE);
    expect(t).toBe('Dầu gội bồ kết giá tốt');
    noGenuine(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: 'Nước giặt Pineboo chinh hang, 2,1L' }, HIDE));
  });

  it('bật: mô tả tự dựng không có "chính hãng" nhưng vẫn nối câu nơi bán', () => {
    const d = productMetaDescription({ ...BASE, shortDesc: '', description: '<p>Mô tả   dài.</p>' }, HIDE);
    noGenuine(d);
    expect(d).toBe('Mô tả dài. Mua tại Tubu Tree, giao nhanh toàn quốc.');
    noGenuine(productMetaDescription({ ...BASE, shortDesc: null, description: '' }, HIDE));
  });

  it('bật: mô tả đã duyệt có sẵn chữ đó cũng được bỏ', () => {
    const d = productMetaDescription({ ...BASE, metaDesc: 'Hàng chính hãng, giao nhanh. '.repeat(6) }, HIDE);
    noGenuine(d);
    expect(d.length).toBeGreaterThan(0);
  });

  it('bật: thương hiệu đã xác minh không có "chính hãng" trong mô tả meta', () => {
    const b = { name: 'Xanh Việt', tagline: 'Sạch', isVerified: true };
    expect(brandMetaDescription(b)).toContain('chính hãng');
    noGenuine(brandMetaDescription(b, HIDE));
    expect(brandMetaDescription(b, HIDE)).toContain('Mua sản phẩm Xanh Việt tại Tubu Tree');
  });

  it('bật: chữ viết hoa, khoảng trắng không ngắt, hai dấu cách đều bị bỏ; ngoặc rỗng gọn đi; không đụng chữ không có lời hứa', () => {
    noGenuine(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: 'Nước giặt Pineboo CHÍNH HÃNG 2,1L' }, HIDE));
    noGenuine(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: 'Nước giặt Pineboo chính\u00a0hãng 2,1L' }, HIDE));
    noGenuine(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: 'Nước giặt Pineboo chính  hãng 2,1L' }, HIDE));
    expect(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: 'Serum (chính hãng) 30ml' }, HIDE)).toBe('Serum 30ml');
    expect(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: '-50% Dầu gội Pineboo' }, HIDE)).toBe('-50% Dầu gội Pineboo');
    // "không chính hãng" là cảnh báo hàng giả, không phải lời hứa: giữ nguyên.
    expect(productMetaDescription({ ...BASE, metaDesc: 'Cảnh giác hàng không chính hãng khi mua ở nơi lạ, chỉ mua tại cửa hàng uy tín của nhãn để chắc chắn về nguồn gốc và chất lượng.' }, HIDE)).toContain('không chính hãng');
  });

  it('bật: "không  chính hãng" (hai dấu cách), "không phải chính hãng" giữ nguyên; dấu gạch treo ở cuối được bỏ', () => {
    expect(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: 'Nước giặt không  chính hãng' }, HIDE)).toMatch(/không\s+chính hãng/);
    expect(productTitle({ name: 'x', brand: 'Pineboo', metaTitle: 'Nước giặt không phải chính hãng' }, HIDE)).toContain('không phải chính hãng');
    expect(productTitle({ name: 'x', brand: 'Tubu Tree', metaTitle: 'Dầu gội bồ kết — chính hãng' }, HIDE)).toBe('Dầu gội bồ kết');
  });
});

