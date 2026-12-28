type Named = { name: string; brand: string };

// "Nước rửa …", "Nước lau …" mới là tiền tố động tác: phải trùng thêm chữ thứ ba (tay, chén, sàn) mới là cùng loại hàng.
const BROAD_HEADS = new Set(['nước rửa', 'nước lau', 'nước uống']);

const typeWords = (name: string): string[] =>
  name
    .normalize('NFC')
    .toLocaleLowerCase('vi')
    .replace(/^\s*\[[^\]]*\]/, '')
    .replace(/^\s*(refill|combo(\s+\d+(\s+(chai|bánh))?)?)\s+/, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const sameType = (a: string[], b: string[]): boolean => {
  const need = BROAD_HEADS.has(a.slice(0, 2).join(' ')) ? 3 : 2;
  return a.length >= need && a.slice(0, need).every((word, i) => word === b[i]);
};

/** Món cùng loại hàng lên trước (cùng nhãn trước trong số đó); phần còn lại giữ nguyên thứ tự máy chủ (bán chạy). */
export function rankRestockAlternatives<T extends Named>(items: T[], current: Named): T[] {
  const words = typeWords(current.name);
  const rank = (item: T) => (!sameType(words, typeWords(item.name)) ? 2 : item.brand === current.brand ? 0 : 1);
  return [...items].sort((a, b) => rank(a) - rank(b));
}
