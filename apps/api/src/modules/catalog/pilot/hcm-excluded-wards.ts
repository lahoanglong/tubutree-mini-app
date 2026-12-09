import { ZONE_HCM_EXCLUDED_WARDS_KEY } from '../zone-storefronts';
import type { LaunchPlan } from './verticals-launch-plan';

/**
 * Nạp danh sách MÃ phường nằm trong mã tỉnh TP.HCM (84_VN79) nhưng KHÔNG thuộc TP.HCM cũ (Bình Dương cũ, Bà Rịa-Vũng Tàu cũ; Côn Đảo luôn bị loại trong code). Danh sách do chủ/vận hành cung cấp
 * (danh mục phường không cho biết tỉnh cũ). Thuần: chuẩn hoá và kiểm từng mã, tính phần thêm/bớt so với danh sách đang lưu. Không đọc đồng hồ, mạng, DB.
 */

const CODE = /^84VN\d{7,9}$/;

export interface WardListPlan {
  codes: string[];
  added: string[];
  removed: string[];
  errors: string[];
}

/** "84_VN7926740", "84_vn79_26740", " 84VN7926740 " → "84_VN7926740". Mã không đúng dạng (thiếu số, mã tỉnh trơn "84_VN79") → null. */
export function normalizeWardCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const squeezed = raw.trim().toUpperCase().replace(/_/g, '');
  return CODE.test(squeezed) ? `84_VN${squeezed.slice(4)}` : null;
}

/** Nhận mảng mã hoặc chữ nhiều dòng/ngăn bằng dấu phẩy/chấm phẩy (tệp .txt/.csv); dòng trống và dòng bắt đầu `#` bỏ qua. */
export function parseWardInput(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((v) => (typeof v === 'string' ? v : String(v)));
  if (typeof raw !== 'string') return [];
  return raw
    .split(/[\n,;]/)
    .map((s) => s.trim())
    .filter((s) => s !== '' && !s.startsWith('#'));
}

export function planWardList(input: unknown, current: unknown): WardListPlan {
  const errors: string[] = [];
  const seen = new Set<string>();
  const codes: string[] = [];
  const items = parseWardInput(input);
  if (items.length === 0) errors.push('Danh sách rỗng: không có mã phường nào để nạp.');
  for (const item of items) {
    const code = normalizeWardCode(item);
    if (!code) {
      errors.push(`"${item}" không phải mã phường (cần dạng 84_VN7926740: 84_VN + mã tỉnh 79 + mã phường).`);
      continue;
    }
    if (!code.startsWith('84_VN79')) errors.push(`${code}: không thuộc mã tỉnh TP.HCM (84_VN79), không cần loại.`);
    if (seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
  }
  const before = new Set(
    (Array.isArray(current) ? current : []).map((c) => normalizeWardCode(c) ?? String(c)),
  );
  return {
    codes,
    added: codes.filter((c) => !before.has(c)),
    removed: [...before].filter((c) => !seen.has(c)),
    errors,
  };
}

/** Kế hoạch ghi một khoá (dùng lại `applyLaunchPlan`: một giao dịch, có dòng lịch sử). Còn lỗi thì chặn bằng blockers. */
export function wardListLaunchPlan(plan: WardListPlan, current: unknown): LaunchPlan {
  const blockers = [...plan.errors];
  const unchanged = plan.added.length === 0 && plan.removed.length === 0;
  return {
    scope: 'both',
    blockers,
    changes: blockers.length === 0 && !unchanged ? [{ key: ZONE_HCM_EXCLUDED_WARDS_KEY, from: Array.isArray(current) ? current : [], to: plan.codes }] : [],
    rollback: blockers.length === 0 && !unchanged ? [{ key: ZONE_HCM_EXCLUDED_WARDS_KEY, from: plan.codes, to: Array.isArray(current) ? current : [] }] : [],
    invalid: [],
    checklist: ['Danh sách này chặn các phường Bình Dương cũ và Bà Rịa-Vũng Tàu cũ (mã tỉnh 79) khỏi giao Thực phẩm/Hoa. Sau khi nạp, chạy lại verticals-launch-flags để mở khu.'],
  };
}
