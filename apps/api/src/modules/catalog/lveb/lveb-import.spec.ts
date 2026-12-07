import { crawlLveb, planLvebProducts, renderAuditMarkdown, type FetchText } from './lveb-import';
import { normalizeLvebImage, occasionsForCollections, parseCollectionCards, parseCollectionLinks, parseProductPage, parseVnd } from './lveb-parser';

const CARD = (slug: string, title: string, price: string, img = '//cdn.lavieestbelle.vn/media/images/products/102026/a.jpg') =>
  `<div class="product-item-wrapper [&amp;>*]:h-full"><div class="product product-item"><a class="block img" href=/products/${slug} title="${title}"><figure><img class="aspect-3/4" src=${img} alt="${title}"></figure></a><h3 class="product-title"><a href=/products/${slug} title="${title}">${title}</a></h3><div class="product-price"><ins class=new-price>${price}</ins></div></div></div>`;

const PRODUCT_PAGE = (name: string, price: string, extra = '') =>
  `<html><script type="application/ld+json">{"@type":"Florist","name":"x"}</script><script type="application/ld+json">{"@type":"Product","name":"${name}","image":"/media/images/products/102026/main.jpg","description":"${name}","sku":"PCK-1","category":"Hoa tươi > Bó hoa > ${name}","offers":{"price":"${price}","availability":"https://schema.org/InStock"}${extra}}</script><img src="//cdn.lavieestbelle.vn/media/images/products/102026/g2.jpg"><div class="swiper-slide"><img src="//cdn.lavieestbelle.vn/media/images/products/102026/related.jpg"></div></html>`;

describe('lveb-parser', () => {
  it('parseVnd: dạng 6.000.000 ₫ và thực thể HTML; rỗng/0 là null', () => {
    expect(parseVnd('6.000.000 &#x20AB;')).toBe(6000000);
    expect(parseVnd('95.000 ₫')).toBe(95000);
    expect(parseVnd('')).toBeNull();
    expect(parseVnd('0 ₫')).toBeNull();
    expect(parseVnd('12345678901')).toBeNull();
  });

  it('normalizeLvebImage: chỉ ảnh sản phẩm của cửa hàng, ép https và host CDN', () => {
    expect(normalizeLvebImage('//cdn.lavieestbelle.vn/media/images/products/1/a.jpg')).toBe('https://cdn.lavieestbelle.vn/media/images/products/1/a.jpg');
    expect(normalizeLvebImage('/media/images/products/1/a.jpg')).toBe('https://cdn.lavieestbelle.vn/media/images/products/1/a.jpg');
    for (const bad of ['http://cdn.lavieestbelle.vn/media/images/products/1/a.jpg', 'https://evil.com/media/images/products/1/a.jpg', '//cdn.lavieestbelle.vn/media/uploads/logo.png', 'javascript:alert(1)']) {
      expect(normalizeLvebImage(bad)).toBeNull();
    }
  });

  it('parseCollectionCards: tên, giá, ảnh; bỏ trùng', () => {
    const cards = parseCollectionCards(CARD('rose', 'Rose', '1.000.000 &#x20AB;') + CARD('rose', 'Rose', '1.000.000 &#x20AB;') + CARD('lily', 'Lily', '2.500.000 &#x20AB;'));
    expect(cards.map((c) => [c.slug, c.title, c.priceVnd, c.images.length])).toEqual([['rose', 'Rose', 1000000, 1], ['lily', 'Lily', 2500000, 1]]);
  });

  it('parseProductPage: lấy JSON-LD Product, bỏ ảnh khối liên quan, cắt tên khỏi đường danh mục', () => {
    const p = parseProductPage(PRODUCT_PAGE('Ceryneian Stem', '6000000'), 'ceryneian-stem')!;
    expect(p).toMatchObject({ name: 'Ceryneian Stem', priceVnd: 6000000, sku: 'PCK-1', inStock: true, description: '', categoryPath: ['Hoa tươi', 'Bó hoa'] });
    expect(p.images).toEqual(['https://cdn.lavieestbelle.vn/media/images/products/102026/main.jpg', 'https://cdn.lavieestbelle.vn/media/images/products/102026/g2.jpg']);
  });

  it('parseProductPage: trang lỗi hoặc không có Product là null', () => {
    expect(parseProductPage('<html>404</html>', 'x')).toBeNull();
    expect(parseProductPage('<script type="application/ld+json">{not json</script>', 'x')).toBeNull();
  });

  it('parseCollectionLinks và dịp tặng', () => {
    const html = '<a href=/collections/bo-hoa title="Bó hoa"><a href=/collections/ke-hoa-chia-buon title="Kệ hoa chia buồn">';
    expect(parseCollectionLinks(html)).toEqual([{ slug: 'bo-hoa', title: 'Bó hoa' }, { slug: 'ke-hoa-chia-buon', title: 'Kệ hoa chia buồn' }]);
    expect(occasionsForCollections(['ke-hoa-chia-buon', 'khong-co'])).toEqual(['Chia buồn']);
  });
});

describe('crawlLveb + planLvebProducts', () => {
  const pages: Record<string, string> = {
    'https://lavieestbelle.vn/': '<a href=/collections/bo-hoa title="Bó hoa">',
    'https://lavieestbelle.vn/collections/bo-hoa': CARD('rose', 'Rose', '1.000.000 &#x20AB;'),
    // Trang 2 trả gộp trang 1 + thẻ mới; trang 3 không thêm gì thì dừng.
    'https://lavieestbelle.vn/collections/bo-hoa?page=2': CARD('rose', 'Rose', '1.000.000 &#x20AB;') + CARD('noimg', 'NoImg', '1.000.000 &#x20AB;'),
    'https://lavieestbelle.vn/collections/bo-hoa?page=3': CARD('rose', 'Rose', '1.000.000 &#x20AB;') + CARD('noimg', 'NoImg', '1.000.000 &#x20AB;'),
    'https://lavieestbelle.vn/products/rose': PRODUCT_PAGE('Rose', '1000000'),
    'https://lavieestbelle.vn/products/noimg': PRODUCT_PAGE('NoImg', '500000').replace(/<img[^>]*>/g, '').replace('"image":"/media/images/products/102026/main.jpg",', ''),
  };
  const calls: string[] = [];
  const fetchText: FetchText = async (url) => {
    calls.push(url);
    return url in pages ? { status: 200, text: pages[url]! } : { status: 404, text: '' };
  };

  it('phân trang tới khi hết thẻ mới, mỗi sản phẩm một lần, chỉ đường dẫn cho phép', async () => {
    const crawl = await crawlLveb(fetchText);
    expect(crawl.collections[0]!.productSlugs).toEqual(['rose', 'noimg']);
    expect(crawl.products.map((p) => p.slug)).toEqual(['rose', 'noimg']);
    expect(calls.every((u) => /^https:\/\/lavieestbelle\.vn\/(?:$|collections\/|products\/)/.test(u))).toBe(true);
    expect(crawl.failures).toEqual([]);
  });

  it('plan: khoá ổn định theo slug (chạy lại không nhân đôi), bỏ sản phẩm thiếu ảnh, đối tác LAVIEESTBELLE', async () => {
    const crawl = await crawlLveb(fetchText);
    const a = planLvebProducts(crawl.products);
    const b = planLvebProducts(crawl.products);
    expect(a).toEqual(b);
    expect(a.items).toHaveLength(1);
    expect(a.items[0]).toMatchObject({ sku: 'LVEB-rose', slug: 'lveb-rose', basePrice: 1000000, fulfilment: 'MERCHANT', fulfillmentPartner: 'LAVIEESTBELLE', description: 'Rose' });
    expect(a.items[0]!.tags).toEqual(expect.arrayContaining(['Hoa tươi', 'Bó hoa', 'Sinh nhật', 'dip-sinh-nhat']));
    expect(a.skipped).toEqual([{ slug: 'noimg', reason: 'no_image' }]);
  });

  it('báo cáo audit có count, danh mục, mẫu, thiếu ảnh', async () => {
    const crawl = await crawlLveb(fetchText);
    const md = renderAuditMarkdown(crawl, planLvebProducts(crawl.products), new Date('2026-12-07T00:00:00Z'));
    expect(md).toContain('count (sản phẩm đọc được): 2');
    expect(md).toContain('thiếu ảnh: 1 (noimg)');
    expect(md).toContain('| Rose |');
  });

  it('trang chủ lỗi thì ném lỗi, không trả kết quả rỗng giả', async () => {
    await expect(crawlLveb(async () => ({ status: 503, text: '' }))).rejects.toThrow('503');
  });
});
