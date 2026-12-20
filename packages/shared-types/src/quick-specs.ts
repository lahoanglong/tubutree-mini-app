/**
 * Thông số nhanh (Quick-Specs) của trang sản phẩm Thực phẩm (Chợ Deli) và Hoa (La Vie Est Belle), lưu ở cột `products.quickSpecs` (Json).
 * Một khuôn có phiên bản, đọc bằng `parseQuickSpecs`: giá trị lạ hay hỏng thì bỏ đúng trường đó, không ném lỗi, nên dữ liệu cũ không bao giờ làm
 * hỏng trang. Chỉ chứa dữ kiện của chính món (nơi trồng, quy cách, loài hoa, tông màu...); lời hứa dịch vụ (giao D+1, ảnh duyệt trước giao, giao
 * nhanh 2 giờ) không lưu ở đây mà app-core suy từ luật khu, để đổi luật một chỗ là mọi món đổi theo.
 * `source` là dấu vết nhập liệu (bài đăng chính chủ đã dùng để soạn): chỉ nội bộ, `toPublicQuickSpecs` bỏ trước khi trả khách.
 */

export const QUICK_SPECS_VERSION = 1;
export const QUICK_SPEC_SHORT_MAX = 60;
export const QUICK_SPEC_LONG_MAX = 280;
export const QUICK_SPEC_LIST_MAX = 4;
export const QUICK_SPEC_ITEM_MAX = 40;

export const FOOD_STORAGE_KINDS = ['cold', 'cool', 'frozen', 'dry'] as const;
export type FoodStorageKind = (typeof FOOD_STORAGE_KINDS)[number];

export const QUICK_SPEC_SOURCE_CHANNELS = [
  'facebook',
  'instagram',
  'tiktok',
  'erp',
  'manual',
] as const;
export type QuickSpecSourceChannel = (typeof QUICK_SPEC_SOURCE_CHANNELS)[number];

export interface QuickSpecSource {
  channel: QuickSpecSourceChannel;
  /** Link bài đăng (https); không có khi nguồn là ERP hay người nhập tay. */
  url?: string;
}

export interface FoodQuickSpecs {
  v: typeof QUICK_SPECS_VERSION;
  kind: 'food';
  /** Nơi trồng/nuôi hay nước sản xuất, đúng như nguồn ghi ("Đà Lạt", "Úc"). Bộ nhập bỏ cả dòng có chữ bộ chặn tuyên bố coi là cần giấy tờ ("nhập khẩu", "hữu cơ"…). */
  origin?: string;
  /** Quy cách một phần bán ("Túi 500 g", "Khay 4 miếng"). */
  pack?: string;
  storage?: FoodStorageKind;
  /** Câu bảo quản ngắn của nguồn ("Ngăn mát 2–5 °C, dùng trong 3 ngày"). */
  storageNote?: string;
  shelfLife?: string;
  /** Gợi ý món ngon, tối đa 4 tên món. */
  dishes?: string[];
  source?: QuickSpecSource;
}

export interface FlowerQuickSpecs {
  v: typeof QUICK_SPECS_VERSION;
  kind: 'flower';
  mainFlowers?: string[];
  accentFlowers?: string[];
  tones?: string[];
  /** Kích thước bó/giỏ ("Cao 45 cm · rộng 30 cm"). */
  size?: string;
  occasions?: string[];
  /** Ý nghĩa, câu chuyện bó hoa. */
  meaning?: string;
  /** Cách dưỡng hoa tươi lâu. */
  care?: string;
  source?: QuickSpecSource;
}

export type QuickSpecs = FoodQuickSpecs | FlowerQuickSpecs;
export type PublicQuickSpecs = Omit<FoodQuickSpecs, 'source'> | Omit<FlowerQuickSpecs, 'source'>;

// Ký tự điều khiển và ký tự vô hình không bao giờ có nghĩa trong một ô thông số.
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001F\u007F\u200B-\u200D\u2060\uFEFF]/g;

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(INVISIBLE, ' ').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  const chars = [...t];
  return chars.length <= max
    ? t
    : `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`;
}

function list(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of v) {
    const t = text(raw, QUICK_SPEC_ITEM_MAX);
    const key = t?.toLocaleLowerCase('vi');
    if (!t || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= QUICK_SPEC_LIST_MAX) break;
  }
  return out.length ? out : undefined;
}

function source(v: unknown): QuickSpecSource | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (!(QUICK_SPEC_SOURCE_CHANNELS as readonly unknown[]).includes(o.channel)) return undefined;
  const url = typeof o.url === 'string' && /^https:\/\/\S{4,500}$/.test(o.url) ? o.url : undefined;
  return { channel: o.channel as QuickSpecSourceChannel, ...(url ? { url } : {}) };
}

/** Bỏ khoá rỗng: khuôn đã đọc không có `undefined`, nên so hai bản (chạy lại lệnh nhập) bằng JSON là đủ. */
function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, val]) => val !== undefined)) as T;
}

/** Có ít nhất một dữ kiện ngoài phiên bản, loại và nguồn. */
function hasFacts(s: QuickSpecs): boolean {
  return Object.keys(s).some((k) => k !== 'v' && k !== 'kind' && k !== 'source');
}

/** Json của cột → khuôn sạch, hoặc null khi không có gì dùng được (sai phiên bản, sai loại, mọi trường rỗng). */
export function parseQuickSpecs(json: unknown): QuickSpecs | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  if (o.v !== QUICK_SPECS_VERSION) return null;
  if (o.kind === 'food') {
    const storage = (FOOD_STORAGE_KINDS as readonly unknown[]).includes(o.storage)
      ? (o.storage as FoodStorageKind)
      : undefined;
    const food = compact<FoodQuickSpecs>({
      v: QUICK_SPECS_VERSION,
      kind: 'food',
      origin: text(o.origin, QUICK_SPEC_SHORT_MAX),
      pack: text(o.pack, QUICK_SPEC_SHORT_MAX),
      storage,
      storageNote: text(o.storageNote, QUICK_SPEC_LONG_MAX),
      shelfLife: text(o.shelfLife, QUICK_SPEC_SHORT_MAX),
      dishes: list(o.dishes),
      source: source(o.source),
    });
    return hasFacts(food) ? food : null;
  }
  if (o.kind === 'flower') {
    const flower = compact<FlowerQuickSpecs>({
      v: QUICK_SPECS_VERSION,
      kind: 'flower',
      mainFlowers: list(o.mainFlowers),
      accentFlowers: list(o.accentFlowers),
      tones: list(o.tones),
      size: text(o.size, QUICK_SPEC_SHORT_MAX),
      occasions: list(o.occasions),
      meaning: text(o.meaning, QUICK_SPEC_LONG_MAX),
      care: text(o.care, QUICK_SPEC_LONG_MAX),
      source: source(o.source),
    });
    return hasFacts(flower) ? flower : null;
  }
  return null;
}

/** Bản trả khách: đã đọc sạch và bỏ `source` (dấu vết nhập liệu nội bộ). */
export function toPublicQuickSpecs(json: unknown): PublicQuickSpecs | null {
  const s = parseQuickSpecs(json);
  if (!s) return null;
  const { source: _internal, ...rest } = s;
  return rest;
}

/** Các đoạn chữ khách sẽ đọc, để bộ chặn tuyên bố (claimsIn) kiểm trước khi ghi. */
export function quickSpecsTexts(s: QuickSpecs): string[] {
  const out: string[] = [];
  for (const [k, val] of Object.entries(s)) {
    if (k === 'v' || k === 'kind' || k === 'source' || k === 'storage') continue;
    if (typeof val === 'string') out.push(val);
    else if (Array.isArray(val)) out.push(...val.filter((x): x is string => typeof x === 'string'));
  }
  return out;
}
