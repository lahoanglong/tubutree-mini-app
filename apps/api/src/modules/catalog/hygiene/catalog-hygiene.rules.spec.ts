import { CATALOG_HYGIENE_SHORT_DESC_MIN } from '@tubutree/shared-types';
import {
  brokenImageFinding,
  checkImageValue,
  noVariationFinding,
  productFindings,
  remoteImageUrls,
  shortDescriptionFinding,
  zeroPriceFinding,
  zoneOf,
  type HygieneProductInput,
  type ImageValueInput,
} from './catalog-hygiene.rules';

const img = (head: string, servable: boolean | null = null, length = head.length): ImageValueInput => ({ head, length, servable });
const ctx = (images: ImageValueInput[] = []) => ({ productId: 'p1', images });
const v = (sku: string, retailPrice: number, salePrice: number | null = null, isActive = true) => ({ sku, retailPrice, salePrice, isActive });
const product = (over: Partial<HygieneProductInput> = {}): HygieneProductInput => ({
  id: 'p1',
  zone: 'tubu',
  thumbnail: null,
  images: [img('https://cdn.example.com/a.jpg')],
  descriptionLength: 200,
  variations: [v('SKU-1', 120_000)],
  ...over,
});

describe('checkImageValue', () => {
  it('link https cần tải thử; bỏ phần #', () => {
    expect(checkImageValue(img('https://cdn.example.com/a.jpg#x'), ctx())).toEqual({ kind: 'remote', url: 'https://cdn.example.com/a.jpg' });
  });

  it('link http, sai dạng, trống, quá dài, chứa tài khoản: hỏng', () => {
    expect(checkImageValue(img('http://cdn.example.com/a.jpg'), ctx())).toMatchObject({ kind: 'bad', reason: expect.stringContaining('http') });
    expect(checkImageValue(img('ftp://x/a.jpg'), ctx()).kind).toBe('bad');
    expect(checkImageValue(img('không phải link'), ctx()).kind).toBe('bad');
    expect(checkImageValue(img('   '), ctx()).kind).toBe('bad');
    expect(checkImageValue(img('https://cdn.example.com/a.jpg', null, 1_001), ctx()).kind).toBe('bad');
    expect(checkImageValue(img('https://u:p@cdn.example.com/a.jpg'), ctx()).kind).toBe('bad');
  });

  it('IP nội bộ viết thẳng trong link bị chặn, không đem đi tải (chống SSRF)', () => {
    for (const u of ['https://127.0.0.1/a.jpg', 'https://10.0.0.5/a.jpg', 'https://192.168.1.1/a.jpg', 'https://169.254.169.254/latest', 'https://[::1]/a.jpg', 'https://[::ffff:127.0.0.1]/a.jpg', 'https://[::ffff:10.0.0.5]/a.jpg']) {
      expect(checkImageValue(img(u), ctx())).toMatchObject({ kind: 'bad', reason: 'link ảnh trỏ vào địa chỉ nội bộ' });
    }
    expect(checkImageValue(img('https://8.8.8.8/a.jpg'), ctx()).kind).toBe('remote');
  });

  it('ảnh base64: theo cờ servable SQL tính trên cả chuỗi', () => {
    expect(checkImageValue(img('data:image/png;base64,iVBOR', true), ctx())).toEqual({ kind: 'ok' });
    expect(checkImageValue(img('data:image/svg+xml;base64,PHN2', false), ctx()).kind).toBe('bad');
  });

  it('đường dẫn /public-image chỉ đúng khi trỏ vào ảnh base64 còn tốt của chính sản phẩm', () => {
    const images = [img('data:image/jpeg;base64,/9j/', true), img('https://cdn.example.com/b.jpg'), img('data:image/png;base64,xx', false)];
    expect(checkImageValue(img('/public-image/product/p1/0?v=abc'), ctx(images))).toEqual({ kind: 'ok' });
    expect(checkImageValue(img('/public-image/product/p1/1?v=abc'), ctx(images)).kind).toBe('bad');
    expect(checkImageValue(img('/public-image/product/p1/2'), ctx(images)).kind).toBe('bad');
    expect(checkImageValue(img('/public-image/product/p1/9'), ctx(images)).kind).toBe('bad');
    expect(checkImageValue(img('/public-image/product/khac/0'), ctx(images)).kind).toBe('bad');
    expect(checkImageValue(img('/public-image/product/p1/thumb'), ctx(images)).kind).toBe('bad');
  });

  it('đường dẫn tương đối khác: không kết luận', () => {
    expect(checkImageValue(img('/images/logo.png'), ctx())).toEqual({ kind: 'skip' });
  });
});

describe('zeroPriceFinding', () => {
  it('phân loại đang bán giá thường hoặc giá giảm ≤ 1.000đ; bỏ phân loại đã tắt', () => {
    expect(zeroPriceFinding([v('A', 120_000), v('B', 120_000, 90_000)])).toBeNull();
    expect(zeroPriceFinding([v('A', 0, null, false)])).toBeNull();
    const f = zeroPriceFinding([v('A', 0), v('B', 120_000, 880), v('C', 1_000), v('D', 1_001), v('E', 0)]);
    expect(f?.kind).toBe('zero_price');
    expect(f?.detail).toContain('4 phân loại');
    expect(f?.detail).toContain('A (0đ)');
    expect(f?.detail).toContain('B (880đ)');
    expect(f?.detail).toContain('1 phân loại khác');
    expect(f?.detail).not.toContain('D (');
  });
});

describe('noVariationFinding', () => {
  it('không có phân loại hoặc mọi phân loại đều tắt', () => {
    expect(noVariationFinding([])?.detail).toContain('Chưa có phân loại');
    expect(noVariationFinding([v('A', 1, null, false), v('B', 1, null, false)])?.detail).toContain('Cả 2 phân loại đang tắt');
    expect(noVariationFinding([v('A', 1, null, false), v('B', 100_000)])).toBeNull();
  });
});

describe('shortDescriptionFinding', () => {
  it(`dưới ${CATALOG_HYGIENE_SHORT_DESC_MIN} ký tự là mô tả ngắn; 0 là chưa có mô tả`, () => {
    expect(shortDescriptionFinding(0)?.detail).toBe('Chưa có mô tả.');
    expect(shortDescriptionFinding(CATALOG_HYGIENE_SHORT_DESC_MIN - 1)?.detail).toContain(`${CATALOG_HYGIENE_SHORT_DESC_MIN - 1} ký tự`);
    expect(shortDescriptionFinding(CATALOG_HYGIENE_SHORT_DESC_MIN)).toBeNull();
  });
});

describe('brokenImageFinding', () => {
  it('không ảnh nào: lỗi "Chưa có ảnh nào"', () => {
    expect(brokenImageFinding(product({ images: [], thumbnail: null }), () => undefined)?.detail).toBe('Chưa có ảnh nào.');
    expect(brokenImageFinding(product({ images: [], thumbnail: img('') }), () => undefined)?.detail).toBe('Chưa có ảnh nào.');
  });

  it('gộp ảnh hỏng do dạng link và do tải thử; link chưa tải (vượt trần) không bị coi là hỏng', () => {
    const p = product({
      thumbnail: img('https://cdn.example.com/thumb.jpg'),
      images: [img('https://cdn.example.com/a.jpg'), img('http://old.example.com/b.jpg'), img('https://cdn.example.com/c.jpg')],
    });
    const probe = (u: string) => (u.endsWith('a.jpg') ? { ok: false as const, reason: 'ảnh không còn (HTTP 404)' } : u.endsWith('thumb.jpg') ? { ok: true as const } : undefined);
    const f = brokenImageFinding(p, probe);
    expect(f?.detail).toMatch(/^2 ảnh hỏng\. ảnh 1\/3: ảnh không còn \(HTTP 404\) \(https:\/\/cdn\.example\.com\/a\.jpg\); ảnh 2\/3: link ảnh http/);
    expect(brokenImageFinding(product(), () => ({ ok: true }))).toBeNull();
  });

  it('chi tiết không vượt 300 ký tự dù link dài', () => {
    const long = `https://cdn.example.com/${'x'.repeat(900)}.jpg`;
    const f = brokenImageFinding(product({ images: [img(long), img(long + '2'), img(long + '3')] }), () => ({ ok: false, reason: 'ảnh không còn (HTTP 404)' }));
    expect(f!.detail.length).toBeLessThanOrEqual(300);
  });
});

describe('productFindings / remoteImageUrls / zoneOf', () => {
  it('đủ các loại lỗi theo thứ tự mức nặng', () => {
    const f = productFindings(product({ images: [], variations: [], descriptionLength: 5 }), () => undefined);
    expect(f.map((x) => x.kind)).toEqual(['no_variation', 'broken_image', 'short_description']);
    const g = productFindings(product({ variations: [v('A', 0)], descriptionLength: 0, images: [img('http://x/a.jpg')] }), () => undefined);
    expect(g.map((x) => x.kind)).toEqual(['zero_price', 'broken_image', 'short_description']);
  });

  it('link cần tải thử đã bỏ trùng, không gồm base64 hay link hỏng dạng', () => {
    const p = product({
      thumbnail: img('https://cdn.example.com/a.jpg'),
      images: [img('https://cdn.example.com/a.jpg'), img('data:image/png;base64,xx', true), img('http://x/b.jpg'), img('https://cdn.example.com/c.jpg')],
    });
    expect(remoteImageUrls(p)).toEqual(['https://cdn.example.com/a.jpg', 'https://cdn.example.com/c.jpg']);
  });

  it('khu: không gian hàng là Tubu Tree, theo cấu hình là Thực phẩm/Hoa, còn lại là đối tác khác', () => {
    const zones = { food: new Set(['sf-food']), flower: new Set(['sf-flower']) };
    expect(zoneOf(null, zones)).toBe('tubu');
    expect(zoneOf('sf-food', zones)).toBe('food');
    expect(zoneOf('sf-flower', zones)).toBe('flower');
    expect(zoneOf('sf-other', zones)).toBe('partner');
  });
});
