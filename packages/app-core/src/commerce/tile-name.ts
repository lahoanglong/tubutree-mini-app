/**
 * Tên món trên thẻ chỉ có hai dòng; dung tích đứng cuối tên nên bị cắt trước tiên, khách không phân biệt được chai 1L với can 3,8L.
 * `tileName` tách dung tích ra để CSS (`.tubu-name` ở tokens.css của Mini và mini.css của web) ghim nó ở cuối dòng hai khi thẻ hẹp.
 */
export interface TileName {
  /** Phần tên trước dung tích. */
  head: string;
  /** Phần còn lại, gồm dấu cách hoặc gạch nối đầu; `head + tail` là tên gốc (dạng NFC). */
  tail: string;
  /** Dung tích hoặc quy cách ghim cuối dòng hai, vd "3,8L", "16g x 10 Gói". */
  size: string;
  /** Bậc bề rộng (số ký tự làm tròn lên bội số của 6): mỗi bậc có một ngưỡng `@container` trong CSS. */
  fit: number;
}

const UNIT = String.raw`(?:\d+\s?x\s?)?\d+(?:[.,]\d+)?\s?(?:ml|lít|l|gr|g|kg)`;
const SIZE = new RegExp(String.raw`(?:${UNIT}(?:/${UNIT})*(?:\s?x\s?\d+(?:\s(?:gói|chai|lọ|túi|hộp|viên))?)?|hộp \d+ (?:gói|viên))(?![\p{L}\d])`, 'giu');

/** Vế đầu của một khoảng ("0.7-", "1.3kg - "). */
const RANGE_START = /\d\s?(?:ml|lít|l|gr|g|kg)?\s*[-–~]\s*$/iu;

/** Tên ngắn hơn chừng này luôn vừa hai dòng, kể cả thẻ hẹp nhất (112px). */
const MIN_CHARS = 25;
export const TILE_NAME_FIT_MAX = 66;

/** Chỉ tách khi dung tích đứng cuối tên: phần sau nó bị giấu lúc ghim, mà "24 lon/thùng" hay "Cho bé" thì khách phải thấy.
 *  `label` là nhãn đứng cùng dòng với tên (Mini App), cũng chiếm chỗ của tên. */
export function tileName(rawName: string, label = ''): TileName | null {
  // Tên bên Chợ Deli gõ dấu tổ hợp: không gộp thì mỗi dấu bị đếm thành một ký tự và "lít" không khớp.
  const name = rawName.normalize('NFC');
  const chars = name.length + (label ? label.length + 1 : 0);
  if (chars < MIN_CHARS) return null;
  const hit = [...name.matchAll(SIZE)].at(-1);
  if (!hit) return null;
  const before = name.slice(0, hit.index);
  const after = name.slice(hit.index + hit[0].length);
  if (!/^[\s)]*$/.test(after) || RANGE_START.test(before)) return null;
  const head = before.replace(/[\s(–-]+$/, '');
  if (!head) return null;
  return { head, tail: name.slice(head.length), size: hit[0], fit: Math.min(TILE_NAME_FIT_MAX, Math.ceil(chars / 6) * 6) };
}
