import { claimsIn } from './copy-claims-guard';
import { fillTemplate } from '../copy-template';
import { ecoFactsFor, hostOf } from '../eco/fact-lines';
import { ecoGrams } from '../eco/facts';

/**
 * Thẻ "Đổi xanh" ở trang sản phẩm Sống xanh / Refill (Mini App và web, THUẦN; cờ `catalog.pdp_eco_swap_enabled`, mặc định TẮT, chữ chờ PO duyệt).
 * Một thẻ gọn: lượng nhựa bớt được và số chai tương đương, rồi tối đa hai thành phần chính kèm ghi chú admin đã nhập.
 *
 * Thẻ không tự tuyên bố điều gì: số gam, mốc so sánh và nguồn lấy từ sự thật Giảm nhựa ĐÃ DUYỆT (`ProductEcoFact`), số chai đọc từ chính mốc đó,
 * ghi chú thành phần là chữ admin nhập ở sản phẩm. Vì vậy không có cột "sản phẩm thường" cho thành phần và không có câu "an toàn cho…": bộ chặn
 * tuyên bố (`PROOF_CLAIMS`) cấm chữ dựng sẵn nói vậy khi chưa có giấy tờ. Chữ tách khỏi `shop-copy.ts` như `refill-saving.ts` để không vào gói đầu Mini.
 */
export const ECO_SWAP_COPY = {
  label: 'Đổi xanh',
  saved: 'Bớt ~{g} nhựa mỗi món',
  bottles: '≈ {n} chai nhựa',
  estimate: 'Ước tính',
  sourceOf: 'Nguồn: {host}',
  ingredients: 'Thành phần chính',
  more: '+{n}',
} as const;

export type EcoSwapCopyKey = keyof typeof ECO_SWAP_COPY;

/** Trần độ dài sau khi điền giá trị xấu nhất (khổ 320: lượng nhựa và số chai cùng một dòng); null = chữ theo dữ liệu, tự xuống dòng. Chỉ spec đọc. */
export const ECO_SWAP_COPY_MAX: Record<EcoSwapCopyKey, number | null> = {
  label: 10,
  saved: 28,
  bottles: 18,
  estimate: 10,
  sourceOf: null,
  ingredients: 18,
  more: 6,
};

export function ecoSwapCopy(key: EcoSwapCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(ECO_SWAP_COPY[key], vars, key);
}

export const ECO_SWAP_INGREDIENTS_MAX = 2;
/** Ghi chú dài hơn mức này bị cắt "…" để mỗi thành phần gọn trong hai dòng ở khổ 320. */
const NOTE_MAX = 60;

export interface EcoSwapIngredient {
  name: string;
  /** Ghi chú admin nhập cho thành phần; null khi trống hoặc có tuyên bố y tế / tuyên bố cần giấy tờ. */
  note: string | null;
}

export interface EcoSwapView {
  /** "Bớt ~1,2 kg nhựa mỗi món". */
  saved: string;
  /** "≈ 20 chai nhựa": số chai nêu trong mốc so sánh đã duyệt; mốc không nêu số chai thì null. */
  bottles: string | null;
  /** Mốc so sánh đã duyệt, viết hoa chữ đầu ("So với 20 chai 500ml cùng loại"); null khi sự thật không có mốc. */
  baseline: string | null;
  sourceUrl: string;
  /** Tên miền nguồn: Mini App ghi chữ (webview Zalo chặn link ngoài), web đặt link. */
  sourceHost: string;
  ingredients: EcoSwapIngredient[];
  /** Số thành phần còn lại không vẽ trên thẻ (khách xem đủ ở dòng gập Thành phần). */
  moreIngredients: number;
}

export interface EcoSwapInput {
  /** `ProductDetail.ecoFacts`: máy chủ chỉ gửi dòng APPROVED và chỉ khi cờ `eco.product_badges_enabled` bật. */
  ecoFacts: unknown;
  variationId: string | null | undefined;
  ingredients?: readonly { name?: unknown; benefit?: unknown; fromFallback?: unknown }[] | null;
}

/**
 * Dòng Điểm cộng xanh còn lại cho Điểm nổi bật khi thẻ hiện: thẻ đã nói lượng nhựa bớt được nên dòng Giảm nhựa rời đi (một con số không hiện hai lần).
 * Thẻ không hiện thì trả nguyên danh sách.
 */
export function ecoLinesBesideSwap<T extends { kind: string }>(lines: readonly T[], swap: EcoSwapView | null): T[] {
  return swap ? lines.filter((l) => l.kind !== 'PLASTIC_AVOIDED') : [...lines];
}

/** Loại Điểm cộng xanh thẻ đã nói, để dải câu chuyện (`resolveStoryV2`, `shownEcoKinds`) không nhắc lại. */
export function ecoKindsShownBySwap(swap: EcoSwapView | null): 'PLASTIC_AVOIDED'[] {
  return swap ? ['PLASTIC_AVOIDED'] : [];
}

/**
 * Số chai nguyên đứng ngay trước chữ "chai": "20 chai", "1.200 chai" (dấu chấm hàng nghìn). Số lẻ ("1,5 chai") và khoảng ("20-30 chai") không khớp:
 * thà không có số chai còn hơn ghi sai một con số lên thẻ.
 */
const BOTTLES = /(?:^|[^\d.,\-–])(\d{1,3}(?:\.\d{3})+|\d{1,5})\s*chai(?![\p{L}])/iu;
/** Mốc ghi khoảng số có dấu cách ("20 – 30 chai", "20 đến 30 chai") thì cũng không có số chai: BOTTLES chỉ thấy số sau. */
const RANGE = /\d\s*(?:[-–—]|đến|tới)\s*\d/iu;
/** Ghi chú nói tới da, tay hay trẻ nhỏ đứng trước: đó là điều khách của nhóm hàng này hỏi nhiều nhất. Biên từ theo chữ cái Unicode. */
const SKIN_KID = /(?:^|[^\p{L}])(?:da|tay|bé|trẻ|dịu)(?![\p{L}])/iu;

const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const clip = (s: string): string => (s.length > NOTE_MAX ? `${s.slice(0, NOTE_MAX - 1).trimEnd()}…` : s);

function swapIngredients(raw: EcoSwapInput['ingredients']): Pick<EcoSwapView, 'ingredients' | 'moreIngredients'> {
  const seen = new Set<string>();
  const all: EcoSwapIngredient[] = [];
  for (const i of Array.isArray(raw) ? raw : []) {
    // Dòng dự phòng do mã suy từ tên món hay bao bì (`product-copy-fallback`): không phải chữ admin nhập, thẻ không nhắc lại.
    if (i?.fromFallback === true) continue;
    const name = text(i?.name);
    const key = name.toLowerCase();
    if (name === '' || seen.has(key)) continue;
    seen.add(key);
    const note = text(i?.benefit);
    // Ghi chú có tuyên bố y tế hay tuyên bố cần giấy tờ ("an toàn", "lành tính", "100%") chỉ còn tên: thẻ đứng cạnh con số có nguồn nên không nâng đỡ chữ chưa kiểm.
    all.push({ name, note: note !== '' && claimsIn(note, 'claims').length === 0 ? clip(note) : null });
  }
  const rank = (i: EcoSwapIngredient): number => (i.note === null ? 2 : SKIN_KID.test(i.note) ? 0 : 1);
  // `sort` ổn định: cùng hạng giữ thứ tự admin nhập.
  const picked = [...all].sort((a, b) => rank(a) - rank(b)).slice(0, ECO_SWAP_INGREDIENTS_MAX);
  return { ingredients: picked, moreIngredients: all.length - picked.length };
}

/**
 * Thẻ của phân loại đang chọn; null (không vẽ gì) khi món không có sự thật Giảm nhựa đã duyệt với số gam dương và nguồn https. Dòng của đúng phân
 * loại thắng dòng cả sản phẩm (`ecoFactsFor`), nên can 10L và chai 500ml ra hai con số khác nhau.
 */
export function ecoSwapView(input: EcoSwapInput): EcoSwapView | null {
  const fact = ecoFactsFor(input.ecoFacts, input.variationId).find((f) => f.kind === 'PLASTIC_AVOIDED');
  const g = fact ? ecoGrams(fact.valueGrams) : null;
  const sourceHost = fact && typeof fact.sourceUrl === 'string' ? hostOf(fact.sourceUrl) : null;
  if (!fact || !g || !sourceHost) return null;
  const base = text(fact.baselineText);
  const n = RANGE.test(base) ? 0 : Number((BOTTLES.exec(base)?.[1] ?? '0').replace(/\./g, ''));
  return {
    saved: ecoSwapCopy('saved', { g }),
    bottles: n > 0 ? ecoSwapCopy('bottles', { n: n.toLocaleString('vi-VN') }) : null,
    baseline: base !== '' ? base.charAt(0).toUpperCase() + base.slice(1) : null,
    sourceUrl: fact.sourceUrl,
    sourceHost,
    ...swapIngredients(input.ingredients),
  };
}

/** Thẻ chỉ vẽ khi cờ bật ĐÚNG boolean true (API cũ không có trường thì tắt). */
export function ecoSwapShown(flag: unknown, input: EcoSwapInput): EcoSwapView | null {
  return flag === true ? ecoSwapView(input) : null;
}
