import type { ChodeliMenuClient } from '../chodeli/chodeli-client';
import { fetchChodeliFeed, fetchLvebFeed, lvebFetchText } from './partner-sync.sources';

const ERP_ID = 'cm5rau01a1b2c3d4e5f6g7h8';
const row = (over: Record<string, unknown> = {}) => ({
  sku: ERP_ID,
  name: 'Rau muống',
  category: 'Rau củ',
  unit: 'kg',
  price: 25_000,
  shortDescription: 'Rau tươi',
  description: 'Rau muống tươi mỗi ngày',
  imageUrl: 'https://erp.example.vn/api/products/image/a.webp',
  images: ['https://erp.example.vn/api/products/image/a.webp', 'http://erp.example.vn/b.webp', 'javascript:alert(1)'],
  isIllustrativeImage: false,
  isBuyForMe: false,
  catalogType: 'STANDARD',
  updatedAt: '2026-12-20T00:00:00.000Z',
  ...over,
});
const client = (body: unknown) => ({ fetchB2cCatalog: jest.fn(async () => body) }) as unknown as ChodeliMenuClient;

describe('fetchChodeliFeed (GET /api/public/b2c-catalog)', () => {
  it('chỉ dòng STANDARD; SKU = CDL-<Product.id>; ảnh chỉ https', async () => {
    const f = await fetchChodeliFeed(client({ branch: 'HCM', items: [row(), row({ sku: 'MHX1', catalogType: 'MUA_HO' }), row({ sku: 'cmother1', catalogType: 'LẠ' })] }), 'HCM');
    expect(f.items).toHaveLength(1);
    expect(f.items[0]).toEqual(
      expect.objectContaining({ key: ERP_ID, sku: `CDL-${ERP_ID}`, unit: 'kg', price: 25_000, inStock: true, images: ['https://erp.example.vn/api/products/image/a.webp'], slugBase: `cdl-${ERP_ID}` }),
    );
    expect(f.complete).toBe(true);
  });

  it.each<[string, Record<string, unknown>, boolean]>([
    ['nói rõ không có ảnh', { imageUrl: null, images: [] }, false],
    ['có ảnh nhưng không phải https', { imageUrl: 'http://erp.example.vn/a.webp', images: [] }, true],
    ['thiếu hẳn trường ảnh', { imageUrl: undefined, images: undefined }, true],
    ['gửi imageUrl sai kiểu', { imageUrl: { url: 'https://erp.example.vn/a.webp' }, images: [] }, true],
    ['gửi images sai kiểu', { imageUrl: null, images: { 0: 'https://erp.example.vn/a.webp' } }, true],
  ])('ảnh rỗng vì ERP %s', async (_name, over, unreadable) => {
    const [first] = (await fetchChodeliFeed(client({ branch: 'HCM', items: [row(over)] }), 'HCM')).items;
    expect([first!.images, first!.photoUnreadable === true]).toEqual([[], unreadable]);
  });

  it('không mang theo phí Mua hộ, giá vốn, NCC dù ERP có lỡ gửi', async () => {
    const f = await fetchChodeliFeed(client({ branch: 'HCM', items: [row({ buyForMeFeePct: 0.12, mhEstCost: 9000, mhSupplierId: 'ncc1', costPrice: 8000 })] }), 'HCM');
    const text = JSON.stringify(f);
    for (const leak of ['buyForMeFeePct', 'mhEstCost', 'mhSupplierId', 'costPrice', '0.12', '9000', 'ncc1', '8000']) expect(text).not.toContain(leak);
  });

  it('giá hỏng: bỏ dòng nhưng coi là có mặt (không ẩn); mã trùng: bỏ cả hai, coi là có mặt', async () => {
    const f = await fetchChodeliFeed(client({ branch: 'HCM', items: [row({ price: 12_499.5 }), row({ sku: 'cmdup0001' }), row({ sku: 'cmdup0001' })] }), 'HCM');
    expect(f.items).toEqual([]);
    expect(f.unreadable.sort()).toEqual([`CDL-${ERP_ID}`, 'CDL-cmdup0001']);
    expect(f.rejected.map((r) => r.reason).sort()).toEqual(['DUPLICATE_KEY', 'DUPLICATE_KEY', 'PRICE_INVALID']);
    expect(f.complete).toBe(true);
  });

  it('dòng không nhận ra mã: nguồn không trọn (lượt này không ẩn món nào)', async () => {
    const f = await fetchChodeliFeed(client({ branch: 'HCM', items: [row(), { name: 'thiếu mã' }] }), 'HCM');
    expect(f.complete).toBe(false);
  });

  it('dòng Mua hộ là có mặt ở nguồn (không ẩn), nhưng không cấp giá', async () => {
    const f = await fetchChodeliFeed(client({ branch: 'HCM', items: [row(), row({ sku: 'cmmuaho00000abcd1234', catalogType: 'MUA_HO' })] }), 'HCM');
    expect(f.items.map((i) => i.key)).toEqual([ERP_ID]);
    expect(f.unreadable).toEqual(['CDL-cmmuaho00000abcd1234']);
    expect(f.rejected).toEqual([]);
    expect(f.complete).toBe(true);
  });

  it('dòng Mua hộ không có mã: không biết món nào có mặt, nguồn không trọn', async () => {
    const f = await fetchChodeliFeed(client({ branch: 'HCM', items: [row(), { catalogType: 'MUA_HO', name: 'x' }] }), 'HCM');
    expect(f.complete).toBe(false);
    expect(f.items).toHaveLength(1);
  });

  it('dòng Mua hộ sai khuôn: bỏ qua, nguồn hàng thường vẫn trọn', async () => {
    const f = await fetchChodeliFeed(client({ branch: 'HCM', items: [row(), { catalogType: 'MUA_HO', sku: 'MH1' }] }), 'HCM');
    expect(f.complete).toBe(true);
    expect(f.items).toHaveLength(1);
  });

  it('vỏ sai khuôn hoặc sai chi nhánh: ném, không bao giờ đọc thành "hết món"', async () => {
    await expect(fetchChodeliFeed(client({ items: [] }), 'HCM')).rejects.toThrow('sai khuôn');
    await expect(fetchChodeliFeed(client({ branch: 'HN', items: [] }), 'HCM')).rejects.toThrow('chi nhánh');
  });
});

const CARD = (slug: string) =>
  `<div class="product-item-wrapper"><a href=/products/${slug} title="${slug}"><img src=//cdn.lavieestbelle.vn/media/images/products/1/${slug}.jpg></a><h3 class="product-title"><a href=/products/${slug}>${slug}</a></h3><ins class=new-price>1.000.000 &#x20AB;</ins></div>`;
const PAGE = (name: string, price: string, availability = 'InStock') =>
  `<script type="application/ld+json">{"@type":"Product","name":"${name}","image":"/media/images/products/1/${name}.jpg","description":"Bó ${name}","category":"Hoa tươi > Bó hoa > ${name}","offers":{"price":"${price}","availability":"https://schema.org/${availability}"}}</script>`;

// Rút từ trang thật đọc ngày 28/12/2026: mọi trang danh mục tự khai tổng số món, danh mục rỗng có thêm khối "Đang cập nhật".
const TOTAL = (n: number) => `<div id=list-filter><script>var totalitem='${n}';</script>`;

describe('fetchLvebFeed (web lavieestbelle.vn)', () => {
  const pages: Record<string, string> = {
    'https://lavieestbelle.vn/': '<a href=/collections/bo-hoa title="Bó hoa">',
    'https://lavieestbelle.vn/collections/bo-hoa': TOTAL(4) + CARD('rose') + CARD('lily'),
    'https://lavieestbelle.vn/collections/bo-hoa?page=2': TOTAL(4) + CARD('rose') + CARD('lily') + CARD('tulip') + CARD('contact'),
    'https://lavieestbelle.vn/products/rose': PAGE('rose', '1000000'),
    'https://lavieestbelle.vn/products/lily': PAGE('lily', '800000', 'OutOfStock'),
    'https://lavieestbelle.vn/products/contact': PAGE('contact', ''),
  };
  const fetchText = async (url: string) => (url in pages ? { status: 200, text: pages[url]! } : { status: 500, text: '' });

  it('giá + còn/hết từ JSON-LD; trang lỗi và giá "Liên hệ" thành "có mặt nhưng không đọc được"', async () => {
    const f = await fetchLvebFeed(fetchText);
    expect(f.items.map((i) => [i.sku, i.price, i.inStock])).toEqual([
      ['LVEB-rose', 1_000_000, true],
      ['LVEB-lily', 800_000, false],
    ]);
    expect(f.items[0]).toEqual(expect.objectContaining({ unit: null, slugBase: 'lveb-rose', images: ['https://cdn.lavieestbelle.vn/media/images/products/1/rose.jpg'] }));
    expect(f.items[0]!.tags).toContain('hoa-tuoi-hcm');
    expect(f.unreadable.sort()).toEqual(['LVEB-contact', 'LVEB-tulip']);
    expect(f.rejected).toEqual([
      { key: 'contact', reason: 'PRICE_INVALID' },
      { key: 'tulip', reason: 'PAGE_UNREADABLE' },
    ]);
    expect(f.complete).toBe(true);
  });

  it('món mới mang sẵn thẻ dịp; món chia buồn nằm cả ở bộ sưu tập dịp vui vẫn chỉ mang thẻ chia buồn', async () => {
    const both: Record<string, string> = {
      ...pages,
      'https://lavieestbelle.vn/': '<a href=/collections/bo-hoa title="Bó hoa"><a href=/collections/ke-hoa-chia-buon title="Kệ hoa chia buồn">',
      'https://lavieestbelle.vn/collections/ke-hoa-chia-buon': TOTAL(1) + CARD('lily'),
    };
    const f = await fetchLvebFeed(async (url) => (url in both ? { status: 200, text: both[url]! } : { status: 500, text: '' }));
    const tags = (sku: string) => f.items.find((i) => i.sku === sku)!.tags;
    expect(tags('LVEB-rose')).toEqual(expect.arrayContaining(['Sinh nhật', 'dip-sinh-nhat']));
    expect(tags('LVEB-lily')).toEqual(expect.arrayContaining(['Chia buồn', 'dip-chia-buon']));
    for (const happy of ['Sinh nhật', 'dip-sinh-nhat']) expect(tags('LVEB-lily')).not.toContain(happy);
  });

  it('không đọc trọn bộ sưu tập chia buồn: món mới không mang thẻ dịp vui nào', async () => {
    const home = '<a href=/collections/bo-hoa title="Bó hoa"><a href=/collections/ke-hoa-chia-buon title="Kệ hoa chia buồn">';
    for (const res of [{ status: 503, text: '' }, { status: 200, text: '<html></html>' }]) {
      const f = await fetchLvebFeed(async (url) => (url.includes('ke-hoa-chia-buon') ? res : url === 'https://lavieestbelle.vn/' ? { status: 200, text: home } : fetchText(url)));
      expect(f.items.length).toBeGreaterThan(0);
      for (const i of f.items) for (const happy of ['Sinh nhật', 'dip-sinh-nhat']) expect(i.tags).not.toContain(happy);
    }
  });

  it('trang danh mục lỗi: nguồn không trọn', async () => {
    const broken = async (url: string) => (url.endsWith('/collections/bo-hoa') ? { status: 503, text: '' } : fetchText(url));
    expect((await fetchLvebFeed(broken)).complete).toBe(false);
  });

  it('trang danh mục trả 200 nhưng không có thẻ sản phẩm (trang chặn tạm, đổi giao diện): nguồn không trọn', async () => {
    const empty = async (url: string) => (url.includes('/collections/bo-hoa') ? { status: 200, text: '<html><body>Vui lòng thử lại</body></html>' } : fetchText(url));
    expect((await fetchLvebFeed(empty)).complete).toBe(false);
  });

  const EMPTY = `${TOTAL(0)}<div class=empty-wrapper><p class=empty-text>&#x110;ang c&#x1EAD;p nh&#x1EAD;t</div>`;
  const EMPTY_URL = 'https://lavieestbelle.vn/collections/qua-tang-nghe-thuat';
  const withSecond = (second: { status: number; text: string }) => async (url: string) =>
    url === 'https://lavieestbelle.vn/'
      ? { status: 200, text: `${pages[url]!}<a href=/collections/qua-tang-nghe-thuat title="Quà tặng nghệ thuật">` }
      : url.startsWith(EMPTY_URL)
        ? second
        : fetchText(url);

  it('danh mục rỗng thật (trang khai 0 món): nguồn vẫn trọn, không ghi lỗi', async () => {
    const f = await fetchLvebFeed(withSecond({ status: 200, text: EMPTY }));
    expect(f.complete).toBe(true);
    expect(f.errors).toEqual([{ url: 'https://lavieestbelle.vn/products/tulip', reason: 'HTTP 500' }]);
  });

  it.each([
    ['bị chặn', { status: 200, text: '<html>Vui lòng thử lại</html>' }, 'không thấy thẻ sản phẩm nào'],
    ['khai 0 món nhưng không có khối báo trống', { status: 200, text: TOTAL(0) }, 'không thấy thẻ sản phẩm nào'],
    ['đổi giao diện: khai 12 món mà không đọc được thẻ nào', { status: 200, text: TOTAL(12) }, 'đọc được 0/12 món'],
    ['lỗi máy chủ', { status: 503, text: '' }, 'HTTP 503'],
  ])('danh mục %s: nguồn không trọn, báo cáo có địa chỉ và lý do', async (_name, res, reason) => {
    const f = await fetchLvebFeed(withSecond(res));
    expect(f.complete).toBe(false);
    expect(f.errors![0]).toEqual({ url: EMPTY_URL, reason });
  });

  it('trang sau của danh mục bị chặn (200, không có thẻ): đọc thiếu so với số trang khai, nguồn không trọn', async () => {
    const f = await fetchLvebFeed(async (url) => {
      if (url === EMPTY_URL) return { status: 200, text: TOTAL(3) + CARD('rose') + CARD('lily') };
      return withSecond({ status: 200, text: '<html>Vui lòng thử lại</html>' })(url);
    });
    expect(f.complete).toBe(false);
    expect(f.errors![0]).toEqual({ url: EMPTY_URL, reason: 'đọc được 2/3 món' });
  });

  it('trang sau khai tổng tụt về 0: giữ tổng lớn nhất đã thấy, nguồn không trọn', async () => {
    const f = await fetchLvebFeed(async (url) => {
      if (url === EMPTY_URL) return { status: 200, text: TOTAL(3) + CARD('rose') + CARD('lily') };
      return withSecond({ status: 200, text: EMPTY })(url);
    });
    expect(f.complete).toBe(false);
    expect(f.errors![0]).toEqual({ url: EMPTY_URL, reason: 'đọc được 2/3 món' });
  });

  it('có thẻ nhưng trang không khai tổng (đổi giao diện): không đối chiếu được, nguồn không trọn', async () => {
    const f = await fetchLvebFeed(withSecond({ status: 200, text: CARD('rose') + CARD('lily') }));
    expect(f.complete).toBe(false);
    expect(f.errors![0]).toEqual({ url: EMPTY_URL, reason: 'trang không khai tổng số món' });
  });

  it('danh mục hơn 30 trang (hoa-tuoi khai 409 món): đọc đủ, dừng ngay khi đủ số', async () => {
    const urls: string[] = [];
    const slugs = Array.from({ length: 409 }, (_, i) => `hoa-${i}`);
    const f = await fetchLvebFeed(async (url) => {
      if (url === 'https://lavieestbelle.vn/') return { status: 200, text: pages[url]! };
      if (url.includes('/products/')) return { status: 200, text: PAGE(url.split('/').pop()!, '1000000') };
      urls.push(url);
      const page = Number(new URL(url).searchParams.get('page') ?? 1);
      return { status: 200, text: TOTAL(409) + slugs.slice(0, page * 12).map(CARD).join('') };
    });
    expect(f.items).toHaveLength(409);
    expect(f.complete).toBe(true);
    expect(urls).toHaveLength(35);
  });

  it('menu không còn danh mục nào: nguồn không trọn, nêu trang chủ', async () => {
    const f = await fetchLvebFeed(async () => ({ status: 200, text: '<html></html>' }));
    expect(f.complete).toBe(false);
    expect(f.errors).toEqual([{ url: 'https://lavieestbelle.vn/', reason: 'không thấy danh mục nào trên menu' }]);
  });

  it('lvebFetchText: GET, không theo chuyển hướng; quá hạn cả lượt thì mọi trang sau lỗi ngay', async () => {
    let t = 0;
    const fetchImpl = jest.fn(async () => new Response('<html></html>', { status: 200 }));
    const get = lvebFetchText({ pauseMs: 0, totalMs: 1000, fetchImpl: fetchImpl as unknown as typeof fetch, now: () => t });
    expect(await get('https://lavieestbelle.vn/')).toEqual({ status: 200, text: '<html></html>' });
    expect(fetchImpl).toHaveBeenCalledWith('https://lavieestbelle.vn/', expect.objectContaining({ method: 'GET', redirect: 'error' }));
    t = 1001;
    await expect(get('https://lavieestbelle.vn/products/x')).rejects.toThrow('quá hạn');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
