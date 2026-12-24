/**
 * Danh mục con tự động của khu Thực phẩm (/thuc-pham) và khu Hoa (/hoa-tuoi). Hàm thuần: đoán nhóm từ TÊN sản phẩm, không cần gắn thẻ tay
 * trên từng món (khu có hàng trăm món). Món không khớp nhóm nào chỉ hiện ở "Tất cả", không bao giờ bị đoán bừa vào một nhóm.
 * Khớp theo từ nguyên vẹn, giữ dấu tiếng Việt: "cá" (hải sản) không nhầm "cà chua" (rau củ).
 *
 * Thực phẩm: tiếng Việt đặt loại hàng ở đầu tên, chữ sau chỉ bổ nghĩa ("rau càng cua", "nấm đùi gà", "cá đối trứng"), nên từ khoá đứng
 * TRƯỚC NHẤT trong tên quyết định nhóm. Hàng đóng gói, gia vị, đồ uống và đồ gia dụng ("nước rửa chén hương chanh") bị loại trước khi đoán.
 */
import { ZONE_CATEGORY_TREE } from '@tubutree/shared-types';

export interface SubCategory<K extends string = string> {
  key: K;
  label: string;
  /** Từ khoá (chữ thường, có dấu). Hoa: nhóm đứng trước thắng nhóm đứng sau. Thực phẩm: từ đứng trước trong tên thắng, cùng chỗ thì từ dài hơn thắng. */
  words: readonly string[];
}

export const FOOD_SUBCATEGORIES = [
  { key: 'trung', label: 'Trứng', words: ['trứng'] },
  { key: 'hai-san', label: 'Hải sản', words: ['hải sản', 'cá', 'tôm', 'mực', 'cua', 'ghẹ', 'nghêu', 'sò', 'ốc', 'hàu', 'bạch tuộc', 'ngao', 'lươn', 'cá viên', 'tép', 'ếch', 'đùi ếch', 'hến', 'thịt hến', 'vẹm', 'sứa'] },
  { key: 'thit-tuoi', label: 'Thịt tươi', words: ['thịt', 'ba chỉ', 'ba rọi', 'sườn', 'nạc', 'giò', 'chân giò', 'đùi gà', 'cánh gà', 'ức gà', 'gà ta', 'gà công nghiệp', 'heo', 'lợn', 'bò', 'vịt', 'dê', 'cừu', 'xương', 'gà', 'đùi tỏi', 'cánh tỏi', 'phile có da', 'phile không da', 'tái đùi', 'mỡ','cốt lết', 'thăn', 'nạm', 'gân', 'nọng', 'mề', 'phèo', 'lá mía', 'bắp bò', 'bắp giò', 'bắp rùa', 'bắp hoa', 'bắp giá'] },
  { key: 'trai-cay', label: 'Trái cây', words: ['trái cây', 'hoa quả', 'táo', 'cam', 'quýt', 'bưởi', 'nho', 'xoài', 'chuối', 'dưa hấu', 'ổi', 'lê', 'kiwi', 'dâu tây', 'cherry', 'thanh long', 'sầu riêng', 'măng cụt', 'chôm chôm', 'nhãn', 'vải', 'mận', 'đào', 'dứa', 'thơm', 'bơ', 'chanh', 'chanh dây', 'lựu', 'mít', 'na', 'sapoche', 'hồng giòn', 'hồng treo', 'trái hồng', 'cóc', 'đu đủ', 'khế', 'dừa', 'gấc', 'trái vả'] },
  { key: 'rau-cu', label: 'Rau củ', words: ['rau', 'củ', 'cải', 'cà chua', 'cà rốt', 'cà tím', 'hành', 'tỏi', 'ớt', 'bí', 'khoai', 'nấm', 'bắp', 'đậu', 'xà lách', 'dưa leo', 'dưa chuột', 'mướp', 'su su', 'su hào', 'bầu', 'gừng', 'sả', 'ngò', 'húng', 'rau muống', 'súp lơ', 'bông cải', 'măng', 'ngô', 'lá', 'hẹ', 'cần tây', 'cần tàu', 'cần nước', 'giá sống', 'giá đỗ', 'khổ qua', 'cà pháo', 'bạc hà', 'bông thiên lý', 'bông súng', 'bông hẹ', 'bông bí', 'ngó sen', 'kèo nèo', 'bồn bồn', 'đinh lăng', 'ngải bún', 'cây chuối', 'rong nho', 'diếp cá', 'mồng tơi', 'kinh giới', 'tía tô', 'nha đam'] },
] as const satisfies readonly SubCategory[];
export type FoodSubKey = (typeof FOOD_SUBCATEGORIES)[number]['key'];

export const FLOWER_SUBCATEGORIES = [
  { key: 'lan-ho-diep', label: 'Lan hồ điệp', words: ['lan hồ điệp', 'hồ điệp', 'phalaenopsis'] },
  { key: 'thong-noel', label: 'Thông Noel', words: ['thông noel', 'cây thông', 'thông giáng sinh', 'noel', 'giáng sinh', 'christmas', 'xmas', 'fir', 'pine', 'spruce'] },
  { key: 'ke-chuc-mung', label: 'Kệ chúc mừng', words: ['kệ chúc mừng', 'kệ hoa', 'kệ khai trương', 'kệ', 'hoa chúc mừng khai trương', 'hoa khai trương'] },
  { key: 'gio-hoa', label: 'Giỏ hoa', words: ['giỏ hoa', 'giỏ', 'lẵng hoa', 'lẵng', 'basket'] },
  { key: 'bo-hoa', label: 'Bó hoa', words: ['bó hoa', 'bó', 'hoa bó', 'bouquet'] },
] as const satisfies readonly SubCategory[];
export type FlowerSubKey = (typeof FLOWER_SUBCATEGORIES)[number]['key'];

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alternatives = (words: readonly string[]): string => [...words].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
const WORD_START = '(?:^|[^\\p{L}\\p{N}])';
const WORD_END = '(?![\\p{L}\\p{N}])';
const wordRegex = (words: readonly string[]): RegExp => new RegExp(`${WORD_START}(${alternatives(words)})${WORD_END}`, 'iu');
const headRegex = (words: readonly string[]): RegExp => new RegExp(`^(?:${alternatives(words)})${WORD_END}`, 'iu');

/** Mã kho của Chợ Deli ở đầu tên ("HS, Ếch"): mã nói thẳng nhóm hàng. Tên đã bỏ mã thì đoán theo từ khoá như thường. */
const WAREHOUSE_PREFIX = /^\s*(hs|hn|gn|bn)\s*,/u;

/** Tên BẮT ĐẦU bằng các chữ này là hàng đóng gói, gia vị, đồ uống hay đồ gia dụng, dù phía sau có tên thịt, cá, rau, trái. */
const NOT_FRESH_HEAD = headRegex([
  'mì', 'nui', 'bún', 'phở', 'miến', 'hủ tiếu', 'cháo', 'bánh', 'gạo', 'hoành thánh', 'lá hoành thánh', 'súp nền', 'snack', 'kẹo',
  'nước', 'mắm', 'tương', 'sốt', 'xốt', 'dầu', 'giấm', 'muối', 'đường', 'bột', 'hạt nêm', 'gia vị', 'sa tế', 'chao', 'mayonnaise', 'chanh muối',
  'bơ tường an', 'bơ đậu phộng', 'bơ lạt', 'bơ mặn', 'bơ thực vật', 'phô mai', 'sữa', 'trà', 'bia', 'rượu', 'cà phê', 'ca phê',
  'đậu hủ', 'đậu hũ', 'đậu phụ', 'tàu hủ', 'tàu hũ', 'đậu phộng', 'lạp xưởng', 'xúc xích',
  'găng tay', 'túi rác', 'khăn', 'giấy', 'xà phòng', 'xà bông',
]);
/** Quy cách thùng của hàng công nghiệp ("48 hộp/thùng"), và hành tỏi phi sẵn. */
const NOT_FRESH_ANYWHERE = /\d\s*(?:chai|gói|hộp|lon|hủ|hũ|can|ly|tô|khay|lốc|tuýp|xô|ống)\s*\/\s*thùng|phi sẵn/u;
/** "Phi lê" chứa chữ "lê" (trái cây) và không nói loại thịt nào. */
const FILLET = /phi lê/gu;

const FOOD_WORD = wordRegex(FOOD_SUBCATEGORIES.flatMap((c) => [...c.words]));
const FOOD_KEY_OF_WORD = new Map<string, FoodSubKey>(FOOD_SUBCATEGORIES.flatMap((c) => c.words.map((w) => [w, c.key] as const)));

const FLOWER_RES = FLOWER_SUBCATEGORIES.map((c) => ({ key: c.key, re: wordRegex(c.words) }));
/** Quà kèm của tiệm hoa: tên hay có chữ hoa, Noel nhưng không phải hoa. */
const FLOWER_GIFT_HEAD = headRegex(['nước hoa', 'nến', 'tinh dầu', 'rượu']);
/** Phải nêu loài hoa: chữ "hoa" đứng một mình thường là chữ chúc ("Vinh Hoa Cát Tường" là chậu lan). */
const NAMED_FLOWER = wordRegex(['hồng', 'cúc', 'hướng dương', 'tulip', 'ly', 'cẩm chướng', 'cẩm tú cầu', 'mẫu đơn', 'baby', 'đồng tiền', 'sen'].map((s) => `hoa ${s}`));

/** Dạng chuẩn NFC: tên nhập từ nhiều nguồn có thể mang dấu dạng tổ hợp, regex theo chữ dựng sẵn. */
const norm = (name: string): string => name.normalize('NFC').toLowerCase().trim();

export function classifyFoodSub(name: string): FoodSubKey | null {
  const n = norm(name);
  const prefix = WAREHOUSE_PREFIX.exec(n)?.[1];
  if (prefix) return prefix === 'hs' ? 'hai-san' : 'thit-tuoi';
  if (NOT_FRESH_HEAD.test(n) || NOT_FRESH_ANYWHERE.test(n)) return null;
  const word = FOOD_WORD.exec(n.replace(FILLET, ' '))?.[1];
  return word ? FOOD_KEY_OF_WORD.get(word) ?? null : null;
}

/**
 * Hoa: ngoài từ khoá hình thức (lan, thông, kệ, giỏ, bó), món nêu loài hoa ("Hoa hồng Ecuador") mà không nêu hình thức là bó hoa (hình thức
 * mặc định của tiệm). Quà kèm và tên không nêu gì ("Ophelia Lane") chỉ hiện ở "Tất cả".
 */
export function classifyFlowerSub(name: string): FlowerSubKey | null {
  const n = norm(name);
  if (FLOWER_GIFT_HEAD.test(n)) return null;
  return FLOWER_RES.find((c) => c.re.test(n))?.key ?? (NAMED_FLOWER.test(n) ? 'bo-hoa' : null);
}

/** Từ khoá nhóm tươi có đứng ngay đầu tên (sau mã kho) không. Đứng giữa tên ("Combo lẩu cá") thì tên chưa chắc nói loại hàng. */
export function foodWordAtHead(name: string): boolean {
  const n = norm(name);
  return WAREHOUSE_PREFIX.test(n) || FOOD_WORD.exec(n)?.index === 0;
}

/** Món của khu: `zoneGroup` là nhóm theo danh mục đã gán (API trả từ `categoryIds`), thiếu khi món chưa phân loại. */
export interface ZoneItem {
  name: string;
  zoneGroup?: string;
}

/** Nhóm chỉ có nhờ danh mục đã gán; tên không đủ để đoán nên hàng chưa phân loại không bao giờ rơi vào đây. */
const labelled = <K extends string>(zone: keyof typeof ZONE_CATEGORY_TREE, keys: readonly K[]): { key: K; label: string }[] =>
  keys.map((key) => ({ key, label: ZONE_CATEGORY_TREE[zone].groups.find((g) => g.key === key)!.name }));
const FOOD_EXTRA = labelled('food', ['gia-vi', 'do-kho', 'do-uong'] as const);
const FLOWER_EXTRA = labelled('flower', ['binh-hoa', 'hop-hoa', 'nen-nuoc-hoa'] as const);
export type FoodGroupKey = FoodSubKey | (typeof FOOD_EXTRA)[number]['key'];
export type FlowerGroupKey = FlowerSubKey | (typeof FLOWER_EXTRA)[number]['key'];
export const FOOD_GROUPS_ALL: readonly { key: FoodGroupKey; label: string }[] = [...FOOD_SUBCATEGORIES, ...FOOD_EXTRA];
export const FLOWER_GROUPS_ALL: readonly { key: FlowerGroupKey; label: string }[] = [...FLOWER_SUBCATEGORIES, ...FLOWER_EXTRA];

/** Nhóm mới chỉ được đếm (và hiện nút) khi khu đã phân loại đủ: dưới mức này nút sẽ bỏ sót phần lớn hàng cùng loại. */
const EXTRA_MIN_COVERAGE = 0.6;
const EXTRA_MIN_ITEMS = 3;

const assignedGroup = <K extends string>(p: ZoneItem, groups: readonly { key: K }[]): K | null => groups.find((g) => g.key === p.zoneGroup)?.key ?? null;
const foodGroupOf = (p: ZoneItem): FoodGroupKey | null => assignedGroup(p, FOOD_GROUPS_ALL) ?? classifyFoodSub(p.name);
const flowerGroupOf = (p: ZoneItem): FlowerGroupKey | null => assignedGroup(p, FLOWER_GROUPS_ALL) ?? classifyFlowerSub(p.name);

/** Lọc theo nhóm: danh mục đã gán trước, chưa gán thì đoán theo tên. `key` null = không lọc (trả nguyên danh sách). */
export function filterByFoodSub<T extends ZoneItem>(items: readonly T[], key: FoodGroupKey | null): T[] {
  return key ? items.filter((p) => foodGroupOf(p) === key) : [...items];
}
export function filterByFlowerSub<T extends ZoneItem>(items: readonly T[], key: FlowerGroupKey | null): T[] {
  return key ? items.filter((p) => flowerGroupOf(p) === key) : [...items];
}

function countGroups<B extends string, X extends string>(
  items: readonly ZoneItem[],
  base: readonly { key: B }[],
  extra: readonly { key: X }[],
  groupOf: (p: ZoneItem) => B | X | null,
  zone: readonly ZoneItem[],
): Record<B, number> & Partial<Record<X, number>> {
  const n = new Map<string, number>();
  for (const p of items) { const k = groupOf(p); if (k) n.set(k, (n.get(k) ?? 0) + 1); }
  const groups: { key: B | X }[] = [...base, ...extra];
  const assigned = zone.map((p) => assignedGroup<B | X>(p, groups)).filter((k) => k !== null);
  const ready = zone.length > 0 && assigned.length / zone.length >= EXTRA_MIN_COVERAGE;
  const shownExtra = ready ? extra.filter((g) => assigned.filter((k) => k === g.key).length >= EXTRA_MIN_ITEMS) : [];
  return Object.fromEntries([...base, ...shownExtra].map((g) => [g.key, n.get(g.key) ?? 0])) as Record<B, number> & Partial<Record<X, number>>;
}

/** Số món mỗi nhóm trên danh sách đã có. Nhóm đoán theo tên luôn có khoá (kể cả 0 món); nhóm mới chỉ có khoá khi khu đủ hàng phân loại.
 *  `zone` = cả khu; truyền vào khi `items` đã lọc bớt, để một lựa chọn dịp hay giá không làm nhóm mới lúc ẩn lúc hiện. */
export const countFoodSubs = (items: readonly ZoneItem[], zone = items) => countGroups(items, FOOD_SUBCATEGORIES, FOOD_EXTRA, foodGroupOf, zone);
export const countFlowerSubs = (items: readonly ZoneItem[], zone = items) => countGroups(items, FLOWER_SUBCATEGORIES, FLOWER_EXTRA, flowerGroupOf, zone);
