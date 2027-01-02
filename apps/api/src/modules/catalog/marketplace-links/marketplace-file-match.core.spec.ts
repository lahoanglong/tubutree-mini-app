import {
  matchListings,
  planApply,
  planUndo,
  readListings,
  readReviewCsv,
  reviewCsv,
  type WebProduct,
} from './marketplace-file-match.core';

const web = (p: Partial<WebProduct> & Pick<WebProduct, 'id' | 'name'>): WebProduct => ({
  slug: p.id,
  variations: [],
  links: [],
  ...p,
});

const P500 = web({ id: 'p500', name: 'Nước rửa chén Tubu 500ml', variations: [{ sku: 'NRC-500', name: '500ml' }] });
const P1L = web({ id: 'p1l', name: 'Nước rửa chén Tubu 1L', variations: [{ sku: 'NRC-1000', name: '1L' }] });
const PGIAT = web({ id: 'pgiat', name: 'Nước giặt Tubu 2kg', variations: [{ sku: 'NG-2', name: '2kg' }] });
const products = [P500, P1L, PGIAT];

const DB = 'tubu@localhost:5432/tubu';
const HEAD = 'Tên sản phẩm,Tên phân loại,SKU phân loại,Link sản phẩm\n';
const listings = (body: string) => readListings(HEAD + body, 'shopee');
const match = (body: string, list: readonly WebProduct[] = products) => matchListings(listings(body), list);
const U = (n: number) => `https://shopee.vn/product/1/${n}`;
const csvOf = (body: string) => reviewCsv(match(body), products, 'shopee', 'Tubu Tree', DB);
/** Gõ `co` vào cột duyệt (cột cuối) của các dòng dữ liệu đã chọn (dòng 1 = dòng dữ liệu đầu tiên). */
const approve = (csv: string, lines: number[], word = 'co') =>
  csv
    .split('\n')
    .map((l, i) => (lines.includes(i) ? l.replace(/,$/, `,${word}`) : l))
    .join('\n');
const open = (ids: string[]) => new Map(ids.map((id) => [id, [] as { platform: string; url: string; shopName: string }[]]));
const apply = (csv: string, ids: string[], db = DB) => planApply(readReviewCsv(csv), open(ids), new Set(ids), db);

describe('ghép dòng sàn với món web', () => {
  it('tên trùng, khác dung tích: mỗi dòng về đúng món, không chéo', () => {
    const r = match([`Nước rửa chén Tubu,500ml,,${U(1)}`, `Nước rửa chén Tubu,1 Lít,,${U(2)}`].join('\n'));
    expect(r.map((x) => [x.kind, x.productId])).toEqual([
      ['chac', 'p500'],
      ['chac', 'p1l'],
    ]);
  });

  it('web thiếu món đúng dung tích: nghi, không ghép vào món cùng tên khác dung tích', () => {
    const r = match(`Nước rửa chén Tubu,2L,,${U(3)}`);
    expect(r[0]).toMatchObject({ kind: 'nghi' });
    expect(r[0]!.reason).toMatch(/dung tích/);
  });

  it('tên trên sàn thiếu dung tích mà web có hai món cùng tên: nghi', () => {
    expect(match(`Nước rửa chén Tubu,,,${U(4)}`)[0]).toMatchObject({ kind: 'nghi' });
  });

  it('SKU, tên và dung tích cùng khớp: chắc', () => {
    expect(match(`Nước rửa chén Tubu 1L,,nrc-1000 ,${U(5)}`)[0]).toMatchObject({ kind: 'chac', productId: 'p1l' });
  });

  it('SKU khớp mà tên sàn khác hẳn: nghi, không tin SKU một mình', () => {
    expect(match(`Dung dịch chén thơm chanh 1L,,nrc-1000,${U(5)}`)[0]).toMatchObject({ kind: 'nghi', productId: 'p1l' });
    expect(match(`Bàn chải tre,,NG-2,${U(5)}`)[0]).toMatchObject({ kind: 'nghi' });
  });

  it.each([
    'https://shopee.vn/tubutree',
    'https://shopee.vn/search?keyword=x',
    'https://banhang.shopee.vn/portal/product/123',
    'https://sellercenter.lazada.vn/product/edit/1',
    'https://seller-vn.tiktok.com/product/edit/1',
  ])('link trang gian, tìm kiếm hay trang quản trị người bán không phải link món: %s', (url) => {
    const platform = url.includes('lazada') ? 'lazada' : url.includes('tiktok') ? 'tiktokshop' : 'shopee';
    const r = matchListings(readListings(`${HEAD}Nước giặt Tubu 2kg,,,${url}`, platform), products);
    expect(r[0]).toMatchObject({ kind: 'khong-thay' });
  });

  it.each([
    ['shopee', 'https://shopee.vn/product/123/456'],
    ['shopee', 'https://shopee.vn/Nuoc-giat-Tubu-2kg-i.123.456'],
    ['shopee', 'https://shp.ee/abc123'],
    ['lazada', 'https://www.lazada.vn/products/nuoc-giat-tubu-i123456-s789.html'],
    ['tiktokshop', 'https://shop.tiktok.com/view/product/1729384756'],
  ])('link một món hợp lệ của %s được nhận: %s', (platform, url) => {
    const r = matchListings(readListings(`${HEAD}Nước giặt Tubu 2kg,,,${url}`, platform), products);
    expect(r[0]).toMatchObject({ kind: 'chac', productId: 'pgiat' });
  });

  it('SKU chỉ món A mà tên chỉ món B: nghi', () => {
    const r = match(`Nước giặt Tubu 2kg,,NRC-500,${U(6)}`);
    expect(r[0]).toMatchObject({ kind: 'nghi' });
    expect(r[0]!.reason).toMatch(/SKU/);
  });

  it('SKU khớp nhưng tin là combo hoặc lệch dung tích: nghi', () => {
    expect(match(`Combo 3 chai nước rửa chén Tubu 500ml,,NRC-500,${U(11)}`)[0]).toMatchObject({ kind: 'nghi' });
    expect(match(`Nước rửa chén Tubu 2L,,NRC-500,${U(12)}`)[0]).toMatchObject({ kind: 'nghi' });
  });

  it('khác dấu là khác món: dừa không phải dứa', () => {
    const list = [web({ id: 'dua', name: 'Nước rửa chén dừa 500ml' }), web({ id: 'dua2', name: 'Nước rửa chén dứa 1L' })];
    expect(match(`Nước rửa chén dứa 500ml,,,${U(13)}`, list)[0]).toMatchObject({ kind: 'nghi' });
    expect(match(`Nước rửa chén dừa 500ml,,,${U(13)}`, list)[0]).toMatchObject({ kind: 'chac', productId: 'dua' });
  });

  it('không có món gần giống: không thấy', () => {
    expect(match(`Bàn chải tre,,,${U(7)}`)[0]).toMatchObject({ kind: 'khong-thay' });
  });

  it('tên gần giống nhưng không bằng: nghi kèm món đề xuất', () => {
    expect(match(`Nước giặt Tubu hương lavender 2kg,,,${U(8)}`)[0]).toMatchObject({ kind: 'nghi', productId: 'pgiat' });
  });

  it('nhiều dòng phân loại cùng một link: vẫn chắc, không thành nghi', () => {
    const r = match([`Nước giặt Tubu 2kg,,,${U(9)}`, `Nước giặt Tubu 2kg,Hương nhài,,${U(9)}`].join('\n'));
    expect(r.map((x) => x.kind)).toEqual(['chac', 'chac']);
  });

  it('hai dòng cùng món, link khác nhau: cả hai nghi', () => {
    const r = match([`Nước giặt Tubu 2kg,,,${U(9)}`, `Nước giặt Tubu 2kg,,,${U(10)}`].join('\n'));
    expect(r.map((x) => x.kind)).toEqual(['nghi', 'nghi']);
    expect(r[0]!.reason).toMatch(/link khác/);
  });

  it('thiếu link, link sai miền, link trang chủ: không ghép chắc, có câu lý do', () => {
    const r = match(
      ['Nước giặt Tubu 2kg,,,', 'Nước giặt Tubu 2kg,,,https://shopee.vn.evil.com/a', 'Nước giặt Tubu 2kg,,,https://shopee.vn/'].join('\n'),
    );
    expect(r.map((x) => x.kind)).toEqual(['khong-thay', 'khong-thay', 'khong-thay']);
    expect(r[0]!.reason).toMatch(/link/i);
  });
});

describe('bảng duyệt, nạp, hoàn tác', () => {
  const two = [`Nước rửa chén Tubu,500ml,,${U(1)}`, `Nước rửa chén Tubu,1 Lít,,${U(2)}`].join('\n');

  it('bảng ghi đủ cột, đọc lại được, cột duyệt để trống', () => {
    const rows = readReviewCsv(csvOf(two));
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.duyet === '')).toBe(true);
    expect(rows[0]).toMatchObject({ productId: 'p500', platform: 'shopee', url: U(1), shopName: 'Tubu Tree' });
  });

  it('bảng có BOM để Excel đọc đúng tiếng Việt', () => {
    expect(csvOf(two).charCodeAt(0)).toBe(0xfeff);
  });

  it('chỉ nạp dòng đã duyệt; "Có" tính là duyệt', () => {
    const out = apply(approve(csvOf(two), [1], 'Có'), ['p500', 'p1l']);
    expect(out.errors).toEqual([]);
    expect(out.writes.map((w) => w.productId)).toEqual(['p500']);
  });

  it('giá trị lạ ở cột duyệt bị báo, không lặng lẽ bỏ', () => {
    expect(apply(approve(csvOf(two), [1], 'ok'), ['p500']).errors.length).toBeGreaterThan(0);
  });

  it('đảo cột link giữa hai dòng (sắp xếp lệch trong Excel): từ chối vì chữ ký', () => {
    const csv = csvOf(two).replace(U(1), 'TMP').replace(U(2), U(1)).replace('TMP', U(2));
    const out = apply(approve(csv, [1, 2]), ['p500', 'p1l']);
    expect(out.errors.length).toBeGreaterThan(0);
    expect(out.writes).toEqual([]);
  });

  it('cột người duyệt nhìn (trạng thái, tên web, tên sàn) lệch dòng hoặc bị sửa: từ chối', () => {
    const nghi = csvOf(`Nước giặt Tubu hương lavender 2kg,,,${U(8)}`);
    expect(apply(approve(nghi.replace(',nghi,', ',chac,'), [1]), ['pgiat']).errors.length).toBeGreaterThan(0);
    const swapped = csvOf(two).replace('Nước rửa chén Tubu 500ml', 'TMP').replace('Nước rửa chén Tubu 1L', 'Nước rửa chén Tubu 500ml').replace('TMP', 'Nước rửa chén Tubu 1L');
    expect(apply(approve(swapped, [1, 2]), ['p500', 'p1l']).errors.length).toBeGreaterThan(0);
  });

  it('mỗi dòng sẽ ghi mang theo tên web, tên sàn, trạng thái để in cho người xem trước', () => {
    const out = apply(approve(csvOf(two), [1]), ['p500', 'p1l']);
    expect(out.writes[0]).toMatchObject({
      webName: 'Nước rửa chén Tubu 500ml',
      listingName: 'Nước rửa chén Tubu',
      kind: 'chac',
      url: U(1),
    });
  });

  it('bảng lập ở DB khác: từ chối', () => {
    expect(apply(approve(csvOf(two), [1]), ['p500'], 'khac@host:1/db').errors.length).toBeGreaterThan(0);
  });

  it('link hiện tại đã đổi từ lúc lập bảng: bỏ dòng và báo', () => {
    const cur = open(['p500', 'p1l']);
    cur.set('p500', [{ platform: 'shopee', url: 'https://shopee.vn/sua-tay', shopName: 'X' }]);
    const out = planApply(readReviewCsv(approve(csvOf(two), [1, 2])), cur, new Set(['p500', 'p1l']), DB);
    expect(out.writes.map((w) => w.productId)).toEqual(['p1l']);
    expect(out.skipped[0]).toMatchObject({ productId: 'p500' });
  });

  it('món không còn công khai: bỏ dòng', () => {
    const out = planApply(readReviewCsv(approve(csvOf(two), [1])), open(['p500']), new Set(), DB);
    expect(out.writes).toEqual([]);
    expect(out.skipped).toHaveLength(1);
  });

  it('link trong bảng bị sửa sang miền khác: từ chối cả lần nạp', () => {
    const csv = csvOf(two).replace(U(1), 'https://evil.example/a');
    const out = apply(approve(csv, [1, 2]), ['p500', 'p1l']);
    expect(out.errors.length).toBeGreaterThan(0);
    expect(out.writes).toEqual([]);
  });

  it('hai dòng duyệt cùng món và sàn: cùng link thì gộp một, khác link thì từ chối cả lần nạp', () => {
    const one = `Nước giặt Tubu 2kg,,,${U(9)}`;
    const same = reviewCsv([...match(one), ...match(one)], products, 'shopee', 'Tubu Tree', DB);
    expect(apply(approve(same, [1, 2]), ['pgiat']).writes).toHaveLength(1);
    const other = reviewCsv([...match(one), ...match(`Nước giặt Tubu 2kg,,,${U(10)}`)], products, 'shopee', 'Tubu Tree', DB);
    const bad = apply(approve(other, [1, 2]), ['pgiat']);
    expect(bad.errors.length).toBeGreaterThan(0);
    expect(bad.writes).toEqual([]);
  });

  it('hoàn tác: xoá dòng mới tạo, trả link cũ, không đè link bị sửa tay sau đó', () => {
    const undo = {
      db: DB,
      writes: [
        { productId: 'a', platform: 'shopee', before: null, after: { url: U(1), shopName: 'T' } },
        {
          productId: 'b',
          platform: 'shopee',
          before: { url: 'https://shopee.vn/cu', shopName: 'T' },
          after: { url: U(2), shopName: 'T' },
        },
        { productId: 'c', platform: 'shopee', before: null, after: { url: U(3), shopName: 'T' } },
        { productId: 'd', platform: 'shopee', before: null, after: { url: U(4), shopName: 'T' } },
      ],
    };
    const now = new Map([
      ['a', [{ platform: 'shopee', url: U(1), shopName: 'T' }]],
      ['b', [{ platform: 'shopee', url: U(2), shopName: 'T' }]],
      ['c', [{ platform: 'shopee', url: 'https://shopee.vn/sua-tay', shopName: 'T' }]],
      // d: món đã bị xoá, không còn dòng link
    ]);
    const out = planUndo(undo, now);
    expect(out.restore.map((r) => [r.productId, r.to === null ? 'xoa' : r.to.url])).toEqual([
      ['a', 'xoa'],
      ['b', 'https://shopee.vn/cu'],
    ]);
    expect(out.skipped.map((s) => s.productId)).toEqual(['c', 'd']);
  });
});
