import type { BundleDTO } from '../api/bundle';
import type { ComboView } from './bundle-combo';

// Tách khỏi bundle-combo.ts: Trang chủ của Mini (gói đầu) vẽ thẻ combo từ đó; module này chỉ nạp ở trang sản phẩm, Bộ quà tặng và các nơi tải lười/web.

/**
 * Giá cả bộ theo số máy chủ (`BundleDTO.saving`, cùng hàm giỏ trừ) thay cho phép tính ở máy khách, nên "Tiết kiệm Xđ" của thẻ bằng đúng số giỏ
 * trừ. Máy chủ báo 0 thì bỏ bộ (không quảng cáo "mua cả bộ" mà giỏ không giảm). Số bị kẹp thấp hơn mức % (trần tiền của bộ nhân viên tạo) thì nhãn
 * "Combo -n%" đổi theo mức thật, làm tròn xuống, và bộ mang `clamped` (không chia được giá từng món). API cũ (thiếu số hay số hỏng) thì giữ phép
 * tính ở máy khách.
 */
export function withServerSaving(v: ComboView | null, saving: BundleDTO['saving']): ComboView[] {
  if (!v) return [];
  if (typeof saving !== 'number' || !Number.isInteger(saving)) return [v];
  if (saving <= 0) return [];
  const save = Math.min(saving, v.total);
  const clientSave = v.total - v.comboTotal;
  const pct = save < clientSave && v.total > 0 ? Math.floor((save * 100) / v.total) : v.pct;
  return [{ ...v, pct, comboTotal: v.total - save, ...(save !== clientSave ? { clamped: true as const } : {}) }];
}
