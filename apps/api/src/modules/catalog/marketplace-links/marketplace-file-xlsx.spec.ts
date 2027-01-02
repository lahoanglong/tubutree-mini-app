import { deflateRawSync } from 'node:zlib';
import { matchListings, readListings } from './marketplace-file-match.core';
import { xlsxToCsv } from './marketplace-file-xlsx';

/** Zip tối thiểu: mỗi tệp một mục nén deflate, không CRC thật (bộ đọc không kiểm). */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text, 'utf8'));
    const nameBuf = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(Buffer.byteLength(text), 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(Buffer.byteLength(text), 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, data);
    central.push(ch, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const strings = ['Tên sản phẩm', 'Tên phân loại', 'SKU phân loại', 'Link sản phẩm', 'Nước rửa chén Tubu', '500ml', '1 Lít', 'Tubu &amp; Fuwa'];
const sst = `<sst>${strings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`;
const row = (n: number, cells: string) => `<row r="${n}">${cells}</row>`;
const s = (ref: string, i: number) => `<c r="${ref}" t="s"><v>${i}</v></c>`;
const inline = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const sheet = `<worksheet><sheetData>${[
  row(1, s('A1', 0) + s('B1', 1) + s('C1', 2) + s('D1', 3)),
  row(2, s('A2', 4) + s('B2', 5) + inline('D2', 'https://shopee.vn/product/1/111')),
  row(3, s('A3', 4) + s('B3', 6) + inline('D3', 'https://shopee.vn/product/1/222')),
].join('')}</sheetData></worksheet>`;
const xlsx = () => zip({ 'xl/sharedStrings.xml': sst, 'xl/worksheets/sheet1.xml': sheet });

describe('xlsxToCsv', () => {
  it('đọc chuỗi dùng chung, chuỗi nhúng, ô trống giữa hàng', () => {
    const lines = xlsxToCsv(xlsx()).split('\n');
    expect(lines[0]).toBe('Tên sản phẩm,Tên phân loại,SKU phân loại,Link sản phẩm');
    expect(lines[1]).toBe('Nước rửa chén Tubu,500ml,,https://shopee.vn/product/1/111');
  });

  it('tệp xlsx giả đi hết đường ống: hai dòng cùng tên khác dung tích ghép về hai món', () => {
    const rows = readListings(xlsxToCsv(xlsx()), 'shopee');
    const web = (id: string, name: string) => ({ id, slug: id, name, variations: [], links: [] });
    const r = matchListings(rows, [web('a', 'Nước rửa chén Tubu 500ml'), web('b', 'Nước rửa chén Tubu 1L')]);
    expect(r.map((x) => [x.kind, x.productId])).toEqual([
      ['chac', 'a'],
      ['chac', 'b'],
    ]);
  });

  it('giải mã ký tự đặc biệt trong chuỗi', () => {
    const one = zip({
      'xl/sharedStrings.xml': sst,
      'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${row(1, s('A1', 7))}</sheetData></worksheet>`,
    });
    expect(xlsxToCsv(one)).toBe('Tubu & Fuwa');
  });

  it('tệp không phải xlsx thì ném', () => {
    expect(() => xlsxToCsv(Buffer.from('không phải zip, chỉ là chữ'))).toThrow(/xlsx/);
  });
});
