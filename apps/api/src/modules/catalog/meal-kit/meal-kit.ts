import { MEAL_KIT_LIMIT, MEAL_KIT_MAX_TOTAL, MEAL_KIT_MIN_TOTAL, type MealKit, type MealKitLine, type MealKitPeople } from '@tubutree/shared-types';

/**
 * Cờ riêng của thực đơn 1 chạm: tắt (mặc định) thì `GET /meal-kits` trả danh sách rỗng và hai app không hiện khối. Khoá nằm ở file không import service
 * để `public-config.ts` đọc được mà không kéo theo CatalogService.
 */
export const MEAL_KIT_ENABLED_KEY = 'commerce.meal_kit_enabled';

/** Một món đang bán trong khu Thực phẩm, còn hàng, kèm phân loại sẽ bỏ vào giỏ. */
export interface MealKitCandidate {
  slug: string;
  name: string;
  thumbnail: string | null;
  variationId: string;
  price: number;
  stock: number;
  sold: number;
}

interface Ingredient {
  role: string;
  /** Từ khoá (không dấu, chữ thường) tìm trong tên món; từ khoá đứng trước được ưu tiên. */
  keywords: readonly string[];
  /** Số đơn vị cho 2 người. */
  perTwo: number;
}

export interface Recipe {
  id: string;
  title: string;
  subtitle: string;
  ingredients: readonly Ingredient[];
}

/** Công thức cố định: tên món cho khách, nguyên liệu tìm theo từ khoá trong catalog thật. Thiếu nguyên liệu bắt buộc thì thực đơn không hiện. */
export const RECIPES: readonly Recipe[] = [
  { id: 'thit-kho-canh-rau', title: 'Thịt kho trứng và canh rau', subtitle: 'Bữa cơm nhà quen thuộc', ingredients: [
    { role: 'Thịt ba chỉ', keywords: ['ba chi', 'thit heo', 'thit ba roi'], perTwo: 1 },
    { role: 'Trứng', keywords: ['trung ga', 'trung vit', 'trung'], perTwo: 1 },
    { role: 'Rau canh', keywords: ['rau muong', 'cai ngot', 'rau den', 'bi xanh'], perTwo: 1 },
    { role: 'Cà chua', keywords: ['ca chua'], perTwo: 1 },
  ] },
  { id: 'ca-kho-canh-chua', title: 'Cá kho và canh chua', subtitle: 'Đậm đà, ăn với cơm nóng', ingredients: [
    { role: 'Cá', keywords: ['ca basa', 'ca loc', 'ca ro phi', 'ca tra', 'ca'], perTwo: 1 },
    { role: 'Cà chua', keywords: ['ca chua'], perTwo: 1 },
    { role: 'Dứa', keywords: ['thom', 'dua'], perTwo: 1 },
    { role: 'Rau thơm', keywords: ['ngo om', 'rau thom', 'hanh la'], perTwo: 1 },
  ] },
  { id: 'ga-rang-canh-bi', title: 'Gà rang và canh bí', subtitle: 'Nhẹ bụng, hợp cả nhà', ingredients: [
    { role: 'Gà', keywords: ['dui ga', 'uc ga', 'canh ga', 'ga'], perTwo: 1 },
    { role: 'Bí', keywords: ['bi do', 'bi xanh', 'bi'], perTwo: 1 },
    { role: 'Hành tỏi', keywords: ['toi', 'hanh tim', 'hanh'], perTwo: 1 },
    { role: 'Rau luộc', keywords: ['bap cai', 'cai thao', 'su su', 'rau'], perTwo: 1 },
  ] },
  { id: 'bo-xao-rau', title: 'Bò xào rau củ', subtitle: 'Nhanh, đủ chất', ingredients: [
    { role: 'Thịt bò', keywords: ['thit bo', 'bo'], perTwo: 1 },
    { role: 'Rau xào', keywords: ['cai ngot', 'dau que', 'ca rot', 'rau muong'], perTwo: 1 },
    { role: 'Hành tây', keywords: ['hanh tay', 'hanh'], perTwo: 1 },
    { role: 'Canh', keywords: ['khoai tay', 'bi xanh', 'su su'], perTwo: 1 },
  ] },
  { id: 'suon-kho-canh', title: 'Sườn rim và canh củ', subtitle: 'Ngọt thịt, canh thanh', ingredients: [
    { role: 'Sườn', keywords: ['suon non', 'suon heo', 'suon'], perTwo: 1 },
    { role: 'Củ quả', keywords: ['ca rot', 'khoai tay', 'su hao', 'cu cai'], perTwo: 1 },
    { role: 'Rau ăn kèm', keywords: ['dua leo', 'cai xanh', 'rau'], perTwo: 1 },
    { role: 'Gia vị tươi', keywords: ['toi', 'hanh', 'gung'], perTwo: 1 },
  ] },
];

/** Bỏ dấu, chữ thường, "đ" → "d": cùng một dạng để so tên món với từ khoá. */
export function normalizeVi(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase();
}

/** Khớp theo từ nguyên (không phải chuỗi con): "ca" không khớp "cai ngot". */
function hasWords(name: string, kw: string): boolean {
  return ` ${name.replace(/[^a-z0-9]+/g, ' ').trim()} `.includes(` ${kw} `);
}

/** Món hợp nhất cho nguyên liệu: từ khoá đứng trước thắng, rồi bán chạy, rồi rẻ, rồi slug để hai lần gọi cho cùng kết quả. */
export function pickCandidate(ing: Ingredient, pool: readonly MealKitCandidate[], taken: ReadonlySet<string>): MealKitCandidate | null {
  let best: { c: MealKitCandidate; k: number } | null = null;
  for (const c of pool) {
    if (taken.has(c.slug) || !(c.price > 0) || c.stock < 1) continue;
    const name = normalizeVi(c.name);
    const k = ing.keywords.findIndex((kw) => hasWords(name, kw));
    if (k < 0) continue;
    if (!best || k < best.k || (k === best.k && (c.sold > best.c.sold || (c.sold === best.c.sold && (c.price < best.c.price || (c.price === best.c.price && c.slug < best.c.slug)))))) best = { c, k };
  }
  return best?.c ?? null;
}

const MAX_EXTRA_UNITS = 2;

/**
 * Dựng một thực đơn cho `people` người: số lượng nhân theo đầu người (làm tròn lên), không vượt tồn. Còn thiếu mốc Miễn phí giao hàng thì cộng tối đa
 * `MAX_EXTRA_UNITS` đơn vị cho nguyên liệu chính (dòng đầu) khi vẫn trong trần. Tổng ngoài [MIN, MAX] hoặc thiếu nguyên liệu thì null.
 */
export function planMealKit(recipe: Recipe, people: MealKitPeople, pool: readonly MealKitCandidate[], freeshipThreshold: number): MealKit | null {
  const taken = new Set<string>();
  const picks: { c: MealKitCandidate; role: string; qty: number }[] = [];
  for (const ing of recipe.ingredients) {
    const c = pickCandidate(ing, pool, taken);
    if (!c) return null;
    taken.add(c.slug);
    picks.push({ c, role: ing.role, qty: Math.min(c.stock, Math.max(1, Math.ceil((ing.perTwo * people) / 2))) });
  }
  const sum = () => picks.reduce((s, p) => s + p.c.price * p.qty, 0);
  const main = picks[0]!;
  for (let i = 0; i < MAX_EXTRA_UNITS && sum() < freeshipThreshold && main.qty < main.c.stock && sum() + main.c.price <= MEAL_KIT_MAX_TOTAL; i++) main.qty += 1;
  const total = sum();
  if (total < MEAL_KIT_MIN_TOTAL || total > MEAL_KIT_MAX_TOTAL) return null;
  const lines: MealKitLine[] = picks.map((p) => ({ slug: p.c.slug, name: p.c.name, thumbnail: p.c.thumbnail, variationId: p.c.variationId, quantity: p.qty, unitPrice: p.c.price, role: p.role }));
  return { id: recipe.id, title: recipe.title, subtitle: recipe.subtitle, people, lines, total, freeship: total >= freeshipThreshold, gap: Math.max(0, freeshipThreshold - total) };
}

/** Các thực đơn hiện được cho `people` người: đủ Miễn phí giao hàng trước, rồi rẻ trước, tối đa `MEAL_KIT_LIMIT`. */
export function planMealKits(people: MealKitPeople, pool: readonly MealKitCandidate[], freeshipThreshold: number): MealKit[] {
  return RECIPES.map((r) => planMealKit(r, people, pool, freeshipThreshold))
    .filter((k): k is MealKit => k !== null)
    .sort((a, b) => Number(b.freeship) - Number(a.freeship) || a.total - b.total || (a.id < b.id ? -1 : 1))
    .slice(0, MEAL_KIT_LIMIT);
}
