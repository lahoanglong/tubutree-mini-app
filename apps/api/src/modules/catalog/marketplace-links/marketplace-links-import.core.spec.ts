import {
  linkWrites,
  planLinksImport,
  readLinksCsv,
  type LinkTarget,
} from './marketplace-links-import.core';

const targets: LinkTarget[] = [
  { id: 'p1', slug: 'nuoc-rua-chen', marketplaceLinks: [] },
  {
    id: 'p2',
    slug: 'nuoc-giat',
    marketplaceLinks: [
      { platform: 'shopee', url: 'https://shopee.vn/a', shopName: 'Fuwa3e' },
      { platform: 'lazada', url: 'https://www.lazada.vn/a', shopName: 'Fuwa3e' },
    ],
  },
];
const HEAD = 'product,platform,url,shopName\n';
const plan = (body: string) => planLinksImport(readLinksCsv(HEAD + body), targets);

describe('readLinksCsv', () => {
  it('đọc BOM, ô bọc nháy, cột đảo thứ tự', () => {
    const csv = '\uFEFFshopName,url,platform,product\r\n"Tubu, ""chính hãng""",https://shp.ee/x, Shopee ,p1\r\n';
    expect(readLinksCsv(csv)).toEqual([
      {
        line: 2,
        product: 'p1',
        platform: 'shopee',
        url: 'https://shp.ee/x',
        shopName: 'Tubu, "chính hãng"',
        extraCells: false,
      },
    ]);
  });
  it('thiếu cột hoặc không có dòng nào thì ném', () => {
    expect(() => readLinksCsv('product,platform,url\np1,shopee,x')).toThrow();
    expect(() => readLinksCsv(HEAD)).toThrow();
    expect(() => readLinksCsv('')).toThrow();
  });
});

describe('planLinksImport', () => {
  it('tạo, sửa, không đổi; tra theo id hoặc slug', () => {
    const results = plan(
      [
        'nuoc-rua-chen,shopee,https://shopee.vn/b,Tubu Tree',
        'p2,shopee,https://shopee.vn/moi,Fuwa3e',
        'nuoc-giat,lazada,https://www.lazada.vn/a,Fuwa3e',
      ].join('\n'),
    );
    expect(results.map((r) => r.action)).toEqual(['create', 'update', 'unchanged']);
    expect(linkWrites(results).map((w) => [w.productId, w.platform])).toEqual([
      ['p1', 'shopee'],
      ['p2', 'shopee'],
    ]);
  });

  it.each([
    ['p1,tiki,https://tiki.vn/a,Tubu', 'Sàn không hợp lệ'],
    ['p1,shopee,http://shopee.vn/a,Tubu', 'https'],
    ['p1,shopee,https://shopee.vn.evil.com/a,Tubu', 'tên miền'],
    ['p1,shopee,https://shopee.vn/a,', 'shopName'],
    [`p1,shopee,https://shopee.vn/a,${'x'.repeat(121)}`, 'shopName'],
    ['p1,shopee,https://shopee.vn/a,Tubu, Tree', 'thừa ô'],
    ['p1,shopee,https://shopee.vn/a,"Tubu\nTree"', 'xuống dòng'],
    ['khong-co,shopee,https://shopee.vn/a,Tubu', 'không tìm thấy'],
    [',shopee,https://shopee.vn/a,Tubu', 'thiếu product'],
  ])('báo lỗi dòng %s', (body, reason) => {
    expect(plan(body)).toMatchObject([{ action: 'error', reason: expect.stringContaining(reason) }]);
  });

  it('trùng món và sàn (id rồi slug) là lỗi, và một dòng lỗi thì không ghi gì', () => {
    const results = plan(
      'p1,shopee,https://shopee.vn/a,Tubu\nnuoc-rua-chen,shopee,https://shopee.vn/b,Tubu',
    );
    expect(results.map((r) => r.action)).toEqual(['create', 'error']);
    expect(linkWrites(results)).toEqual([]);
  });
});
