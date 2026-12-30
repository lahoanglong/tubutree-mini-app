import { flowerExpressOpenAt } from './flower-zone';
import { FLOWER_EXPRESS_CLOSE, FLOWER_EXPRESS_OPEN, isHcmAddress, isHcmWardCode, type HcmAddressInput } from './zone-delivery';
import { foodDeliveryFor, foodShiftedDay, isDayOff, type FoodDelivery, type ZoneDaysOff } from './zone-days-off';

/**
 * Máy kiểm tra "địa chỉ này có được giao Thực phẩm / Hoa không" và "điểm Refill nào gần nhất": phần thuần cho trang khách, không đọc mạng, đồng hồ hay DB.
 * Ranh giới chốt 09/12: chỉ TP.HCM cũ (gồm TP. Thủ Đức); 66 phường của mã tỉnh 84_VN129 thuộc Bình Dương cũ, Bà Rịa-Vũng Tàu cũ và Côn Đảo bị loại
 * (đối chiếu API địa giới Pancake 16/12: 168 phường/xã, 102 giao được). Nguồn chạy thật vẫn là cấu hình `zones.hcm_excluded_wards`; bảng dưới là mốc đối chiếu cho khách khi chưa tải cấu hình.
 */
export const HCM_EXCLUDED_WARDS_129: readonly (readonly [code: string, name: string])[] = [
  ['84_VN129100', 'Phường Tân Hiệp'],
  ['84_VN129101', 'Phường Tân Khánh'],
  ['84_VN129102', 'Phường Vũng Tàu'],
  ['84_VN129103', 'Phường Tam Thắng'],
  ['84_VN129104', 'Phường Rạch Dừa'],
  ['84_VN129105', 'Phường Phước Thắng'],
  ['84_VN129106', 'Phường Long Hương'],
  ['84_VN129107', 'Phường Bà Rịa'],
  ['84_VN129108', 'Phường Tam Long'],
  ['84_VN129109', 'Phường Tân Hải'],
  ['84_VN129110', 'Phường Tân Phước'],
  ['84_VN129111', 'Phường Phú Mỹ'],
  ['84_VN129112', 'Phường Tân Thành'],
  ['84_VN129136', 'Xã Thường Tân'],
  ['84_VN129137', 'Xã Bắc Tân Uyên'],
  ['84_VN129138', 'Xã Phú Giáo'],
  ['84_VN129139', 'Xã Phước Hòa'],
  ['84_VN129140', 'Xã Phước Thành'],
  ['84_VN129141', 'Xã An Long'],
  ['84_VN129142', 'Xã Trừ Văn Thố'],
  ['84_VN129143', 'Xã Bàu Bàng'],
  ['84_VN129144', 'Xã Long Hòa'],
  ['84_VN129145', 'Xã Thanh An'],
  ['84_VN129146', 'Xã Dầu Tiếng'],
  ['84_VN129147', 'Xã Minh Thạnh'],
  ['84_VN129148', 'Xã Châu Pha'],
  ['84_VN129149', 'Xã Long Hải'],
  ['84_VN129150', 'Xã Long Điền'],
  ['84_VN129151', 'Xã Phước Hải'],
  ['84_VN129152', 'Xã Đất Đỏ'],
  ['84_VN129153', 'Xã Nghĩa Thành'],
  ['84_VN129154', 'Xã Ngãi Giao'],
  ['84_VN129155', 'Xã Kim Long'],
  ['84_VN129156', 'Xã Châu Đức'],
  ['84_VN129157', 'Xã Bình Giã'],
  ['84_VN129158', 'Xã Xuân Sơn'],
  ['84_VN129159', 'Xã Hồ Tràm'],
  ['84_VN129160', 'Xã Xuyên Mộc'],
  ['84_VN129161', 'Xã Hòa Hội'],
  ['84_VN129162', 'Xã Bàu Lâm'],
  ['84_VN129163', 'Đặc khu Côn Đảo'],
  ['84_VN129164', 'Xã Bình Châu'],
  ['84_VN129165', 'Xã Hòa Hiệp'],
  ['84_VN129166', 'Xã Long Sơn'],
  ['84_VN129168', 'Phường Thới Hòa'],
  ['84_VN12979', 'Phường Đông Hòa'],
  ['84_VN12980', 'Phường Dĩ An'],
  ['84_VN12981', 'Phường Tân Đông Hiệp'],
  ['84_VN12982', 'Phường An Phú'],
  ['84_VN12983', 'Phường Bình Hòa'],
  ['84_VN12984', 'Phường Lái Thiêu'],
  ['84_VN12985', 'Phường Thuận An'],
  ['84_VN12986', 'Phường Thuận Giao'],
  ['84_VN12987', 'Phường Thủ Dầu Một'],
  ['84_VN12988', 'Phường Phú Lợi'],
  ['84_VN12989', 'Phường Chánh Hiệp'],
  ['84_VN12990', 'Phường Bình Dương'],
  ['84_VN12991', 'Phường Hòa Lợi'],
  ['84_VN12992', 'Phường Phú An'],
  ['84_VN12993', 'Phường Tây Nam'],
  ['84_VN12994', 'Phường Long Nguyên'],
  ['84_VN12995', 'Phường Bến Cát'],
  ['84_VN12996', 'Phường Chánh Phú Hòa'],
  ['84_VN12997', 'Phường Vĩnh Tân'],
  ['84_VN12998', 'Phường Bình Cơ'],
  ['84_VN12999', 'Phường Tân Uyên'],
];

export const HCM_EXCLUDED_WARD_CODES_129: readonly string[] = HCM_EXCLUDED_WARDS_129.map(([code]) => code);

export interface OldAreaAddress extends HcmAddressInput {
  district?: string | null;
}

const canonWardCode = (v: string | null | undefined): string => (v ?? '').trim().toUpperCase().replace(/_/g, '');
const excludedCanonCodes = new Set(HCM_EXCLUDED_WARD_CODES_129.map(canonWardCode));
// Giữ dấu: "Xã Thạnh An" (Cần Giờ) và "Xã Thanh An" (Bình Dương cũ) chỉ khác nhau ở dấu.
const exactName = (v: string | null | undefined): string => (v ?? '').normalize('NFC').trim().toLowerCase();
const excludedExactNames = new Set(HCM_EXCLUDED_WARDS_129.map(([, name]) => exactName(name)));

/**
 * Địa chỉ thuộc TP.HCM địa giới cũ (gồm TP. Thủ Đức): luật chung cho ngày giao dự kiến và lấy Pin tận nơi. Mã phường quyết định; tên tỉnh đã lưu
 * (có thể là "Bình Dương" chung mã 129) không quyết định. Không biết nơi nào thì trả false, tức lấy mốc xa hơn và không hứa.
 * Địa chỉ cũ 3 cấp (có quận, chưa có mã phường mới) xét theo tên tỉnh và quận.
 */
export function isHcmOldArea(a: OldAreaAddress): boolean {
  const code = canonWardCode(a.wardCode);
  if (code.startsWith('84VN')) {
    if (!isHcmWardCode(code) || excludedCanonCodes.has(code)) return false;
    // Mã 129 đã đủ để kết luận; mã 79 không nằm trong bảng loại nên xét thêm tên phường.
    return code.startsWith('84VN129') || !excludedExactNames.has(exactName(a.ward));
  }
  if (!(a.district ?? '').trim()) return false;
  if (/c[oô]n [dđ][aả]o/i.test(`${a.district} ${a.ward ?? ''}`.normalize('NFC'))) return false;
  return isHcmAddress({ province: a.province, ward: a.ward });
}

export type ZoneCheckStatus = 'ok' | 'blocked';

export interface ZoneCheckInput {
  provinceCode: string;
  wardCode: string;
  ward?: string;
  /** Danh sách loại lấy từ cấu hình; thiếu thì dùng bảng 66 phường ở trên. */
  excludedWards?: readonly string[];
  now: Date;
  /** Giờ chốt Thực phẩm HH:MM (cấu hình `zoneCutoff`); thiếu hoặc sai khuôn thì 21:00. */
  cutoff?: string | null;
  /** Ngày nghỉ giao của từng khu (cấu hình `zoneDaysOff`). */
  daysOff?: ZoneDaysOff | null;
}

export interface ZoneCheckResult {
  status: ZoneCheckStatus;
  /** Thực phẩm: giao ngày mai nếu đặt trước giờ chốt, ngày kia nếu quá giờ. Null khi địa chỉ ngoài vùng giao. */
  food: (FoodDelivery & { /** "dd/mm", chỉ có khi ngày nghỉ dời ngày giao. */ shiftedTo?: string }) | null;
  /** Hoa: hoả tốc hôm nay chỉ còn khi còn khung giao kịp (giờ Việt Nam) và hôm nay không nghỉ (`dayOff` chỉ có khi nghỉ). Null khi địa chỉ ngoài vùng giao. */
  flower: { expressOpen: boolean; dayOff?: true; window: string } | null;
}

export function checkZoneDelivery(input: ZoneCheckInput): ZoneCheckResult {
  const excluded = input.excludedWards ?? HCM_EXCLUDED_WARD_CODES_129;
  const ok = isHcmAddress({ provinceCode: input.provinceCode, wardCode: input.wardCode, ward: input.ward }, excluded);
  if (!ok) return { status: 'blocked', food: null, flower: null };
  const vn = new Date(input.now.getTime() + 7 * 3_600_000);
  const minutes = vn.getUTCHours() * 60 + vn.getUTCMinutes();
  const foodOff = input.daysOff?.food;
  const dayOff = isDayOff(vn.toISOString().slice(0, 10), input.daysOff?.flower);
  const shiftedTo = foodShiftedDay(input.now, input.cutoff, foodOff);
  return {
    status: 'ok',
    food: { ...foodDeliveryFor(input.now, input.cutoff, foodOff), ...(shiftedTo ? { shiftedTo } : {}) },
    flower: {
      // Cùng luật máy chủ dùng khi nhận đơn Hoa: còn ít nhất một khung hôm nay cách bây giờ đủ FLOWER_LEAD_MINUTES.
      expressOpen: !dayOff && flowerExpressOpenAt(minutes),
      ...(dayOff ? { dayOff } : {}),
      window: `${FLOWER_EXPRESS_OPEN}–${FLOWER_EXPRESS_CLOSE}`,
    },
  };
}

const fold = (v: string | null | undefined): string =>
  (v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Bỏ tiền tố hành chính để gõ "tan hiep" cũng khớp "Phường Tân Hiệp". */
const bareName = (v: string): string => fold(v).replace(/^(phuong|xa|dac khu|thi tran|quan|huyen) /, '');

export interface WardOption {
  code: string;
  name: string;
}

/**
 * Lọc phường/xã theo chữ khách gõ (không dấu, không phân biệt hoa thường, khớp phần đầu từng từ). Kết quả khớp đầu tên xếp trước; tối đa `limit`.
 * Chữ trống trả danh sách rỗng: khách phải gõ mới thấy gợi ý, không đổ cả 168 dòng.
 */
export function searchWards(wards: readonly WardOption[], query: string, limit = 8): WardOption[] {
  const q = bareName(query);
  if (!q) return [];
  const scored: { w: WardOption; rank: number }[] = [];
  for (const w of wards) {
    const name = bareName(w.name);
    const rank = name.startsWith(q) ? 0 : name.split(' ').some((t) => t.startsWith(q)) || name.includes(q) ? 1 : -1;
    if (rank >= 0) scored.push({ w, rank });
  }
  return scored.sort((a, b) => a.rank - b.rank || a.w.name.localeCompare(b.w.name, 'vi')).slice(0, limit).map((s) => s.w);
}

export interface RefillPointLike {
  name: string;
  provinceName: string;
}

/**
 * Điểm Refill (kho nhận vỏ chai) hợp với địa chỉ: cùng tỉnh/thành thì xếp trước, theo tên. Danh mục công khai chỉ có tên và tỉnh (không toạ độ,
 * không phường), nên "gần nhất" là cùng thành phố; không có điểm nào cùng thành phố thì trả rỗng (màn hình nói thật, không chỉ điểm xa).
 */
export function refillPointsFor<T extends RefillPointLike>(points: readonly T[], provinceName: string): T[] {
  const want = bareProvince(provinceName);
  if (!want) return [];
  return points.filter((p) => bareProvince(p.provinceName) === want).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

const bareProvince = (v: string): string => {
  const n = fold(v).replace(/^(tinh|thanh pho|tp) /, '');
  return n === 'sai gon' || n === 'hcm' ? 'ho chi minh' : n;
};
