import { parseSearchConsoleCsv, SEARCH_CSV_MAX_ROWS } from './search-console-csv';
import { pageUrl, searchPageKey } from './search-stat-rows';

const VI_PAGES = 'Trang hàng đầu,Số lượt nhấp,Số lượt hiển thị,CTR,Vị trí\n';
const EN_PAGES = 'Top pages,Clicks,Impressions,CTR,Position\n';
const url = (path: string): string => `https://tubutree.com${path}`;

describe('đọc tệp CSV Search Console', () => {
  it('tệp tiếng Việt: bảng Trang và bảng Truy vấn', () => {
    expect(parseSearchConsoleCsv(`${VI_PAGES}${url('/cam-nang/rua-tay')},12,"1.234","0,97%","8,4"\n`)).toEqual({
      kind: 'PAGE',
      source: 'CSV',
      truncated: false,
      rows: [{ page: '/cam-nang/rua-tay', query: '', clicks: 12, impressions: 1234, position: 8.4 }],
    });
    for (const head of ['Truy vấn hàng đầu,Lượt nhấp,Lượt hiển thị,CTR,Vị trí', 'Cụm từ tìm kiếm hàng đầu,Số lượt nhấp,Số lượt hiển thị,Tỷ lệ nhấp,Vị trí trung bình'])
      expect(parseSearchConsoleCsv(`${head}\nnước rửa chén,3,90,3.33%,5\n`)).toMatchObject({ kind: 'QUERY', rows: [{ page: '', query: 'nước rửa chén', clicks: 3, impressions: 90, position: 5 }] });
  });

  it('tệp tiếng Anh, có BOM, CRLF và dòng trống cuối', () => {
    const bom = String.fromCharCode(0xfeff);
    const out = parseSearchConsoleCsv(`${bom}Top queries,Clicks,Impressions,CTR,Position\r\n"nước, giặt ""xịn""",1,"1,234,567",0%,12.35\r\n\r\n`);
    expect(out.rows).toEqual([{ page: '', query: 'nước, giặt "xịn"', clicks: 1, impressions: 1234567, position: 12.35 }]);
  });

  it('tệp lưu lại từ Excel tiếng Việt: cột tách bằng dấu chấm phẩy, số thập phân dấu phẩy', () => {
    expect(parseSearchConsoleCsv(`Top pages;Clicks;Impressions;CTR;Position\n${url('/')};5;1.200;0,42%;3,5\n`).rows[0]).toMatchObject({ page: '/', clicks: 5, impressions: 1200, position: 3.5 });
  });

  it('thứ tự cột khác vẫn đọc đúng', () => {
    expect(parseSearchConsoleCsv(`Position,Impressions,Page,Clicks\n2.5,40,${url('/x')},4\n`).rows[0]).toMatchObject({ page: '/x', clicks: 4, impressions: 40, position: 2.5 });
  });

  it.each([
    ['thiếu lượt hiện và vị trí', 'Top pages,Clicks,CTR\nx,1,1%', 'Tệp thiếu cột: lượt hiển thị, vị trí.'],
    ['không có cột trang hay truy vấn', 'Quốc gia,Lượt nhấp,Lượt hiển thị,CTR,Vị trí\nViệt Nam,1,2,50%,1', 'Tệp thiếu cột: trang hoặc truy vấn.'],
    ['tệp so sánh hai kỳ', 'Top pages,Last 28 days Clicks,Previous 28 days Clicks,Impressions,Position\nx,1,1,1,1', 'Tệp so sánh hai kỳ. Tắt so sánh trong Search Console rồi xuất lại.'],
    ['trống', '', 'Tệp trống.'],
    ['chỉ có tiêu đề', EN_PAGES, 'Tệp không có dòng số liệu nào.'],
    ['số hỏng', `${EN_PAGES}${url('/a')},1,2,50%,1\n${url('/b')},1,abc,50%,1`, 'Dòng 3: lượt hiển thị “abc” không phải là số.'],
    ['số âm', `${EN_PAGES}${url('/a')},-1,2,50%,1`, 'Dòng 2: lượt nhấp “-1” không phải là số.'],
    ['số lẻ ở lượt nhấp', `${EN_PAGES}${url('/a')},1.5,2,50%,1`, 'Dòng 2: lượt nhấp “1.5” không phải là số.'],
    ['trang của nơi khác', `${EN_PAGES}https://shopee.vn/a,1,2,50%,1`, 'Dòng 2: “https://shopee.vn/a” không phải trang của tubutree.com.'],
    ['tên miền giả giống', `${EN_PAGES}https://nottubutree.com/a,1,2,50%,1`, 'Dòng 2: “https://nottubutree.com/a” không phải trang của tubutree.com.'],
    ['ngoặc kép không đóng', `${EN_PAGES}"${url('/a')},1,2,50%,1`, 'Tệp hỏng: có dấu ngoặc kép không đóng.'],
  ])('từ chối cả tệp khi %s', (_n, text, message) => {
    expect(() => parseSearchConsoleCsv(text)).toThrow(message);
  });

  const manyPages = (n: number): string => EN_PAGES + Array.from({ length: n }, (_, i) => `${url(`/p${i}`)},0,1,0%,1`).join('\n');

  it('quá số dòng cho phép thì từ chối', () => {
    expect(parseSearchConsoleCsv(manyPages(SEARCH_CSV_MAX_ROWS)).rows).toHaveLength(SEARCH_CSV_MAX_ROWS);
    expect(() => parseSearchConsoleCsv(manyPages(SEARCH_CSV_MAX_ROWS + 1))).toThrow('Tệp có quá 5.000 dòng.');
  });

  it('Google cắt bản xuất ở 1.000 dòng: đủ 1.000 dòng thì coi là chưa đủ trang', () => {
    expect(parseSearchConsoleCsv(manyPages(999)).truncated).toBe(false);
    expect(parseSearchConsoleCsv(manyPages(1000)).truncated).toBe(true);
  });

  it('địa chỉ có tham số, neo, www, http, dấu / cuối gộp về một trang; vị trí tính theo trọng số lượt hiện', () => {
    const text = [
      `${url('/cam-nang/rua-tay')},10,300,3%,4`,
      `${url('/cam-nang/rua-tay?utm_source=zalo&src=ctv')},2,100,2%,8`,
      `${url('/cam-nang/rua-tay/')},0,0,0%,0`,
      'http://www.tubutree.com/cam-nang/rua-tay#:~:text=xa%20phong,1,100,1%,10',
    ].join('\n');
    expect(parseSearchConsoleCsv(EN_PAGES + text).rows).toEqual([{ page: '/cam-nang/rua-tay', query: '', clicks: 13, impressions: 500, position: 6 }]);
  });

  it('truy vấn khác hoa thường hay khoảng trắng là một', () => {
    expect(parseSearchConsoleCsv('Top queries,Clicks,Impressions,CTR,Position\nNước  Giặt,1,10,10%,2\nnước giặt,1,10,10%,4\n').rows).toEqual([{ page: '', query: 'nước giặt', clicks: 2, impressions: 20, position: 3 }]);
  });
});

describe('chuẩn hoá địa chỉ', () => {
  it.each([
    ['https://tubutree.com/', '/'],
    ['https://tubutree.com', '/'],
    ['https://WWW.TubuTree.com/San-Pham/', '/San-Pham'],
    ['https://blog.tubutree.com/2026/11/30/qua-tet/?amp=1', 'blog.tubutree.com/2026/11/30/qua-tet'],
    ['https://blog.tubutree.com/', 'blog.tubutree.com/'],
    ['https://tubutree.com/cam-nang/r%E1%BB%ADa-tay', '/cam-nang/rửa-tay'],
    ['https://tubutree.com/a%ZZ', '/a%ZZ'],
    ['https://tubutree.com/a%00b', '/a%00b'],
    ['ftp://tubutree.com/a', null],
    ['không phải địa chỉ', null],
  ])('%s', (raw, key) => {
    expect(searchPageKey(raw)).toBe(key);
  });

  it('xuất ra lại thành địa chỉ đọc được, nhập lại ra đúng trang cũ', () => {
    for (const key of ['/', '/cam-nang/rửa-tay', 'blog.tubutree.com/2026/11/30/qua-tet', '/a%2Fb', '/giam-50%']) expect(searchPageKey(pageUrl(key))).toBe(key);
  });
});
