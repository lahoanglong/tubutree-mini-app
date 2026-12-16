import { isHcmWardCode } from '@tubutree/shared-types';
import { normalizeWardCode } from '../zone-storefronts';

/**
 * Suy ra danh sách MÃ phường mới (mã tỉnh TP.HCM: 79 hoặc 129) thuộc Bình Dương cũ và Bà Rịa-Vũng Tàu cũ từ danh mục địa giới Pancake. Danh mục mới (2 cấp) không cho biết tỉnh cũ, nhưng danh mục CŨ
 * liệt kê phường theo tỉnh cũ và mỗi phường cũ mang `new_id` (mã phường mới nó thuộc về). Thuần: nhận dữ liệu đã tải, không gọi mạng; script `scripts/hcm-wards-derive.ts` lo phần tải (chỉ GET đọc).
 *
 * An toàn: phường mới có phường cũ ở CẢ HAI phía (một phía HCM cũ, một phía Bình Dương/Vũng Tàu cũ) là mơ hồ → liệt kê ở `conflicts`, KHÔNG tự đưa vào danh sách loại (không chặn nhầm khách TP.HCM)
 * và buộc người duyệt xem. Không tìm thấy tỉnh cũ cần loại thì báo `missingProvinces` (không đoán).
 */

export interface GeoProvince {
  id: string;
  name: string;
  new_id?: string | null;
}
export interface GeoCommune {
  id: string;
  name: string;
  new_id?: string | null;
}

export type OldProvinceKey = 'hcm' | 'binh-duong' | 'ba-ria-vung-tau';

const fold = (v: string | null | undefined): string =>
  (v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Nhận diện tỉnh cũ theo tên (bỏ dấu, bỏ "Tỉnh/Thành phố"): "Tỉnh Bình Dương", "Bà Rịa - Vũng Tàu", "TP. Hồ Chí Minh". */
export function oldProvinceKey(name: string): OldProvinceKey | null {
  const n = fold(name).replace(/^(tinh|thanh pho|tp) /, '');
  if (n === 'ho chi minh' || n === 'hcm' || n === 'sai gon') return 'hcm';
  if (n === 'binh duong') return 'binh-duong';
  if (n === 'ba ria vung tau' || n === 'ba ria' || n === 'brvt') return 'ba-ria-vung-tau';
  return null;
}

export interface DeriveInput {
  provinces: readonly GeoProvince[];
  /** Phường/xã của từng tỉnh CŨ, khoá theo `id` tỉnh cũ. */
  communesByOldProvince: Readonly<Record<string, readonly GeoCommune[]>>;
}

export interface ExcludedWard {
  code: string;
  name: string;
  from: OldProvinceKey;
}

export interface DeriveResult {
  /** Mã phường mới cần loại, sắp theo mã, không trùng. */
  excluded: ExcludedWard[];
  /** Phường mới có phường cũ ở cả HCM cũ lẫn Bình Dương/Vũng Tàu cũ: KHÔNG loại tự động. */
  conflicts: { code: string; hcmOld: string[]; otherOld: string[] }[];
  /** Tỉnh cũ cần có mà không tìm thấy trong danh mục (không đoán). */
  missingProvinces: OldProvinceKey[];
  /** Phường cũ của tỉnh cần loại mà thiếu `new_id` hoặc `new_id` không phải mã tỉnh TP.HCM (84_VN79…/84_VN129…): người duyệt phải xem. */
  unmapped: { from: OldProvinceKey; name: string }[];
  counts: Record<OldProvinceKey, number>;
}

const isHcmNew = (c: string | null) => isHcmWardCode(c);

const HCM_PROVINCE_ID_RE = /^84_VN(79|129)$/;

/**
 * Mã tỉnh TP.HCM MỚI lấy động từ danh sách tỉnh (tỉnh cũ tên TP.HCM mang `new_id` là mã tỉnh mới, ví dụ `84_VN129`), để tải danh mục phường mới.
 * Thiếu hoặc không đúng dạng mã tỉnh thì null: nơi gọi dùng mã dự phòng đã kiểm API thật 16/12, không đoán.
 */
export function hcmNewProvinceId(provinces: readonly GeoProvince[]): string | null {
  for (const p of provinces) {
    if (oldProvinceKey(p.name) !== 'hcm') continue;
    const id = (p.new_id ?? '').trim();
    if (HCM_PROVINCE_ID_RE.test(id)) return id;
  }
  return null;
}

export function deriveExcludedWards(input: DeriveInput): DeriveResult {
  const oldIds: Partial<Record<OldProvinceKey, string[]>> = {};
  for (const p of input.provinces) {
    const key = oldProvinceKey(p.name);
    if (key) (oldIds[key] ??= []).push(p.id);
  }
  const need: OldProvinceKey[] = ['hcm', 'binh-duong', 'ba-ria-vung-tau'];
  const missingProvinces = need.filter((k) => !oldIds[k] || oldIds[k]!.every((id) => !(id in input.communesByOldProvince)));
  const side: Record<'hcm' | 'other', Map<string, { names: string[]; from: OldProvinceKey }>> = { hcm: new Map(), other: new Map() };
  const unmapped: DeriveResult['unmapped'] = [];
  const counts: Record<OldProvinceKey, number> = { hcm: 0, 'binh-duong': 0, 'ba-ria-vung-tau': 0 };
  for (const key of need) {
    for (const id of oldIds[key] ?? []) {
      for (const c of input.communesByOldProvince[id] ?? []) {
        counts[key] += 1;
        const code = normalizeWardCode(c.new_id ?? '');
        if (!code || !isHcmNew(code)) {
          if (key !== 'hcm') unmapped.push({ from: key, name: c.name });
          continue;
        }
        const bucket = side[key === 'hcm' ? 'hcm' : 'other'];
        const cur = bucket.get(code);
        if (cur) cur.names.push(c.name);
        else bucket.set(code, { names: [c.name], from: key });
      }
    }
  }
  const conflicts: DeriveResult['conflicts'] = [];
  const excluded: ExcludedWard[] = [];
  for (const [code, v] of side.other) {
    if (side.hcm.has(code)) {
      conflicts.push({ code, hcmOld: side.hcm.get(code)!.names, otherOld: v.names });
      continue;
    }
    excluded.push({ code, name: v.names.join(' + '), from: v.from });
  }
  excluded.sort((a, b) => a.code.localeCompare(b.code));
  conflicts.sort((a, b) => a.code.localeCompare(b.code));
  return { excluded, conflicts, missingProvinces, unmapped, counts };
}

/**
 * Kết quả có dùng được để nạp không: đủ ba tỉnh cũ, ít nhất một mã loại, không mơ hồ chưa duyệt, không phường cũ thiếu ánh xạ. Trả danh sách lý do chặn (rỗng = nạp được).
 * `allowConflicts` = người duyệt đã đọc từng `conflicts` và chấp nhận (các mã đó KHÔNG bị loại, tức vẫn giao).
 */
export function deriveBlockers(r: DeriveResult, opts: { allowConflicts?: boolean } = {}): string[] {
  const out: string[] = [];
  if (r.missingProvinces.length > 0) out.push(`Không tìm thấy tỉnh cũ trong danh mục: ${r.missingProvinces.join(', ')} (hoặc không tải được phường của tỉnh đó).`);
  if (r.excluded.length === 0) out.push('Không suy ra được mã phường nào cần loại.');
  if (r.unmapped.length > 0) out.push(`${r.unmapped.length} phường cũ của Bình Dương/Vũng Tàu thiếu new_id hoặc ngoài mã tỉnh TP.HCM 84_VN79/84_VN129 (ví dụ: ${r.unmapped.slice(0, 3).map((u) => u.name).join(', ')}): xem tay trước khi nạp.`);
  if (r.conflicts.length > 0 && !opts.allowConflicts) out.push(`${r.conflicts.length} phường mới gộp từ cả TP.HCM cũ lẫn Bình Dương/Vũng Tàu cũ (ví dụ ${r.conflicts[0]!.code}): không tự loại, người duyệt phải đọc và dùng --allow-conflicts nếu chấp nhận giao các phường đó.`);
  return out;
}
