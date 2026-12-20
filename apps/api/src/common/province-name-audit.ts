import { isHcmProvince } from '../modules/waste-exchange/core/waste-pickup-rules';

/**
 * Đếm tên tỉnh đã lưu trong các mã tỉnh chung nhiều tỉnh cũ (danh mục Pancake sau sáp nhập: Bà Rịa-Vũng Tàu, Bình Dương, Hồ Chí Minh
 * cùng một mã). Bản Mini cũ tra tên chỉ theo mã nên luôn ghi tên đứng đầu nhóm: tên đó là nhóm có thể sai, các tên khác chắc đúng.
 * Chỉ trả mã tỉnh, tên tỉnh và số đếm; mã phường chỉ dùng để chia nhóm Hồ Chí Minh, không đưa ra ngoài.
 */
export type ProvinceCountRow = { code: string; name: string; wardCode: string | null; count: number };
export type ProvinceOption = { code: string; name: string };

export type ProvinceNameGroup = {
  code: string;
  /** Tên đứng đầu nhóm trong danh mục: bản Mini cũ ghi tên này cho mọi tỉnh của nhóm. */
  firstName: string;
  total: number;
  names: { name: string; count: number; first: boolean; inList: boolean }[];
  /**
   * Chỉ nhóm có Hồ Chí Minh và có danh sách phường loại (`zones.hcm_excluded_wards`): các dòng mang tên đầu nhóm chia theo phường.
   * Phường không nằm trong danh sách loại là phường của TP.HCM cũ, nên tên lưu gần chắc sai.
   */
  hcmSplit: { oldHcmWard: number; otherWard: number; noWard: number } | null;
};

export type ProvinceNameAudit = {
  groups: ProvinceNameGroup[];
  /** Số dòng mang tên đầu nhóm trong mọi nhóm chung mã (có thể sai, cần tra thêm). */
  atRisk: number;
  /** Số dòng gần chắc sai ở nhóm Hồ Chí Minh; null khi không nhóm nào được chia (không có danh sách phường loại cùng mã tỉnh). */
  likelyWrongHcm: number | null;
  /**
   * Số mã phường trong danh sách loại thuộc mã tỉnh của nhóm Hồ Chí Minh. Danh sách thiếu (vài mã) thì mọi phường còn lại bị tính là
   * phường TP.HCM cũ và số gần chắc sai bị phóng to: người đọc so số này với số phường thật của Bình Dương + Bà Rịa-Vũng Tàu cũ.
   */
  excludedWardsInGroup: number;
  /** Số dòng có mã tỉnh không có trong danh mục (kể cả mã rỗng). */
  unknownCode: number;
};

export function auditProvinceNames(
  rows: readonly ProvinceCountRow[],
  opts: { provinces: readonly ProvinceOption[]; excludedWards?: ReadonlySet<string> },
): ProvinceNameAudit {
  const namesByCode = new Map<string, string[]>();
  for (const p of opts.provinces) {
    const list = namesByCode.get(p.code) ?? [];
    if (!list.includes(p.name)) list.push(p.name);
    namesByCode.set(p.code, list);
  }
  const excluded = opts.excludedWards;
  let unknownCode = 0;
  let atRisk = 0;
  let likelyWrongHcm: number | null = null;
  const groups = new Map<string, ProvinceNameGroup>();
  const hcmCodes = [...namesByCode].filter(([, names]) => names.length > 1 && names.some((n) => isHcmProvince(n))).map(([code]) => code);
  const excludedWardsInGroup = excluded ? [...excluded].filter((w) => hcmCodes.some((c) => w.startsWith(c))).length : 0;

  for (const r of rows) {
    const listed = namesByCode.get(r.code);
    if (!listed) {
      unknownCode += r.count;
      continue;
    }
    if (listed.length < 2) continue;
    const firstName = listed[0]!;
    let g = groups.get(r.code);
    if (!g) {
      // Danh sách phường loại phải thuộc chính mã tỉnh này; khác mã thì mọi phường đều "ngoài danh sách" và số chắc-sai thành giả.
      const hcmGroup = listed.some((n) => isHcmProvince(n)) && !isHcmProvince(firstName) && !!excluded && [...excluded].some((w) => w.startsWith(r.code));
      g = { code: r.code, firstName, total: 0, names: [], hcmSplit: hcmGroup && excluded ? { oldHcmWard: 0, otherWard: 0, noWard: 0 } : null };
      if (g.hcmSplit) likelyWrongHcm ??= 0;
      groups.set(r.code, g);
    }
    g.total += r.count;
    let entry = g.names.find((n) => n.name === r.name);
    if (!entry) {
      entry = { name: r.name, count: 0, first: r.name === firstName, inList: listed.includes(r.name) };
      g.names.push(entry);
    }
    entry.count += r.count;
    if (!entry.first) continue;
    atRisk += r.count;
    if (g.hcmSplit && excluded) {
      if (!r.wardCode) g.hcmSplit.noWard += r.count;
      else if (excluded.has(r.wardCode)) g.hcmSplit.otherWard += r.count;
      else {
        g.hcmSplit.oldHcmWard += r.count;
        likelyWrongHcm = (likelyWrongHcm ?? 0) + r.count;
      }
    }
  }

  const codeOrder = [...namesByCode.keys()];
  const ordered = [...groups.values()].sort((a, b) => codeOrder.indexOf(a.code) - codeOrder.indexOf(b.code));
  for (const g of ordered) {
    const listed = namesByCode.get(g.code)!;
    const rank = (n: string) => (listed.includes(n) ? listed.indexOf(n) : listed.length);
    g.names.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name, 'vi'));
  }
  return { groups: ordered, atRisk, likelyWrongHcm, excludedWardsInGroup, unknownCode };
}
