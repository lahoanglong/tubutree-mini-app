import { claimsIn } from './copy-claims-guard';

/**
 * Thẻ "Đổi xanh" ở trang sản phẩm Sống xanh / Refill (cờ `catalog.pdp_eco_swap_enabled`, mặc định TẮT, chữ chờ PO duyệt).
 * Một thẻ gọn: lượng nhựa bớt được và số chai tương đương, rồi tối đa hai thành phần chính kèm ghi chú admin đã nhập.
 *
 * API tính sẵn thẻ cho từng phân loại (`ecoSwapEntries`) và gửi ở `ProductDetail.ecoSwap` chỉ khi cờ bật; Mini App và web chỉ chọn dòng của
 * phân loại đang chọn (`pickEcoSwap`) rồi vẽ. Phần tính (đọc số chai từ mốc, lọc tuyên bố, xếp thành phần) ở máy chủ vì Zalo cân tổng dung
 * lượng thô của gói Mini; chữ thẻ vẫn một nơi là bảng dưới đây.
 *
 * Thẻ không tự tuyên bố điều gì: số gam, mốc so sánh và nguồn lấy từ sự thật Giảm nhựa ĐÃ DUYỆT (`ProductEcoFact`), số chai đọc từ chính mốc đó,
 * ghi chú thành phần là chữ admin nhập ở sản phẩm. Vì vậy không có cột "sản phẩm thường" cho thành phần và không có câu "an toàn cho…": bộ chặn
 * tuyên bố (`PROOF_CLAIMS`) cấm chữ dựng sẵn nói vậy khi chưa có giấy tờ.
 */
export const ECO_SWAP_COPY = {
  label: 'Đổi xanh',
  saved: 'Bớt ~{g} nhựa mỗi món',
  /** Thay việc mua chừng ấy chai (can Refill cũng là nhựa nên không ghi "bớt n chai"); `{size}` là dung tích chai trong mốc, có thì kèm dấu cách. Chữ tạm, chờ PO duyệt. */
  bottles: 'Thay ~{n} chai{size}',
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
  bottles: 24,
  estimate: 10,
  sourceOf: null,
  ingredients: 18,
  more: 6,
};

/** Thiếu biến thì ném lỗi, không để lộ "{n}" ra cho khách. */
export function ecoSwapCopy(key: EcoSwapCopyKey, vars: Record<string, string | number> = {}): string {
  return ECO_SWAP_COPY[key].replace(/\{(\w+)\}/g, (_m, name: string) => {
    const v = vars[name];
    if (v === undefined) throw new Error(`eco-swap: khoá "${key}" thiếu biến {${name}}`);
    return String(v);
  });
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
  /** Nhãn cho máy đọc màn hình ("Đổi xanh"). Mọi chữ của thẻ đến đã điền sẵn: client không mang bảng chữ hay hàm điền. */
  label: string;
  /** "Bớt ~1,2 kg nhựa mỗi món". */
  saved: string;
  /** "Thay ~20 chai 500ml": số chai nêu trong mốc so sánh đã duyệt; mốc không nêu đúng một số đếm thì null. */
  bottles: string | null;
  /** Mốc so sánh đã duyệt, viết hoa chữ đầu ("So với 20 chai 500ml cùng loại"); null khi sự thật không có mốc. */
  baseline: string | null;
  /** Dòng chú thích trước nguồn: "So với 20 chai 500ml cùng loại · Ước tính" (không có mốc thì chỉ "Ước tính"). */
  lead: string;
  sourceUrl: string;
  /** Tên miền nguồn: Mini App ghi chữ (webview Zalo chặn link ngoài), web đặt link. */
  sourceHost: string;
  /** "Nguồn: pannature.org". */
  sourceLabel: string;
  /** "Thành phần chính" kèm "+n" khi còn thành phần không vẽ; null khi thẻ không có thành phần. */
  ingredientsLabel: string | null;
  ingredients: EcoSwapIngredient[];
  /** Số thành phần còn lại không vẽ trên thẻ (khách xem đủ ở dòng gập Thành phần). */
  moreIngredients: number;
}

/** Một dòng của `ProductDetail.ecoSwap`: `variationId` null là thẻ của cả sản phẩm, dùng cho mọi phân loại không có dòng riêng. */
export interface EcoSwapEntry extends EcoSwapView {
  variationId: string | null;
}

/** Sự thật đã duyệt API đọc được (`PublicEcoFact` của eco-facts.rules), chỉ phần thẻ cần. */
export interface EcoSwapFact {
  kind: string;
  variationId: string | null;
  valueGrams: number | null;
  baselineText: string | null;
  sourceUrl: string;
}

export interface EcoSwapInput {
  ecoFacts: readonly EcoSwapFact[];
  variationId: string | null;
  /** `Product.ingredients` (JSON admin nhập): mảng `{ name, benefit? }`; sai kiểu thì coi như không có. */
  ingredients?: unknown;
}

/**
 * Cùng cách viết với `ecoGrams` của app-core (spec `eco-swap.spec.ts` ở app-core so hai hàm): làm tròn tới 10 g, dưới 10 g giữ đúng số, từ
 * 1.000 g hiện kg một chữ số thập phân, dưới 1.000 g không bao giờ hiện "1,0 kg". `ecoGrams` nằm trên đường gói đầu của Mini nên không đổi chỗ.
 */
export function ecoSwapGrams(grams: number | null | undefined): string | null {
  if (typeof grams !== 'number' || !Number.isFinite(grams) || grams <= 0) return null;
  const g = Math.round(grams);
  if (g < 1000) return `${g < 10 ? g : Math.min(990, Math.round(g / 10) * 10)} g`;
  return `${(Math.round(g / 100) / 10).toFixed(1).replace('.', ',')} kg`;
}

/** Tên miền của nguồn https ("pannature.org"); nguồn không phải https thì null (thẻ không vẽ). Cùng cách đọc với `hostOf` của app-core. */
export function ecoSourceHost(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.hostname.replace(/^www\./, '') : null;
  } catch {
    return null;
  }
}

/**
 * Số chai nguyên đứng ngay trước chữ "chai": "20 chai", "1.200 chai" (dấu chấm hàng nghìn). Số lẻ ("1,5 chai") và khoảng ("20-30 chai") không khớp:
 * thà không có số chai còn hơn ghi sai một con số lên thẻ.
 */
const BOTTLES = /(?:^|[^\d.,\-–])(\d{1,3}(?:\.\d{3})+|\d{1,5})\s*chai(?![\p{L}])/iu;
/** Mốc ghi khoảng số có dấu cách ("20 – 30 chai", "20 đến 30 chai") thì cũng không có số chai: BOTTLES chỉ thấy số sau. */
const RANGE = /\d\s*(?:[-–—]|đến|tới)\s*\d/iu;
/**
 * Số đếm bao bì ("3 lốc", "6 chai"). Mốc có hơn một số đếm ("3 lốc 6 chai", "1 chai 5 lít và 20 chai") thì số chai cần phép nhân hay phép chọn
 * mà mã không đoán được: không ghi số chai.
 */
/** Dung tích chai ngay sau "chai" trong mốc: "500ml", "1,5 lít", "1L". */
const SIZE = /chai\s+(\d+(?:[.,]\d+)?\s*(?:ml|l|lít))(?![\p{L}])/iu;
const COUNTS =/\d\s*(?:chai|lốc|thùng|can|túi|hộp|gói|bình|két)(?![\p{L}])/giu;
/** Ghi chú nói tới da, tay hay trẻ nhỏ đứng trước: đó là điều khách của nhóm hàng này hỏi nhiều nhất. Biên từ theo chữ cái Unicode. */
const SKIN_KID = /(?:^|[^\p{L}])(?:da|tay|bé|trẻ|dịu)(?![\p{L}])/iu;

const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const clip = (s: string): string => (s.length > NOTE_MAX ? `${s.slice(0, NOTE_MAX - 1).trimEnd()}…` : s);

function swapIngredients(raw: unknown): Pick<EcoSwapView, 'ingredients' | 'moreIngredients'> {
  const seen = new Set<string>();
  const all: EcoSwapIngredient[] = [];
  for (const i of Array.isArray(raw) ? (raw as { name?: unknown; benefit?: unknown; fromFallback?: unknown }[]) : []) {
    // Dòng dự phòng do mã suy từ tên món hay bao bì (`product-copy-fallback`): không phải chữ admin nhập, thẻ không nhắc lại.
    if (i?.fromFallback === true) continue;
    const name = text(i?.name);
    const key = name.toLowerCase();
    if (name === '' || seen.has(key)) continue;
    seen.add(key);
    const note = text(i?.benefit);
    // Ghi chú có tuyên bố y tế, tuyên bố cần giấy tờ ("an toàn", "100%") hay "tự nhiên" chỉ còn tên: cùng mức `strict` mốc so sánh phải qua khi
    // duyệt (`eco-facts.rules.ts`), vì thẻ đứng cạnh con số có nguồn nên không nâng đỡ chữ chưa kiểm.
    all.push({ name, note: note !== '' && claimsIn(note, 'strict').length === 0 ? clip(note) : null });
  }
  const rank = (i: EcoSwapIngredient): number => (i.note === null ? 2 : SKIN_KID.test(i.note) ? 0 : 1);
  // `sort` ổn định: cùng hạng giữ thứ tự admin nhập.
  const picked = [...all].sort((a, b) => rank(a) - rank(b)).slice(0, ECO_SWAP_INGREDIENTS_MAX);
  return { ingredients: picked, moreIngredients: all.length - picked.length };
}

/** Sự thật Giảm nhựa áp cho phân loại: dòng của đúng phân loại thắng dòng cả sản phẩm (cùng luật `ecoFactsFor` của app-core). */
function plasticFact(facts: readonly EcoSwapFact[], variationId: string | null): EcoSwapFact | undefined {
  let pick: EcoSwapFact | undefined;
  for (const f of facts) {
    if (f?.kind !== 'PLASTIC_AVOIDED' || (f.variationId != null && f.variationId !== variationId)) continue;
    if (!pick || (pick.variationId == null && f.variationId != null)) pick = f;
  }
  return pick;
}

/**
 * Thẻ của một phân loại; null (không vẽ gì) khi không có sự thật Giảm nhựa đã duyệt với số gam dương và nguồn https. Can 10L và chai 500ml ra hai
 * con số khác nhau.
 */
export function ecoSwapView(input: EcoSwapInput, picked?: Pick<EcoSwapView, 'ingredients' | 'moreIngredients'>): EcoSwapView | null {
  const fact = plasticFact(Array.isArray(input.ecoFacts) ? input.ecoFacts : [], input.variationId);
  const g = fact ? ecoSwapGrams(fact.valueGrams) : null;
  const sourceHost = fact && typeof fact.sourceUrl === 'string' ? ecoSourceHost(fact.sourceUrl) : null;
  if (!fact || !g || !sourceHost) return null;
  const base = text(fact.baselineText);
  const n = RANGE.test(base) || (base.match(COUNTS)?.length ?? 0) !== 1 ? 0 : Number((BOTTLES.exec(base)?.[1] ?? '0').replace(/\./g, ''));
  const size = SIZE.exec(base)?.[1];
  const baseline = base !== '' ? base.charAt(0).toUpperCase() + base.slice(1) : null;
  const { ingredients, moreIngredients } = picked ?? swapIngredients(input.ingredients);
  return {
    label: ecoSwapCopy('label'),
    saved: ecoSwapCopy('saved', { g }),
    bottles: n > 0 ? ecoSwapCopy('bottles', { n: n.toLocaleString('vi-VN'), size: size ? ` ${size}` : '' }) : null,
    baseline,
    lead: [baseline, ecoSwapCopy('estimate')].filter(Boolean).join(' · '),
    sourceUrl: fact.sourceUrl,
    sourceHost,
    sourceLabel: ecoSwapCopy('sourceOf', { host: sourceHost }),
    ingredientsLabel:
      ingredients.length === 0 ? null : moreIngredients > 0 ? `${ecoSwapCopy('ingredients')} ${ecoSwapCopy('more', { n: moreIngredients })}` : ecoSwapCopy('ingredients'),
    ingredients,
    moreIngredients,
  };
}

/**
 * Các dòng `ProductDetail.ecoSwap`: thẻ cả sản phẩm (nếu có) rồi thẻ của từng phân loại KHÁC thẻ cả sản phẩm. Phân loại không có dòng riêng
 * dùng dòng `variationId: null`; không có dòng nào thì mảng rỗng (API không gửi khoá).
 */
export function ecoSwapEntries(ecoFacts: readonly EcoSwapFact[], variationIds: readonly string[], ingredients: unknown): EcoSwapEntry[] {
  // Thành phần không theo phân loại: tính một lần cho mọi dòng.
  const picked = swapIngredients(ingredients);
  const base = ecoSwapView({ ecoFacts, variationId: null }, picked);
  const out: EcoSwapEntry[] = base ? [{ variationId: null, ...base }] : [];
  const same = base ? JSON.stringify(base) : null;
  for (const id of new Set(variationIds)) {
    const v = ecoSwapView({ ecoFacts, variationId: id }, picked);
    if (v && JSON.stringify(v) !== same) out.push({ variationId: id, ...v });
  }
  return out;
}

/**
 * Thẻ của phân loại đang chọn từ `ProductDetail.ecoSwap` (dòng riêng, không có thì dòng cả sản phẩm); API cũ, cờ tắt hay dòng thiếu chữ thì null
 * (không vẽ). Chỉ kiểm hai trường thẻ cần để không vỡ: chữ chính và danh sách thành phần.
 */
export function pickEcoSwap(raw: unknown, variationId: string | null | undefined): EcoSwapView | null {
  const rows = (Array.isArray(raw) ? raw : []) as EcoSwapEntry[];
  const row = rows.find((r) => r?.variationId != null && r.variationId === variationId) ?? rows.find((r) => r?.variationId == null);
  return row && typeof row.saved === 'string' && Array.isArray(row.ingredients) ? row : null;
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
