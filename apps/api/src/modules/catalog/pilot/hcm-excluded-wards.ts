import { isHcmWardCode } from '@tubutree/shared-types';
import { ZONE_HCM_EXCLUDED_WARDS_KEY, hasValidExcludedWards, normalizeWardCode } from '../zone-storefronts';
import type { LaunchPlan } from './verticals-launch-plan';

export { normalizeWardCode };

/**
 * Nạp danh sách MÃ phường nằm trong mã tỉnh TP.HCM (84_VN79) nhưng KHÔNG thuộc TP.HCM cũ (Bình Dương cũ, Bà Rịa-Vũng Tàu cũ; Côn Đảo luôn bị loại trong code). Danh sách do chủ/vận hành cung cấp
 * (danh mục phường không cho biết tỉnh cũ). Thuần: chuẩn hoá và kiểm từng mã, tính phần thêm/bớt so với danh sách đang lưu. Không đọc đồng hồ, mạng, DB.
 */

export interface WardListPlan {
  codes: string[];
  added: string[];
  removed: string[];
  errors: string[];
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
      errors.push(`"${item}" không phải mã phường (cần dạng 84_VN7926740 hoặc 84_VN129100: 84_VN + mã tỉnh TP.HCM 79/129 + mã phường).`);
      continue;
    }
    if (!isHcmWardCode(code)) errors.push(`${code}: không thuộc mã tỉnh TP.HCM (84_VN79 hoặc 84_VN129), không cần loại.`);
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

export interface WardCatalogEntry {
  code: string;
  name: string;
}

/**
 * Đối chiếu từng mã với danh mục phường (xuất từ Pancake, mảng { code, name }): mã không có trong danh mục là lỗi (gõ nhầm), mã có thì in kèm tên để người duyệt đọc được
 * ("84_VN7926740 = Phường Thủ Dầu Một"), không chỉ nhìn dãy số. Không đưa danh mục thì không đối chiếu và nói rõ là CHƯA đối chiếu.
 */
export function checkWardsAgainstCatalog(codes: readonly string[], catalog: readonly WardCatalogEntry[] | null): { named: string[]; errors: string[]; checked: boolean } {
  if (!catalog) return { named: [], errors: [], checked: false };
  const byCode = new Map<string, string>();
  for (const e of catalog) {
    const c = normalizeWardCode(e?.code);
    if (c && typeof e.name === 'string') byCode.set(c, e.name);
  }
  const named: string[] = [];
  const errors: string[] = [];
  for (const c of codes) {
    const name = byCode.get(c);
    if (name === undefined) errors.push(`${c}: không có trong danh mục phường (gõ nhầm mã?).`);
    else named.push(`${c} = ${name}`);
  }
  return { named, errors, checked: true };
}

/**
 * Kiểm một kế tiếp KHÔI PHỤC đọc từ tệp --out trước khi áp: chỉ nhận ĐÚNG một thay đổi của khoá danh sách phường loại (tệp bị sửa tay thêm khoá khác bị từ chối: tệp này không được dùng
 * làm đường vòng cổng bật khu); giá trị đang lưu phải khớp phần "from" của tệp (DB đã đổi sau lần nạp thì dừng, không đè); và khi một khu đang bật, danh sách khôi phục vẫn phải đủ.
 */
export function checkWardRollback(change: LaunchPlan['changes'], current: unknown, zoneOn: boolean): string[] {
  const errs: string[] = [];
  if (change.length !== 1 || change[0]!.key !== ZONE_HCM_EXCLUDED_WARDS_KEY) {
    errs.push(`Tệp khôi phục chỉ được chứa đúng một thay đổi của "${ZONE_HCM_EXCLUDED_WARDS_KEY}" (có ${change.length}: ${change.map((c) => c.key).join(', ') || 'không có'}).`);
    return errs;
  }
  const c = change[0]!;
  const norm = (v: unknown) => JSON.stringify((Array.isArray(v) ? v : []).map((x) => normalizeWardCode(x) ?? String(x)).sort());
  if (norm(c.from) !== norm(current)) errs.push('Danh sách đang lưu khác với danh sách tệp khôi phục dựa vào (DB đã đổi sau lần nạp): không đè, chạy lại dry-run để lập kế hoạch mới.');
  if (zoneOn && !hasValidExcludedWards(c.to)) errs.push('Khu Thực phẩm/Hoa đang bật: không khôi phục về danh sách không còn mã phường hợp lệ. Tắt khu trước.');
  return errs;
}

