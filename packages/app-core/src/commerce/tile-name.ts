/**
 * Tên món trên thẻ chỉ có hai dòng; dung tích đứng cuối tên nên bị cắt trước tiên, khách không phân biệt được chai 1L với can 3,8L.
 * `tileName` tách dung tích ra để CSS (`.tubu-name-cut` ở tokens.css của Mini và mini.css của web) in "… 3,8L" khi tên quá hai dòng.
 */
export interface TileName {
  /** Phần tên trước dung tích. */
  head: string;
  /** Dung tích hoặc quy cách, vd "3,8L", "Hộp 12 gói". */
  size: string;
}

const UNIT = String.raw`(?:\d+\s?x\s?)?\d+(?:[.,]\d+)?\s?(?:ml|lít|l|gr|g|kg)`;
const SIZE = new RegExp(String.raw`(?:${UNIT}(?:/${UNIT})*(?:\s?x\s?\d+(?:\s(?:gói|chai|lọ|túi|hộp|viên))?)?|hộp \d+ (?:gói|viên))(?![\p{L}\d])`, 'giu');

/** Vế đầu của một khoảng ("0.7-", "1.3kg - "). */
const RANGE_START = /\d\s?(?:ml|lít|l|gr|g|kg)?\s*[-–~]\s*$/iu;

/** Quy cách dài hơn ("70ml x 10 Chai") chiếm gần hết dòng hai của thẻ 112px, khách mất tên món. */
const MAX_SIZE_CHARS = 10;

/** Chỉ tách khi dung tích đứng cuối tên: phần sau nó không có trong bản rút gọn, mà "24 lon/thùng" hay "Cho bé" thì khách phải thấy. */
export function tileName(rawName: string): TileName | null {
  // Tên bên Chợ Deli gõ dấu tổ hợp: không gộp thì "lít" không khớp.
  const name = rawName.normalize('NFC');
  const hit = [...name.matchAll(SIZE)].at(-1);
  if (!hit) return null;
  const before = name.slice(0, hit.index);
  const after = name.slice(hit.index + hit[0].length);
  if (hit[0].length > MAX_SIZE_CHARS || !/^[\s)]*$/.test(after) || RANGE_START.test(before)) return null;
  const head = before.replace(/[\s(–-]+$/, '');
  return head ? { head, size: hit[0] } : null;
}
