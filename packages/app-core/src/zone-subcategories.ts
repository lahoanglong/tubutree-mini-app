/**
 * Danh mục con tự động của khu Thực phẩm (/thuc-pham) và khu Hoa (/hoa-tuoi). Hàm thuần: đoán nhóm từ TÊN sản phẩm, không cần gắn thẻ tay
 * trên từng món (khu có hàng trăm món). Món không khớp nhóm nào chỉ hiện ở "Tất cả", không bao giờ bị đoán bừa vào một nhóm.
 * Khớp theo từ nguyên vẹn, giữ dấu tiếng Việt: "cá" (hải sản) không nhầm "cà chua" (rau củ).
 */

export interface SubCategory<K extends string = string> {
  key: K;
  label: string;
  /** Từ khoá (chữ thường, có dấu). Nhóm đứng trước thắng nhóm đứng sau khi tên chứa từ khoá của cả hai. */
  words: readonly string[];
}

export const FOOD_SUBCATEGORIES = [
  { key: 'trung', label: 'Trứng', words: ['trứng'] },
  { key: 'hai-san', label: 'Hải sản', words: ['hải sản', 'cá', 'tôm', 'mực', 'cua', 'ghẹ', 'nghêu', 'sò', 'ốc', 'hàu', 'bạch tuộc', 'ngao', 'lươn', 'cá viên'] },
  { key: 'thit-tuoi', label: 'Thịt tươi', words: ['thịt', 'ba chỉ', 'ba rọi', 'sườn', 'nạc', 'giò', 'chân giò', 'đùi gà', 'cánh gà', 'ức gà', 'gà ta', 'gà công nghiệp', 'heo', 'lợn', 'bò', 'vịt', 'dê', 'cừu', 'xương'] },
  { key: 'trai-cay', label: 'Trái cây', words: ['trái cây', 'hoa quả', 'táo', 'cam', 'quýt', 'bưởi', 'nho', 'xoài', 'chuối', 'dưa hấu', 'ổi', 'lê', 'kiwi', 'dâu tây', 'cherry', 'thanh long', 'sầu riêng', 'măng cụt', 'chôm chôm', 'nhãn', 'vải', 'mận', 'đào', 'dứa', 'thơm', 'bơ', 'chanh', 'lựu', 'mít', 'na', 'sapoche', 'hồng', 'cóc'] },
  { key: 'rau-cu', label: 'Rau củ', words: ['rau', 'củ', 'cải', 'cà chua', 'cà rốt', 'cà tím', 'hành', 'tỏi', 'ớt', 'bí', 'khoai', 'nấm', 'bắp', 'đậu', 'xà lách', 'dưa leo', 'dưa chuột', 'mướp', 'su su', 'su hào', 'bầu', 'gừng', 'sả', 'ngò', 'húng', 'rau muống', 'súp lơ', 'bông cải', 'măng', 'ngô', 'chanh dây'] },
] as const satisfies readonly SubCategory[];
export type FoodSubKey = (typeof FOOD_SUBCATEGORIES)[number]['key'];

export const FLOWER_SUBCATEGORIES = [
  { key: 'lan-ho-diep', label: 'Lan hồ điệp', words: ['lan hồ điệp', 'hồ điệp', 'phalaenopsis'] },
  { key: 'thong-noel', label: 'Thông Noel', words: ['thông noel', 'cây thông', 'thông giáng sinh', 'noel', 'giáng sinh', 'christmas'] },
  { key: 'ke-chuc-mung', label: 'Kệ chúc mừng', words: ['kệ chúc mừng', 'kệ hoa', 'kệ khai trương', 'kệ', 'hoa chúc mừng khai trương', 'hoa khai trương'] },
  { key: 'gio-hoa', label: 'Giỏ hoa', words: ['giỏ hoa', 'giỏ', 'lẵng hoa', 'lẵng', 'basket'] },
  { key: 'bo-hoa', label: 'Bó hoa', words: ['bó hoa', 'bó', 'hoa bó', 'bouquet'] },
] as const satisfies readonly SubCategory[];
export type FlowerSubKey = (typeof FLOWER_SUBCATEGORIES)[number]['key'];

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRegex = (words: readonly string[]): RegExp =>
  new RegExp(`(^|[^\\p{L}\\p{N}])(?:${[...words].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'iu');

const compile = <K extends string>(cats: readonly SubCategory<K>[]) => cats.map((c) => ({ key: c.key, re: wordRegex(c.words) }));
const FOOD_RES = compile(FOOD_SUBCATEGORIES);
const FLOWER_RES = compile(FLOWER_SUBCATEGORIES);
const ANY_FLOWER_WORD = wordRegex(['hoa']);

/** Dạng chuẩn NFC: tên nhập từ nhiều nguồn có thể mang dấu dạng tổ hợp, regex theo chữ dựng sẵn. */
const norm = (name: string): string => name.normalize('NFC').toLowerCase();

export function classifyFoodSub(name: string): FoodSubKey | null {
  const n = norm(name);
  return FOOD_RES.find((c) => c.re.test(n))?.key ?? null;
}

/**
 * Hoa: ngoài từ khoá hình thức (lan, thông, kệ, giỏ, bó), món có chữ "hoa" mà không thuộc hình thức nào là bó hoa (hình thức mặc định của tiệm).
 * Món không có chữ "hoa" (nước hoa, quà kèm...) chỉ hiện ở "Tất cả".
 */
export function classifyFlowerSub(name: string): FlowerSubKey | null {
  const n = norm(name);
  const hit = FLOWER_RES.find((c) => c.re.test(n))?.key;
  if (hit) return hit;
  if (/nước hoa/iu.test(n)) return null;
  return ANY_FLOWER_WORD.test(n) ? 'bo-hoa' : null;
}

/** Lọc theo nhóm; `key` null = không lọc (trả nguyên danh sách). */
export function filterByFoodSub<T extends { name: string }>(items: readonly T[], key: FoodSubKey | null): T[] {
  return key ? items.filter((p) => classifyFoodSub(p.name) === key) : [...items];
}
export function filterByFlowerSub<T extends { name: string }>(items: readonly T[], key: FlowerSubKey | null): T[] {
  return key ? items.filter((p) => classifyFlowerSub(p.name) === key) : [...items];
}

/** Số món mỗi nhóm trên danh sách đã có (chip hiện số; nhóm 0 món vẫn có khoá). */
export function countFoodSubs(items: readonly { name: string }[]): Record<FoodSubKey, number> {
  const out = Object.fromEntries(FOOD_SUBCATEGORIES.map((c) => [c.key, 0])) as Record<FoodSubKey, number>;
  for (const p of items) { const k = classifyFoodSub(p.name); if (k) out[k] += 1; }
  return out;
}
export function countFlowerSubs(items: readonly { name: string }[]): Record<FlowerSubKey, number> {
  const out = Object.fromEntries(FLOWER_SUBCATEGORIES.map((c) => [c.key, 0])) as Record<FlowerSubKey, number>;
  for (const p of items) { const k = classifyFlowerSub(p.name); if (k) out[k] += 1; }
  return out;
}
