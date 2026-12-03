/**
 * Bộ lọc "Công dụng" và "Mùi hương" của Danh mục, suy từ TÊN sản phẩm và tên phân loại (cột `tags` của catalog hiện trống nên chưa có dữ liệu
 * gắn tay). Một nguồn duy nhất cho máy chủ (lọc), web và Mini App (nhãn, thứ tự, tham số URL). Khoá dùng trong URL (`use=giat,rua-tay`,
 * `scent=cam`) và trong `GET /products?use=…&scent=…`: nhiều khoá trong MỘT nhóm là "hoặc", hai nhóm với nhau là "và".
 *
 * Khớp trên chữ đã bỏ dấu, nguyên từ (không khớp "cam" trong "cam kết" hay "quế" trong "quê"). Mùi hương không áp cho thực phẩm và thực phẩm
 * chức năng (gừng, quế là nguyên liệu, không phải mùi): sản phẩm thuộc "Ăn uống" hay "Sức khoẻ" không có mùi hương.
 */
export type ProductFacetKind = 'use' | 'scent';

export interface ProductFacet {
  kind: ProductFacetKind;
  /** Khoá ASCII ổn định trong URL và API. */
  key: string;
  /** Nhãn ngắn trên chip và trong ô chọn. */
  label: string;
  /** Cụm từ đã bỏ dấu, chữ thường; khớp nguyên từ trong tên sản phẩm + tên phân loại. */
  keywords: readonly string[];
}

export const PRODUCT_FACETS: readonly ProductFacet[] = [
  { kind: 'use', key: 'giat', label: 'Giặt giũ', keywords: ['giat'] },
  { kind: 'use', key: 'rua-chen', label: 'Rửa chén & rau củ', keywords: ['rua chen', 'ho tro xa', 'ngam rua'] },
  {
    kind: 'use',
    key: 'lau-don',
    label: 'Lau dọn & vệ sinh',
    keywords: ['lau san', 'lau da nang', 'lau ban tho', 'lau noi that', 'nha tam', 'toilet', 'bon cau', 'khu mui o to', 'tinh dau treo xe', 'xit thom huong'],
  },
  { kind: 'use', key: 'rua-tay', label: 'Rửa tay', keywords: ['rua tay'] },
  { kind: 'use', key: 'toc', label: 'Chăm sóc tóc', keywords: ['dau goi', 'dau xa', 'u toc', 'duong toc', 'tam goi', 'da dau'] },
  {
    kind: 'use',
    key: 'da',
    label: 'Chăm sóc da',
    keywords: ['sua rua mat', 'dau rua mat', 'tay trang', 'mat na', 'kem chong nang', 'tay te bao chet', 'sua tam', 'gel tam', 'xa bong', 'son duong', 'duong am', 'dau bo tuoi'],
  },
  { kind: 'use', key: 'be', label: 'Cho bé', keywords: ['cho be', 'pineboo'] },
  {
    kind: 'use',
    key: 'an-uong',
    label: 'Ăn uống',
    keywords: ['granola', 'ca phe', 'duong hoa dua', 'mat hoa dua', 'nuoc tuong', 'banh', 'tra gao', 'sua hat', 'dua non', 'xoai say', 'bot hat', 'giam mat', 'teriyaki', 'thanh gao', 'socola', 'hat dinh duong', 'mat co dac'],
  },
  { kind: 'use', key: 'suc-khoe', label: 'Sức khoẻ', keywords: ['dong trung ha thao', 'nghe', 'vien nang', 'vien ngam'] },

  { kind: 'scent', key: 'cam', label: 'Cam', keywords: ['cam', 'hoa cam'] },
  { kind: 'scent', key: 'bac-ha', label: 'Bạc hà', keywords: ['bac ha'] },
  { kind: 'scent', key: 'sa-chanh', label: 'Sả chanh', keywords: ['sa chanh'] },
  { kind: 'scent', key: 'que', label: 'Quế', keywords: ['que'] },
  { kind: 'scent', key: 'buoi', label: 'Bưởi', keywords: ['buoi'] },
  { kind: 'scent', key: 'gung', label: 'Gừng', keywords: ['gung'] },
  { kind: 'scent', key: 'huong-thao', label: 'Hương thảo', keywords: ['huong thao'] },
  { kind: 'scent', key: 'quyt', label: 'Quýt', keywords: ['quyt'] },
  { kind: 'scent', key: 'go-thong', label: 'Gỗ thông', keywords: ['go thong'] },
  { kind: 'scent', key: 'tram', label: 'Tràm', keywords: ['xit tram'] },
];

/** Nhóm công dụng không có mùi hương (nguyên liệu, không phải mùi). */
const NO_SCENT_USES: ReadonlySet<string> = new Set(['an-uong', 'suc-khoe']);

/** Bỏ dấu, chữ thường, mọi ký tự khác chữ/số thành khoảng trắng, gộp khoảng trắng: "Hương Sả-Chanh!" → "huong sa chanh". */
export function foldFacetText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Cụm có chữ trùng từ khoá nhưng không phải mùi ("cam kết", "cam đoan"; "quê nhà", "quê hương" cũng thành "que" khi bỏ dấu, trùng "quế").
const NOISE_PHRASES = ['cam ket', 'cam doan', 'cam on', 'cam nhan', 'que nha', 'que huong'];
const withoutNoise = (folded: string): string => NOISE_PHRASES.reduce((t, n) => t.split(` ${n} `).join(' '), ` ${folded} `).trim();
const hasPhrase = (folded: string, phrase: string): boolean => ` ${folded} `.includes(` ${phrase} `);

export interface ProductFacetKeys {
  use: string[];
  scent: string[];
}

/** Các khoá công dụng/mùi hương của một sản phẩm, từ tên sản phẩm và tên các phân loại (nối bằng khoảng trắng). */
export function productFacetKeys(text: string): ProductFacetKeys {
  const folded = withoutNoise(foldFacetText(text));
  const hits = (kind: ProductFacetKind): string[] => PRODUCT_FACETS.filter((f) => f.kind === kind && f.keywords.some((k) => hasPhrase(folded, k))).map((f) => f.key);
  const use = hits('use');
  return { use, scent: use.some((k) => NO_SCENT_USES.has(k)) ? [] : hits('scent') };
}

const KEYS_OF = (kind: ProductFacetKind): ReadonlySet<string> => new Set(PRODUCT_FACETS.filter((f) => f.kind === kind).map((f) => f.key));
const USE_KEYS = KEYS_OF('use');
const SCENT_KEYS = KEYS_OF('scent');

/** `"giat, rua-tay,xyz"` → `['giat', 'rua-tay']`: chỉ khoá có thật của nhóm, không trùng, giữ thứ tự khai báo; chuỗi rỗng hoặc lạ → []. */
export function parseFacetList(kind: ProductFacetKind, raw: string | null | undefined): string[] {
  const allowed = kind === 'use' ? USE_KEYS : SCENT_KEYS;
  const asked = new Set((raw ?? '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => allowed.has(x)));
  return PRODUCT_FACETS.filter((f) => f.kind === kind && asked.has(f.key)).map((f) => f.key);
}

export const facetLabel = (kind: ProductFacetKind, key: string): string | null => PRODUCT_FACETS.find((f) => f.kind === kind && f.key === key)?.label ?? null;
