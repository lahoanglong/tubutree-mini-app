/**
 * Từ khoá tìm quà hay có chữ "tết". Chung cho API (không sửa chính tả những từ này: "giỏ quà" từng bị sửa thành tên một món bột củ quả)
 * và hai app (đầu kết quả có lối tới bộ quà).
 */

/** Cụm đã bỏ dấu, khớp nguyên từ. "qua" một mình không nhận vì trùng "quả". */
const GIFT_PHRASES = ['qua tang', 'tang qua', 'qua bieu', 'mon qua', 'hop qua', 'set qua', 'gio qua'];

const bare = (w: string) => w.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

export function isGiftQuery(q: string): boolean {
  const words = q.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const folded = words.map(bare);
  // "quà" có dấu thì không lẫn với "quả". "tét" (bánh tét) giữ dấu nên không trùng "tết"; gõ không dấu thì "banh tet" vẫn là bánh tét.
  // "quà vặt" là đồ ăn, không phải quà tặng.
  if (words.some((w, i) => (w === 'quà' && folded[i + 1] !== 'vat') || w === 'tết' || (w === 'tet' && folded[i - 1] !== 'banh'))) return true;
  const hay = ` ${folded.join(' ')} `;
  return GIFT_PHRASES.some((p) => hay.includes(` ${p} `));
}
