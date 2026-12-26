// Đọc xlsx và csv thành bảng chữ (mảng dòng, mỗi dòng là mảng ô). Tự đọc xlsx để chủ chạy được bằng một lệnh, không phải cài gói.
import { inflateRawSync } from 'node:zlib';

/** Lỗi nói được cho người dùng: in nguyên câu, không in vết lỗi. */
export class LoiTep extends Error {}

const TOI_DA = 400 * 1024 * 1024;

function giaiNen(buf) {
  let ket = buf.length - 22;
  while (ket >= 0 && buf.readUInt32LE(ket) !== 0x06054b50) ket--;
  if (ket < 0) throw new LoiTep('tệp xlsx bị hỏng hoặc tải chưa xong. Tải lại tệp.');
  const teps = new Map();
  let p = buf.readUInt32LE(ket + 16);
  for (let i = buf.readUInt16LE(ket + 10); i > 0; i--) {
    const cach = buf.readUInt16LE(p + 10);
    const nen = buf.readUInt32LE(p + 20);
    const daiTen = buf.readUInt16LE(p + 28);
    const dau = buf.readUInt32LE(p + 42);
    const ten = buf.toString('utf8', p + 46, p + 46 + daiTen);
    const batDau = dau + 30 + buf.readUInt16LE(dau + 26) + buf.readUInt16LE(dau + 28);
    const than = buf.subarray(batDau, batDau + nen);
    teps.set(ten, () => (cach === 0 ? than : inflateRawSync(than, { maxOutputLength: TOI_DA })).toString('utf8'));
    p += 46 + daiTen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return teps;
}

const THUC_THE = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const moXml = (s) =>
  s
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (goc, hex, so, ten) =>
      hex ? String.fromCodePoint(parseInt(hex, 16)) : so ? String.fromCodePoint(Number(so)) : (THUC_THE[ten] ?? goc),
    )
    .replace(/_x000D_/g, '');
/** Bỏ tiền tố không gian tên (`<x:row>` thành `<row>`): có phần mềm xuất kiểu này. */
const bongTienTo = (s) => s.replace(/<(\/?)[A-Za-z]\w*:/g, '<$1');
/** Gộp mọi đoạn `<t>`; bỏ `<rPh>` (chú âm tiếng Nhật). */
const chuTrong = (s) => [...s.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => moXml(m[1])).join('');
const soCot = (ref) => [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** Mỗi trang tính là một bảng. Chỉ số dòng khớp số dòng trong Excel (dòng Excel = chỉ số + 1). */
export function docXlsx(buf) {
  const teps = giaiNen(buf);
  if (!teps.has('xl/workbook.xml')) throw new LoiTep('đây là tệp nén, không phải tệp Excel. Bấm đúp để giải nén rồi để tệp bên trong vào thư mục.');
  const chuoi = teps.has('xl/sharedStrings.xml')
    ? [...bongTienTo(teps.get('xl/sharedStrings.xml')()).matchAll(/<si\s*\/>|<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((m) => chuTrong(m[1] ?? ''))
    : [];
  const trang = [...teps.keys()].filter((t) => /^xl\/worksheets\/[^/]+\.xml$/.test(t)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return trang.map((ten) => {
    const bang = [];
    for (const [, thuocTinh, than = ''] of bongTienTo(teps.get(ten)()).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const dong = [];
      for (const [, tt, trong = ''] of than.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /\br="([A-Z]+)\d+"/.exec(tt);
        const kieu = /\bt="(\w+)"/.exec(tt)?.[1];
        const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(trong)?.[1] ?? '';
        dong[ref ? soCot(ref[1]) : dong.length] = kieu === 's' ? (chuoi[Number(v)] ?? '') : kieu === 'inlineStr' ? chuTrong(trong) : moXml(v);
      }
      const so = Number(/\br="(\d+)"/.exec(thuocTinh)?.[1] ?? bang.length + 1);
      bang[so - 1] = dong;
    }
    return Array.from(bang, (d) => d ?? []);
  });
}

export function docCsv(buf) {
  const chu = (buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8')).replace(/^\uFEFF/, '');
  const dongDau = chu.split('\n', 1)[0];
  const dem = (ch) => dongDau.split(ch).length;
  const ngan = [',', ';', '\t'].reduce((a, b) => (dem(b) > dem(a) ? b : a));
  const bang = [];
  let dong = [];
  let o = '';
  let trongNgoac = false;
  const hetDong = () => {
    dong.push(o);
    bang.push(dong);
    dong = [];
    o = '';
  };
  for (let i = 0; i < chu.length; i++) {
    const ch = chu[i];
    if (trongNgoac) {
      if (ch !== '"') o += ch;
      else if (chu[i + 1] === '"') {
        o += '"';
        i++;
      } else {
        trongNgoac = false;
        // Sau ngoặc đóng phải là hết ô. Không phải thì có ô trước đó thiếu ngoặc và đã nuốt các dòng ở giữa.
        if (![ngan, '\r', '\n', undefined].includes(chu[i + 1])) throw new LoiTep('tệp csv sai dấu ngoặc kép. Mở bằng Excel, lưu thành .xlsx rồi chạy lại.');
      }
    } else if (ch === '"' && o === '') trongNgoac = true;
    else if (ch === ngan) {
      dong.push(o);
      o = '';
    } else if (ch === '\n') hetDong();
    else if (ch !== '\r') o += ch;
  }
  if (trongNgoac) throw new LoiTep('tệp csv bị cắt ngang, có thể tải chưa xong. Tải lại tệp.');
  if (o !== '' || dong.length > 0) hetDong();
  return bang;
}

/** Trả về danh sách bảng trong tệp. Nhìn vài byte đầu, không tin đuôi tệp. */
export function docTep(buf) {
  if (buf.length < 4) throw new LoiTep('tệp trống.');
  if (buf.readUInt32BE(0) === 0xd0cf11e0) {
    throw new LoiTep('tệp có mật khẩu hoặc là Excel đời cũ (.xls). Mở bằng Excel, bỏ mật khẩu, chọn Lưu thành .xlsx rồi chạy lại.');
  }
  if (buf.toString('latin1', 0, 2) !== 'PK') return [docCsv(buf)];
  try {
    return docXlsx(buf);
  } catch (e) {
    if (e instanceof LoiTep) throw e;
    throw new LoiTep('không đọc được tệp Excel này. Tải lại, hoặc mở bằng Excel rồi Lưu thành .xlsx.');
  }
}
