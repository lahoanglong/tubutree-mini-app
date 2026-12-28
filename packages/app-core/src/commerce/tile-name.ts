const UNIT = String.raw`(?:\d+\s?x\s?)?\d+(?:[.,]\d+)?\s?(?:ml|lít|l|gr|g|kg)`;
const SIZE = new RegExp(String.raw`(?:${UNIT}(?:/${UNIT})*(?:\s?x\s?\d+(?:\s(?:gói|chai|lọ|túi|hộp|viên))?)?|hộp \d+ (?:gói|viên))(?![\p{L}\d])`, 'giu');

/** Vế đầu của một khoảng ("0.7-", "1.3kg - "). */
const RANGE_START = /\d\s?(?:ml|lít|l|gr|g|kg)?\s*[-–~]\s*$/iu;

/** Quy cách dài hơn ("Hộp 12 gói", "70ml x 10 Chai") đè lên giá gạch ở thẻ 112px. */
const MAX_SIZE_CHARS = 8;

/**
 * Dung tích trong tên món, vd "3,8L". Tên trên thẻ chỉ có hai dòng nên dung tích ở cuối bị cắt trước tiên, khách không phân biệt được
 * chai 1L với can 3,8L; thẻ hiện lại dung tích ở chỗ khác khi tên bị cắt.
 */
export function tileSize(rawName: string): string | null {
  // Tên bên Chợ Deli gõ dấu tổ hợp: không gộp thì "lít" không khớp.
  const name = rawName.normalize('NFC');
  const hit = [...name.matchAll(SIZE)].at(-1);
  if (!hit?.index || hit[0].length > MAX_SIZE_CHARS || RANGE_START.test(name.slice(0, hit.index))) return null;
  return hit[0];
}
