import { MINIAPP_RESTRICTED_BRANDS, MINIAPP_RESTRICTED_CATEGORY_IDS } from '../catalog/miniapp-restricted';
import { foldVietnamese } from '../catalog/search-text';
import {
  comboFits,
  GIFT_BUDGET_RANGE,
  GIFT_BUDGETS,
  GIFT_COMBO_ITEMS_MAX,
  GIFT_COMBO_QTY_MAX,
  GIFT_RECIPIENTS,
  type GiftBudget,
  type GiftCandidate,
  type GiftComboLine,
  type GiftRecipient,
} from './gift-ai-combo';

/**
 * Bộ quà Tết của trang `/tet` (phần thuần): lắp sẵn theo mức tiền và người nhận từ kho đang bán, không gọi AI nên cùng kho thì luôn ra cùng bộ
 * (trang được lập chỉ mục). Giá là giá thẻ thật, không giảm thêm.
 */

export type TetGiftKind = 'tea' | 'coffee' | 'cocoa' | 'nutmilk' | 'granola' | 'biscuit' | 'dried' | 'coconut';

/** Loại hàng đọc từ tên, xét theo thứ tự. Tên không khớp thì không vào quà Tết: thà thiếu món còn hơn đưa gia vị hay đồ tẩy rửa vào bộ quà. */
const KIND_RULES: readonly (readonly [TetGiftKind, RegExp])[] = [
  ['tea', /^trà /],
  ['coffee', /^cà phê /],
  ['cocoa', /^(socola|chocolate|cacao) /],
  ['nutmilk', /^(sữa hạt|bột hạt(?! nêm)) /],
  ['granola', /^(túi tím )?granola /],
  ['biscuit', /^(bánh mầm|bánh gạo|thanh gạo) /],
  ['dried', /^(xoài|mít|chuối|khoai|thanh long|dứa|táo|nho|mận|hồng|dâu|trái cây|hoa quả|hạt điều|hạt mắc ca|hạt macca|hạnh nhân|óc chó) ([^-–,(]* )?sấy /],
  ['coconut', /^(mật hoa dừa|mật cô đặc|đường hoa dừa) /],
];
/** Hàng cho bé (có món chỉ ghi ở tên, không gán danh mục) và tên nói công dụng sức khoẻ: không làm quà Tết. */
const NOT_A_GIFT = /cho bé|giảm cân|thải độc|detox/;
/**
 * Hàng đóng sẵn thành quà, dò trên tên đã bỏ dấu: trang ghi "chưa gồm hộp đựng quà" nên kệ không được có món này.
 * Chữ "hộp" đứng riêng là quy cách bán ("Hộp 12 gói"), vẫn nhận.
 */
const GIFT_PACK = /(?<![a-z0-9])(hop|set|combo|gio)[^a-z0-9]*qua(?![a-z])/;
/** "Hộp quả" (trái cây) và "phù hợp quà tặng" bỏ dấu cũng thành "hop qua": bỏ các chữ này trước khi bỏ dấu. */
const NOT_PACK_WORDS = /quả|qủa|(phù|thích) hợp/g;

/** Loại hàng hợp từng người nhận, loại đứng trước được chọn trước. */
const RECIPIENT_KINDS: Record<GiftRecipient, readonly TetGiftKind[]> = {
  partner: ['tea', 'coffee', 'biscuit', 'granola', 'coconut', 'dried', 'nutmilk'],
  family: ['nutmilk', 'granola', 'biscuit', 'dried', 'coconut', 'tea', 'coffee'],
  colleague: ['coffee', 'cocoa', 'biscuit', 'granola', 'dried', 'tea', 'coconut'],
};

/** Giá mỗi món nhắm tới theo mức tiền: chỉ để chọn giữa các món cùng loại, không hiện cho khách. */
const IDEAL_ITEM_PRICE: Record<GiftBudget, number> = { under500k: 100_000, '500k-1m': 160_000, over1m: 250_000 };

const SET_ITEMS_MIN = 3;
/** Ít món hơn mức này thì các bộ gần như giống nhau: ẩn cả kệ. */
const SHELF_PRODUCTS_MIN = 4;
const FOOD_CATEGORIES: ReadonlySet<string> = new Set(['cat-food', 'cat-coffee']);
const EXCLUDED_CATEGORIES: ReadonlySet<string> = new Set(['cat-baby', ...MINIAPP_RESTRICTED_CATEGORY_IDS]);
const EXCLUDED_BRANDS: ReadonlySet<string> = new Set(MINIAPP_RESTRICTED_BRANDS.map((b) => b.toLowerCase()));

export function tetGiftKind(name: string): TetGiftKind | null {
  const full = name.normalize('NFC').toLowerCase();
  if (NOT_A_GIFT.test(full) || GIFT_PACK.test(foldVietnamese(full.replace(NOT_PACK_WORDS, 'x')))) return null;
  const head = `${full.replace(/^(\s*\[[^\]]*\])+/, '').trim()} `;
  return KIND_RULES.find(([, re]) => re.test(head))?.[0] ?? null;
}

/** Món hợp làm quà Tết: thực phẩm hay đồ uống có loại nhận ra được, không phải hàng cho bé, không thuộc nhóm có công dụng sức khoẻ hay làm đẹp. */
export function isTetGiftProduct(c: Pick<GiftCandidate, 'name' | 'brand' | 'categoryIds'>): boolean {
  return (
    c.categoryIds.some((id) => FOOD_CATEGORIES.has(id)) &&
    !c.categoryIds.some((id) => EXCLUDED_CATEGORIES.has(id)) &&
    !EXCLUDED_BRANDS.has((c.brand ?? '').trim().toLowerCase()) &&
    tetGiftKind(c.name) !== null
  );
}

/** Kho còn đủ món khác nhau để mở kệ hay không; đếm theo sản phẩm, không theo phân loại. */
export function hasTetGiftShelf(pool: readonly GiftCandidate[]): boolean {
  return new Set(pool.filter(isTetGiftProduct).map((c) => c.productId)).size >= SHELF_PRODUCTS_MIN;
}

export interface TetGiftPlan {
  recipient: GiftRecipient;
  budget: GiftBudget;
  lines: GiftComboLine[];
}

/** Mỗi mức tiền một bộ cho từng người nhận. Mức nào không lắp đủ bằng hàng đang có thì bỏ, không độn món lạ. */
export function buildTetGiftSets(pool: readonly GiftCandidate[]): TetGiftPlan[] {
  const byKind = new Map<TetGiftKind, GiftCandidate[]>();
  for (const c of pool) {
    if (!isTetGiftProduct(c)) continue;
    const kind = tetGiftKind(c.name)!;
    byKind.set(kind, [...(byKind.get(kind) ?? []), c]);
  }
  const byVariation = new Map(pool.map((c) => [c.variationId, c]));
  const out: TetGiftPlan[] = [];
  for (const budget of GIFT_BUDGETS) {
    const used = new Set<string>();
    const seen = new Set<string>();
    for (const recipient of GIFT_RECIPIENTS) {
      const lines = fillSet(byKind, RECIPIENT_KINDS[recipient], budget, used);
      if (!lines || !comboFits(lines, byVariation, budget)) continue;
      const key = lines
        .map((l) => l.variationId)
        .sort()
        .join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      for (const l of lines) used.add(l.productId);
      out.push({ recipient, budget, lines });
    }
  }
  return out;
}

function fillSet(byKind: ReadonlyMap<TetGiftKind, readonly GiftCandidate[]>, kinds: readonly TetGiftKind[], budget: GiftBudget, used: ReadonlySet<string>): GiftComboLine[] | null {
  const range = GIFT_BUDGET_RANGE[budget];
  const ideal = IDEAL_ITEM_PRICE[budget];
  const picked: GiftCandidate[] = [];
  let total = 0;
  for (const kind of kinds) {
    if (picked.length === GIFT_COMBO_ITEMS_MAX || (picked.length >= SET_ITEMS_MIN && total >= range.min)) break;
    // Món chưa nằm trong bộ khác cùng mức tiền đi trước, rồi tới giá gần mức nhắm; hoà thì giữ thứ tự kho (bán chạy trước).
    const best = [...(byKind.get(kind) ?? [])]
      .filter((c) => total + c.price <= range.max)
      .sort((a, b) => Number(used.has(a.productId)) - Number(used.has(b.productId)) || Math.abs(a.price - ideal) - Math.abs(b.price - ideal))[0];
    if (!best) continue;
    picked.push(best);
    total += best.price;
  }
  if (picked.length < SET_ITEMS_MIN) return null;
  const quantity = new Map(picked.map((c) => [c.variationId, 1]));
  const byPrice = [...picked].sort((a, b) => a.price - b.price);
  while (total < range.min) {
    const next = byPrice.find((c) => quantity.get(c.variationId)! < Math.min(GIFT_COMBO_QTY_MAX, c.stock) && total + c.price <= range.max);
    if (!next) return null;
    quantity.set(next.variationId, quantity.get(next.variationId)! + 1);
    total += next.price;
  }
  return picked.map((c) => ({ productId: c.productId, variationId: c.variationId, quantity: quantity.get(c.variationId)! }));
}
