import { CHODELI_STOREFRONT_ID_KEY } from '../../integrations/chodeli/chodeli-flags';
import { ZONES_ENABLED_KEY, ZONE_CUTOFF_KEY, ZONE_HCM_EXCLUDED_WARDS_KEY, ZONE_HCM_ONLY_ENABLED_KEY, hasValidExcludedWards, ZONE_FLOWER_ENABLED_KEY, ZONE_FOOD_ENABLED_KEY, ZONE_JSON_RULES, ZONE_STOREFRONTS_KEY } from '../zone-storefronts';
import { FLOWER_LEAD_HOURS, FLOWER_STOREFRONT_SLUG, type ZoneOwnerState } from '@tubutree/shared-types';
import { ZONE_STOREFRONT_REFS, zoneOwnerProblem } from '../zone-storefront-owner';

/** Slug gian hàng của hai mảng (trùng với PILOT_ZONES của script tạo gian hàng thử nghiệm). */
export const LAUNCH_STOREFRONT_SLUG = { food: 'cho-deli', flower: FLOWER_STOREFRONT_SLUG } as const;

export type LaunchScope = 'food' | 'flower' | 'both';

export interface LaunchStorefront {
  id: string;
  slug: string;
  isPublished: boolean;
  isPartner: boolean;
  type: string;
  takenDownAt: string | null;
  /** Số sản phẩm đang bán (đang bật, đã duyệt) của gian hàng. */
  products: number;
  /** Chủ còn vào được Cổng người bán không (cùng luật với giỏ). */
  ownerState: ZoneOwnerState;
}

/** Trạng thái hiện tại đọc từ DB (chỉ đọc): gian hàng theo mảng, giá trị cấu hình hiện có, giờ chốt người vận hành đề xuất. */
export interface LaunchState {
  storefronts: { food: LaunchStorefront | null; flower: LaunchStorefront | null };
  config: Record<string, unknown>;
  cutoff: string | null;
}

export interface LaunchChange {
  key: string;
  from: unknown;
  to: unknown;
}

export interface LaunchPlan {
  scope: LaunchScope;
  blockers: string[];
  changes: LaunchChange[];
  rollback: LaunchChange[];
  /** Thay đổi đề xuất mà luật ghi cấu hình của hệ thống từ chối (nếu có). */
  invalid: string[];
  checklist: string[];
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Kế hoạch bật khu Thực phẩm (Chợ Deli HCM, D+1) và/hoặc khu Hoa (La Vie Est Belle HCM, hoả tốc) SAU KHI chủ xác nhận. Thuần: nhận trạng thái đã đọc, trả điều kiện còn thiếu (blockers),
 * các thay đổi theo thứ tự an toàn (cờ nền, danh sách gian hàng khu, nhận diện Chợ Deli, cờ khu, giờ chốt, rồi công khai gian hàng) và kế hoạch khôi phục đảo ngược chính xác.
 * Có blocker thì không có thay đổi nào (không bật nửa vời). Khoá đã đúng giá trị thì không đổi lại (chạy lại an toàn).
 */
export function planVerticalsLaunch(state: LaunchState, scope: LaunchScope): LaunchPlan {
  const zones = scope === 'both' ? (['food', 'flower'] as const) : ([scope] as const);
  const blockers: string[] = [];
  for (const z of zones) {
    const slug = LAUNCH_STOREFRONT_SLUG[z];
    const s = state.storefronts[z];
    if (!s) blockers.push(`Chưa có gian hàng "${slug}" (mảng ${z}). Tạo bằng scripts/storefront-pilot-seed.ts rồi chủ duyệt.`);
    else {
      if (s.takenDownAt) blockers.push(`Gian hàng "${slug}" đang bị gỡ (takenDownAt).`);
      if (s.type !== 'MERCHANT' || !s.isPartner) blockers.push(`Gian hàng "${slug}" phải là đối tác MERCHANT (isPartner).`);
      const ownerProblem = zoneOwnerProblem(ZONE_STOREFRONT_REFS[z], s.ownerState);
      if (ownerProblem) blockers.push(ownerProblem);
      if (s.products < 1) blockers.push(`Gian hàng "${slug}" chưa có món nào đang bán.`);
    }
  }
  if ((zones as readonly string[]).includes('food')) {
    if (!state.cutoff || !HHMM.test(state.cutoff)) blockers.push('Thực phẩm D+1 cần giờ chốt đơn dạng HH:MM (giờ chốt trong ngày để giao ngày mai).');
  }
  // Hàng rào "Chỉ giao TP.HCM" nhận mã tỉnh 79 là TP.HCM; phường Bình Dương cũ và Bà Rịa-Vũng Tàu cũ cũng mang mã đó và chỉ bị chặn nhờ danh sách mã phường này (do chủ cung cấp,
  // seed không nạp). Danh sách rỗng hay thiếu = các phường đó LỌT: không được bật khu khi chưa nạp.
  if (!hasValidExcludedWards(state.config[ZONE_HCM_EXCLUDED_WARDS_KEY])) {
    blockers.push(`Chưa nạp "${ZONE_HCM_EXCLUDED_WARDS_KEY}" (cần ít nhất một mã phường hợp lệ dạng 84_VN79… hoặc 84_VN129… của Bình Dương cũ hoặc Bà Rịa-Vũng Tàu cũ, mang mã tỉnh 79): để trống hay chỉ có chữ/tên thì địa chỉ các phường đó lọt hàng rào Chỉ giao TP.HCM. Chủ cung cấp danh sách mã phường, nạp bằng scripts/hcm-excluded-wards.ts (dry-run trước, --apply khi chủ cho lệnh) rồi chạy lại.`);
  }
  if (state.config[ZONE_HCM_ONLY_ENABLED_KEY] === false) {
    blockers.push(`Công tắc "${ZONE_HCM_ONLY_ENABLED_KEY}" đang TẮT: hàng hai khu giao được ra ngoài TP.HCM. Bật lại trước khi mở khu.`);
  }
  if (blockers.length > 0) return { scope, blockers, changes: [], rollback: [], invalid: [], checklist: checklistOf(zones) };

  const cfg = state.config;
  const changes: LaunchChange[] = [];
  const set = (key: string, to: unknown) => {
    const from = key in cfg ? cfg[key] : undefined;
    if (JSON.stringify(from) !== JSON.stringify(to)) changes.push({ key, from: from === undefined ? (key === ZONE_STOREFRONTS_KEY ? {} : false) : from, to });
  };
  set(ZONES_ENABLED_KEY, true);
  const existing = isObj(cfg[ZONE_STOREFRONTS_KEY]) ? (cfg[ZONE_STOREFRONTS_KEY] as Record<string, unknown>) : {};
  const next: Record<string, unknown> = { ...existing };
  for (const z of zones) next[z] = state.storefronts[z]!.id;
  set(ZONE_STOREFRONTS_KEY, next);
  if ((zones as readonly string[]).includes('food')) {
    set(CHODELI_STOREFRONT_ID_KEY, state.storefronts.food!.id);
    set(ZONE_FOOD_ENABLED_KEY, true);
    set(ZONE_CUTOFF_KEY, state.cutoff);
  }
  if ((zones as readonly string[]).includes('flower')) set(ZONE_FLOWER_ENABLED_KEY, true);
  for (const z of zones) {
    const s = state.storefronts[z]!;
    if (!s.isPublished) changes.push({ key: `storefront:${s.slug}.isPublished`, from: false, to: true });
  }
  // Giá trị "trước" của khoá chưa có dòng: false cho cờ (đúng mặc định), {} cho danh sách gian hàng, '' cho chữ.
  for (const c of changes) if (c.from === false && (c.key === ZONE_CUTOFF_KEY || c.key === CHODELI_STOREFRONT_ID_KEY) && !(c.key in cfg)) c.from = '';
  const invalid: string[] = [];
  for (const c of changes) {
    const rule = ZONE_JSON_RULES[c.key];
    const msg = rule ? rule(c.to) : null;
    if (msg) invalid.push(`${c.key}: ${msg}`);
  }
  const rollback = [...changes].reverse().map((c) => ({ key: c.key, from: c.to, to: c.from }));
  return { scope, blockers, changes, rollback, invalid, checklist: checklistOf(zones) };
}

function checklistOf(zones: readonly ('food' | 'flower')[]): string[] {
  const out = ['Trước khi bật: chủ xác nhận bằng văn bản, DB đích đúng (--confirm-db), tắt được ngay bằng kế hoạch khôi phục in kèm.'];
  if (zones.includes('food')) {
    out.push('Thực phẩm Chợ Deli: Chỉ giao TP.HCM, nay đặt mai giao (D+1), nêu rõ giờ chốt. Kiểm /thuc-pham: nhãn "Giao bởi Chợ Deli", giờ chốt, thẻ món có "Chỉ giao TP.HCM".');
  }
  if (zones.includes('flower')) {
    out.push(`Hoa La Vie Est Belle: Chỉ giao TP.HCM, hoả tốc từ ${FLOWER_LEAD_HOURS} giờ khi hôm nay còn khung, lời chúc và SĐT người nhận. Kiểm /hoa-tuoi và đặt thử một đơn hoa tới địa chỉ TP.HCM.`);
  }
  out.push('Món của gian hàng thử nghiệm tạo ra ở trạng thái TẮT (isActive false): kích hoạt món bằng `storefront-pilot-seed --apply --activate` TRƯỚC lệnh này (kế hoạch chặn khi chưa có món đang bán). `--activate` đòi `zones.enabled` true và `catalog.zone_storefronts` có mã gian hàng (cờ công khai của khu còn tắt), để món không lộ ra danh sách chung.');
  out.push('Sau khi bật: mở Trang chủ (lưới 8 icon và kệ Thực phẩm/Hoa hiện), thêm một món vào giỏ, kiểm giỏ tách nhóm theo nơi giao, chặn địa chỉ ngoài TP.HCM nếu đã có hàng rào địa lý.');
  out.push('Có sự cố: chạy kế hoạch khôi phục (đảo ngược từng khoá) ngay, rồi báo coordinator.');
  return out;
}
