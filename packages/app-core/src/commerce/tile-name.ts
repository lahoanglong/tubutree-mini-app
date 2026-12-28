/**
 * Tên món trên thẻ chỉ có hai dòng; dung tích đứng cuối tên nên bị cắt trước tiên, khách không phân biệt được chai 1L với can 3,8L.
 * `tileName` tách dung tích ra để CSS (`.tubu-name` ở tokens.css của Mini và mini.css của web) ghim nó ở cuối dòng hai khi thẻ hẹp.
 */
export interface TileName {
  /** Phần tên trước dung tích. */
  head: string;
  /** Phần còn lại, gồm dấu cách hoặc gạch nối đầu; `head + tail` là tên gốc. */
  tail: string;
  /** Dung tích hoặc quy cách ghim cuối dòng hai, vd "3,8L", "16g x 10 Gói". */
  size: string;
  /** Bậc bề rộng (số ký tự làm tròn lên bội số của 6): mỗi bậc có một ngưỡng `@container` trong CSS. */
  fit: number;
}

const UNIT = String.raw`(?:\d+\s?x\s?)?\d+(?:[.,]\d+)?\s?(?:ml|lít|l|gr|g|kg)`;
const SIZE = new RegExp(String.raw`(?:${UNIT}(?:/${UNIT})*(?:\s?x\s?\d+(?:\s(?:gói|chai|lọ|túi|hộp|viên))?)?|hộp \d+ (?:gói|viên))(?![\p{L}\d])`, 'giu');

/** Tên ngắn hơn chừng này luôn vừa hai dòng, kể cả thẻ hẹp nhất (112px). */
const MIN_CHARS = 25;
export const TILE_NAME_FIT_MAX = 66;

/** `label` là nhãn đứng cùng dòng với tên (Mini App), cũng chiếm chỗ của tên. */
export function tileName(name: string, label = ''): TileName | null {
  const chars = name.length + (label ? label.length + 1 : 0);
  if (chars < MIN_CHARS) return null;
  const hit = [...name.matchAll(SIZE)].at(-1);
  const head = hit ? name.slice(0, hit.index).replace(/[\s(–-]+$/, '') : '';
  if (!hit || !head) return null;
  return { head, tail: name.slice(head.length), size: hit[0], fit: Math.min(TILE_NAME_FIT_MAX, Math.ceil(chars / 6) * 6) };
}
