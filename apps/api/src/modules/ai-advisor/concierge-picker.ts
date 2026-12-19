import { FLOWER_OCCASIONS, type FlowerOccasionKey } from '@tubutree/shared-types';

export const MEALKIT_MIN_BUDGET = 150_000;
export const MEALKIT_MAX_BUDGET = 250_000;
export const FLOWER_MIN_BUDGET = 100_000;
export const FLOWER_MAX_BUDGET = 5_000_000;
/** Dịp có thể mua đắt hơn ngân sách tối đa chừng này khi không đủ mẫu dưới ngân sách. */
const FLOWER_STRETCH = 0.2;
const FLOWER_PICKS = 3;

export interface PickCandidate {
  id: string;
  name: string;
  slug: string;
  thumbnail: string | null;
  /** Giá đang bán của phân loại đại diện còn hàng. */
  price: number;
  variationId: string;
  tags: readonly string[];
  /** Kiện giao của món (`TUBU` hoặc `MERCHANT:<gian hàng>`, cùng khoá tách kiện ở checkout). Giỏ bữa cơm chỉ ghép món cùng kiện. */
  parcel?: string;
}

/** Thẻ nguồn bộ sưu tập của tiệm hoa (cùng bảng với bộ lọc /hoa-tuoi), vì importer không gắn `dip-*` cho mọi mẫu. */
const OCCASION_SOURCE_TAGS: Record<FlowerOccasionKey, readonly string[]> = {
  'sinh-nhat': ['bo-hoa', 'hoa-hong-ecuador', 'set-hoa-qua'],
  'khai-truong': ['ke-hoa-chuc-mung', 'hoa-su-kien'],
  tet: [],
  'chia-buon': ['ke-hoa-chia-buon'],
  noel: [],
};

/** Hai khối trợ lý (chọn hoa + viết thiệp ở /hoa-tuoi, giỏ bữa cơm ở /thuc-pham): mặc định TẮT, chữ chờ PO duyệt. Tắt thì ba endpoint trả 404 và web không vẽ khối. */
export const AI_CONCIERGE_ENABLED_KEY = 'zones.ai_concierge_enabled';

export const isFlowerOccasion = (v: string): v is FlowerOccasionKey => FLOWER_OCCASIONS.some((o) => o.key === v);

export function flowerOccasionDbTags(occasion: FlowerOccasionKey): string[] {
  const occ = FLOWER_OCCASIONS.find((o) => o.key === occasion);
  return occ ? [occ.tag, ...(OCCASION_SOURCE_TAGS[occasion] ?? [])] : [];
}

const byClosenessThenId = (budget: number) => (a: PickCandidate, b: PickCandidate) =>
  Math.abs(budget - a.price) - Math.abs(budget - b.price) || a.id.localeCompare(b.id);

/**
 * Chọn tối đa 3 mẫu hoa cho dịp và ngân sách: ưu tiên mẫu giá sát ngân sách mà không vượt; thiếu mẫu thì lấy thêm mẫu hơn ngân sách tới 20%.
 * Hàm thuần: ứng viên đã được lọc theo dịp, còn hàng và công khai ở tầng DB.
 */
export function pickFlowers(cands: readonly PickCandidate[], budget: number): { picks: PickCandidate[]; overBudget: boolean } {
  const ok = cands.filter((c) => c.price > 0);
  const within = ok.filter((c) => c.price <= budget).sort(byClosenessThenId(budget));
  const picks = within.slice(0, FLOWER_PICKS);
  if (picks.length >= FLOWER_PICKS) return { picks, overBudget: false };
  const stretch = ok
    .filter((c) => c.price > budget && c.price <= budget * (1 + FLOWER_STRETCH))
    .sort(byClosenessThenId(budget))
    .slice(0, FLOWER_PICKS - picks.length);
  return { picks: [...picks, ...stretch], overBudget: stretch.length > 0 };
}

export type MealRole = 'protein' | 'veg' | 'extra';

const word = (words: readonly string[]) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])(?:${[...words].sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\p{N}])`, 'iu');
const PROTEIN_RE = word(['thịt', 'ba chỉ', 'ba rọi', 'sườn', 'nạc', 'giò', 'đùi gà', 'cánh gà', 'ức gà', 'gà', 'heo', 'lợn', 'bò', 'vịt', 'cá', 'tôm', 'mực', 'cua', 'ghẹ', 'nghêu', 'sò', 'trứng', 'đậu hũ', 'đậu phụ']);
const VEG_RE = word(['rau', 'củ', 'cải', 'cà chua', 'cà rốt', 'cà tím', 'hành', 'tỏi', 'bí', 'khoai', 'nấm', 'bắp', 'xà lách', 'dưa leo', 'dưa chuột', 'mướp', 'su su', 'su hào', 'bầu', 'súp lơ', 'bông cải', 'măng', 'ngô']);
const EXTRA_RE = word(['trái cây', 'táo', 'cam', 'chuối', 'xoài', 'nho', 'dưa hấu', 'ổi', 'lê', 'bưởi', 'gừng', 'sả', 'ớt', 'chanh']);

/** Vai trò trong bữa cơm; thịt/cá/trứng thắng khi tên có cả hai nhóm (vd "rau củ nấu thịt" tính là đạm). */
export function mealRole(name: string): MealRole | null {
  const n = name.normalize('NFC').toLowerCase();
  if (PROTEIN_RE.test(n)) return 'protein';
  if (VEG_RE.test(n)) return 'veg';
  if (EXTRA_RE.test(n)) return 'extra';
  return null;
}

/** Món lẻ quá đắt không hợp bữa cơm gia đình; chặn để một món không ăn hết ngân sách. */
const MEAL_ITEM_MAX = 140_000;
const POOL = { protein: 12, veg: 14, extra: 8 } as const;
const BASKETS = 2;

export interface MealKitBasket {
  items: PickCandidate[];
  total: number;
  /** Mốc miễn phí giao của kiện chứa giỏ; null = kiện này không có mốc miễn phí giao (gian hàng chưa đặt). */
  freeshipFrom: number | null;
  freeship: boolean;
  /** Còn thiếu bao nhiêu tới miễn phí giao; 0 khi đã đủ hoặc kiện không có mốc. */
  freeshipGap: number;
}

/** Mốc miễn phí giao theo khoá kiện (`PickCandidate.parcel`); null = không miễn phí giao. */
export type FreeshipFromOf = (parcel: string) => number | null;

const toBasket = (items: PickCandidate[], freeshipFrom: number | null): MealKitBasket => {
  const total = items.reduce((s, i) => s + i.price, 0);
  return { items, total, freeshipFrom, freeship: freeshipFrom !== null && total >= freeshipFrom, freeshipGap: freeshipFrom === null ? 0 : Math.max(0, freeshipFrom - total) };
};

/** Mọi giỏ (1 đạm + 1-2 rau củ + tuỳ chọn 1 món phụ) dựng được từ món của MỘT kiện, tổng không vượt `cap`. */
function kitsOfParcel(cands: readonly PickCandidate[], cap: number, freeshipFrom: number | null): MealKitBasket[] {
  const pool: Record<MealRole, PickCandidate[]> = { protein: [], veg: [], extra: [] };
  for (const c of cands) {
    const role = mealRole(c.name);
    if (role) pool[role].push(c);
  }
  const proteins = pool.protein.slice(0, POOL.protein);
  const vegs = pool.veg.slice(0, POOL.veg);
  const extras: (PickCandidate | null)[] = [null, ...pool.extra.slice(0, POOL.extra)];
  const vegSets: PickCandidate[][] = vegs.map((v) => [v]);
  for (const [i, a] of vegs.entries()) for (const b of vegs.slice(i + 1)) vegSets.push([a, b]);
  const out: MealKitBasket[] = [];
  for (const p of proteins) {
    for (const vs of vegSets) {
      for (const ex of extras) {
        const items = [p, ...vs, ...(ex ? [ex] : [])];
        if (items.reduce((s, i) => s + i.price, 0) <= cap) out.push(toBasket(items, freeshipFrom));
      }
    }
  }
  return out;
}

/**
 * Dựng tối đa 2 giỏ bữa cơm có tổng không vượt ngân sách. Mỗi giỏ chỉ gồm món của MỘT kiện giao, để "đủ miễn phí giao" đúng với phí thật ở
 * checkout (mỗi kiện tính phí riêng theo mốc của nơi giao). Ưu tiên giỏ đạt miễn phí giao mà rẻ nhất, rồi nhiều loại món hơn; chưa đạt thì giỏ gần
 * ngân sách nhất. Hai giỏ trả về khác món đạm nhau. Thuần và xác định: cùng đầu vào cho cùng kết quả.
 */
export function buildMealKits(cands: readonly PickCandidate[], budget: number, freeshipFromOf: FreeshipFromOf): MealKitBasket[] {
  const cap = Math.min(Math.max(budget, MEALKIT_MIN_BUDGET), MEALKIT_MAX_BUDGET);
  const byParcel = new Map<string, PickCandidate[]>();
  for (const c of [...cands].sort((a, b) => a.id.localeCompare(b.id))) {
    if (c.price <= 0 || c.price > MEAL_ITEM_MAX) continue;
    const group = byParcel.get(c.parcel ?? '');
    if (group) group.push(c);
    else byParcel.set(c.parcel ?? '', [c]);
  }
  const all = [...byParcel].flatMap(([parcel, group]) => kitsOfParcel(group, cap, freeshipFromOf(parcel)));
  const key = (b: MealKitBasket) => b.items.map((i) => i.id).join('|');
  const rank = (a: MealKitBasket, b: MealKitBasket) => {
    if (a.freeship !== b.freeship) return a.freeship ? -1 : 1;
    if (a.freeship) return a.total - b.total || b.items.length - a.items.length || key(a).localeCompare(key(b));
    return b.total - a.total || b.items.length - a.items.length || key(a).localeCompare(key(b));
  };
  all.sort(rank);
  const out: MealKitBasket[] = [];
  const usedProteins = new Set<string>();
  for (const b of all) {
    const protein = b.items[0]?.id;
    if (!protein || usedProteins.has(protein)) continue;
    usedProteins.add(protein);
    out.push(b);
    if (out.length >= BASKETS) break;
  }
  return out;
}

export type CardTone = 'am-ap' | 'vui' | 'trang-trong';
export const CARD_TONES: readonly CardTone[] = ['am-ap', 'vui', 'trang-trong'];

export const CARD_VARIANTS = 3;

const CARD_OPENERS: Record<FlowerOccasionKey, readonly string[]> = {
  'sinh-nhat': [
    'Chúc mừng sinh nhật{to}! Chúc bạn luôn vui khoẻ, bình an và hạnh phúc.',
    'Sinh nhật vui vẻ{to}! Mong mỗi ngày của bạn đều ngập tràn tiếng cười.',
    'Gửi{to} bó hoa nhỏ cùng lời chúc sinh nhật: tuổi mới thật nhiều niềm vui và thành công.',
  ],
  'khai-truong': [
    'Chúc mừng khai trương{to}! Chúc việc kinh doanh thuận lợi, đông khách và phát đạt.',
    'Khai trương hồng phát{to}! Chúc cửa hàng ngày càng thịnh vượng.',
    'Gửi{to} lời chúc mừng ngày khai trương: buôn may bán đắt, vạn sự hanh thông.',
  ],
  tet: [
    'Chúc mừng năm mới{to}! Chúc một năm an khang, nhiều niềm vui và may mắn.',
    'Xuân sang chúc{to} vạn sự như ý, gia đình sum vầy hạnh phúc.',
    'Năm mới gửi{to} bó hoa xuân cùng lời chúc sức khoẻ và bình an.',
  ],
  'chia-buon': [
    'Xin chia buồn cùng gia đình{to}. Mong mọi người sớm vững lòng và có thêm sức mạnh.',
    'Xin gửi{to} lời chia buồn sâu sắc. Cầu mong người đã khuất được yên nghỉ.',
    'Thành kính phân ưu cùng gia đình{to}. Mong gia quyến sớm nguôi ngoai nỗi đau.',
  ],
  noel: [
    'Giáng sinh an lành{to}! Chúc bạn một mùa lễ ấm áp bên người thân.',
    'Chúc{to} một mùa Noel thật vui, nhiều tiếng cười và bình an.',
    'Gửi{to} bó hoa mùa Giáng sinh cùng lời chúc năm mới nhiều niềm vui.',
  ],
};

/** Ba câu chúc dự phòng khi AI chưa bật hoặc lỗi: gắn tên người nhận nếu có. */
export function fallbackCards(occasion: FlowerOccasionKey, recipient: string | undefined): string[] {
  const name = recipient?.trim();
  return (CARD_OPENERS[occasion] ?? []).map((t) => t.replace('{to}', name ? ` ${name}` : ''));
}

export function fallbackCard(occasion: FlowerOccasionKey, recipient: string | undefined): string {
  return fallbackCards(occasion, recipient)[0] ?? '';
}

/** Tách đầu ra AI thành tối đa 3 lời chúc: mỗi dòng một lời, bỏ số thứ tự/gạch đầu dòng, bỏ trùng và dòng rỗng. */
export function parseCards(raw: string, max: number): string[] {
  const out: string[] = [];
  for (const line of raw.split('\n')) {
    const text = cleanCard(line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ''), max);
    if (text && !out.includes(text)) out.push(text);
    if (out.length === CARD_VARIANTS) break;
  }
  return out;
}

/** Làm sạch lời AI trả về: bỏ ngoặc kép bao ngoài và dòng thừa, gộp khoảng trắng, cắt gọn ở cuối câu trong `max` ký tự. */
export function cleanCard(raw: string, max: number): string {
  let t = raw.replace(/\s+/g, ' ').trim().replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim();
  const chars = [...t];
  if (chars.length <= max) return t;
  t = chars.slice(0, max).join('');
  const cut = Math.max(t.lastIndexOf('. '), t.lastIndexOf('! '), t.lastIndexOf('? '));
  return cut >= max * 0.4 ? t.slice(0, cut + 1) : `${t.slice(0, max - 1).trimEnd()}…`;
}
