const UNIT = String.raw`(?:\d+\s?x\s?)?\d+(?:[.,]\d+)?\s?(?:ml|lít|l|gr|g|kg)`;
const SIZE = new RegExp(String.raw`(?:${UNIT}(?:/${UNIT})*(?:\s?[x×*]\s?\d+(?:\s(?:gói|chai|lọ|túi|hộp|viên))?)?|hộp \d+ (?:gói|viên))(?![\p{L}\d])`, 'giu');

/** Vế đầu của một khoảng ("0.7-", "1.3kg - ", "1,3kg đến "). */
const RANGE_START = /\d\s?(?:ml|lít|l|gr|g|kg)?\s*(?:[-–~]|đến)\s*$/iu;

/** Dung sai ("±50g", "+/- 20g"): không phải dung tích của món. */
const TOLERANCE = /(?:±|\+\/-)\s*$/u;

/** "10 gói x " đứng trước: số khớp được chỉ là một gói trong số đó. */
const PACK_COUNT = /\d\s*(?:gói|chai|lọ|túi|hộp|viên)\s*[x×*]\s*$/iu;

/** "24 chai/thùng", "(Thùng)": giá trên thẻ là giá cả thùng. */
const SOLD_BY_CARTON = /\/\s*thùng|\(thùng\)/iu;

/** Số khớp được là vế đầu của một khoảng ("1kg-1kg2"). */
const RANGE_END = /^\s*[-–~]\s*\d/u;

/** Quy cách dài hơn ("Hộp 12 gói", "70ml x 10 Chai") đè lên giá gạch ở thẻ 112px. */
const MAX_SIZE_CHARS = 8;

/**
 * Dung tích trong tên món, vd "3,8L". Tên trên thẻ chỉ có hai dòng nên dung tích ở cuối bị cắt trước tiên, khách không phân biệt được
 * chai 1L với can 3,8L; thẻ hiện lại dung tích ở chỗ khác khi tên bị cắt.
 */
export function tileSize(rawName: string): string | null {
  // Tên bên Chợ Deli gõ dấu tổ hợp: không gộp thì "lít" không khớp.
  const name = rawName.normalize('NFC');
  const hits = [...name.matchAll(SIZE)].filter((m) => !TOLERANCE.test(name.slice(0, m.index)));
  const hit = hits.at(-1);
  if (!hit?.index || hit[0].length > MAX_SIZE_CHARS) return null;
  // Hai số khác nhau ("500ml + 300ml", "30ml, 50ml"): hiện riêng số cuối là nói sai món.
  if (new Set(hits.map((m) => m[0].replace(/\s/g, '').toLowerCase())).size > 1) return null;
  const before = name.slice(0, hit.index);
  if (SOLD_BY_CARTON.test(name) || RANGE_END.test(name.slice(hit.index + hit[0].length))) return null;
  return RANGE_START.test(before) || PACK_COUNT.test(before) ? null : hit[0];
}
