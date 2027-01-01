/**
 * Gộp danh mục tỉnh 63 dòng (tên cũ) của Pancake thành một dòng mỗi mã tỉnh mới, chỉ để hiển thị và tìm: tên và mã của dòng giữ lại nguyên như
 * API trả, nên địa chỉ lưu và đơn gửi đi không đổi cách ghi.
 */
export interface ProvinceRow {
  code: string;
  name: string;
  /** Tên cũ đã gộp vào dòng này. */
  aliases?: string[];
}

const fold = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** 34 tỉnh, thành sau sáp nhập 2025 (Pancake còn ghi Huế là "Thừa Thiên Huế"). */
const NEW_NAMES: ReadonlySet<string> = new Set(
  [
    'Hà Nội', 'Cao Bằng', 'Tuyên Quang', 'Điện Biên', 'Lai Châu', 'Sơn La', 'Lào Cai', 'Thái Nguyên', 'Lạng Sơn', 'Quảng Ninh', 'Bắc Ninh', 'Phú Thọ',
    'Hải Phòng', 'Hưng Yên', 'Ninh Bình', 'Thanh Hóa', 'Nghệ An', 'Hà Tĩnh', 'Quảng Trị', 'Huế', 'Thừa Thiên Huế', 'Đà Nẵng', 'Quảng Ngãi', 'Gia Lai',
    'Khánh Hòa', 'Đắk Lắk', 'Lâm Đồng', 'Đồng Nai', 'Hồ Chí Minh', 'Tây Ninh', 'Đồng Tháp', 'Vĩnh Long', 'An Giang', 'Cần Thơ', 'Cà Mau',
  ].map(fold),
);

/** Tên tỉnh trước sáp nhập 2025 theo tỉnh hiện nay. Địa chỉ bản cũ đã lưu vẫn mang tên cũ (mã tỉnh đúng, tên tra theo dòng đầu của mã). */
const MERGED_INTO: Readonly<Record<string, readonly string[]>> = {
  'Tuyên Quang': ['Hà Giang'],
  'Lào Cai': ['Yên Bái'],
  'Thái Nguyên': ['Bắc Kạn'],
  'Phú Thọ': ['Vĩnh Phúc', 'Hòa Bình'],
  'Bắc Ninh': ['Bắc Giang'],
  'Hưng Yên': ['Thái Bình'],
  'Hải Phòng': ['Hải Dương'],
  'Ninh Bình': ['Hà Nam', 'Nam Định'],
  'Quảng Trị': ['Quảng Bình'],
  'Đà Nẵng': ['Quảng Nam'],
  'Quảng Ngãi': ['Kon Tum'],
  'Gia Lai': ['Bình Định'],
  'Khánh Hòa': ['Ninh Thuận'],
  'Lâm Đồng': ['Đắk Nông', 'Bình Thuận'],
  'Đắk Lắk': ['Phú Yên'],
  'Hồ Chí Minh': ['Bình Dương', 'Bà Rịa-Vũng Tàu'],
  'Đồng Nai': ['Bình Phước'],
  'Tây Ninh': ['Long An'],
  'Cần Thơ': ['Sóc Trăng', 'Hậu Giang'],
  'Vĩnh Long': ['Bến Tre', 'Trà Vinh'],
  'Đồng Tháp': ['Tiền Giang'],
  'Cà Mau': ['Bạc Liêu'],
  'An Giang': ['Kiên Giang'],
};

const CURRENT_BY_OLD: ReadonlyMap<string, string> = new Map(Object.entries(MERGED_INTO).flatMap(([now, old]) => old.map((o) => [fold(o), now] as const)));

/** Chữ cho khách đọc; Pancake vẫn ghi Huế theo tên cũ nên dữ liệu lưu và gửi đi giữ nguyên tên đó. */
export const displayProvinceName = (name: string): string => (fold(name.replace(/^\s*tỉnh\s+/i, '')) === 'thua thien hue' ? 'Huế' : name);

/** Tên tỉnh để HIỂN THỊ địa chỉ đã lưu; không đổi dữ liệu lưu hay gửi đi. Tên không thuộc danh sách cũ thì giữ nguyên. */
export const currentProvinceName = (name: string): string => CURRENT_BY_OLD.get(fold(name.replace(/^\s*tỉnh\s+/i, ''))) ?? displayProvinceName(name);

/** Nhóm cùng mã không có tên nào thuộc 34 tên mới (Pancake đổi cách viết) thì giữ đủ các dòng, không bỏ dòng nào. */
export function mergeProvinces(rows: readonly ProvinceRow[]): ProvinceRow[] {
  const byCode = new Map<string, ProvinceRow[]>();
  for (const r of rows) byCode.set(r.code, [...(byCode.get(r.code) ?? []), r]);
  return rows.flatMap((r) => {
    const group = byCode.get(r.code)!;
    const main = group.find((g) => NEW_NAMES.has(fold(g.name)));
    if (!main) return [r];
    if (r !== main) return [];
    const aliases = group.filter((g) => g !== main).map((g) => g.name);
    return [aliases.length ? { ...main, aliases } : main];
  });
}

export const provinceLabel = (p: ProvinceRow): string => {
  const name = displayProvinceName(p.name);
  return p.aliases?.length ? `${name} (gồm ${p.aliases.join(', ')})` : name;
};

/** Lọc không dấu theo nhãn, nên tìm được cả tên cũ lẫn tên mới. */
export function filterProvinces<T extends ProvinceRow>(list: readonly T[], query: string): T[] {
  const q = fold(query);
  return q ? list.filter((p) => fold(`${p.name} ${provinceLabel(p)}`).includes(q)) : [...list];
}

/** Dòng tỉnh mới của một dòng tên cũ (dán địa chỉ). Không quy được về đúng một dòng thì giữ nguyên. */
export function canonicalProvince<T extends ProvinceRow>(rows: readonly T[], p: T): T {
  const same = mergeProvinces(rows).filter((m) => m.code === p.code);
  return same.length === 1 ? (same[0] as T) : p;
}
