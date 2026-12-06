import type { BundleDTO } from '../api/bundle';
import { comboTotals } from './combo-totals';
import { productCardView, type ProductCardView } from './product-card-view';

// Phần combo mà Trang chủ cần (thẻ combo, kệ quà): tách khỏi bundle-view.ts để món mua kèm và luật giữ khối của trang sản phẩm không vào gói đầu của Mini.

/** Bộ còn hiệu lực theo giờ máy chủ (`now` là mili giây): đúng lúc `endAt` là đã hết, như `bundleLiveWhere` ở API. */
export function bundleLive(b: Pick<BundleDTO, 'endAt'>, now: number): boolean {
  const end = Date.parse(b.endAt);
  return Number.isFinite(end) && end > now;
}

/** Giá bán một món trong bộ: giá sale nếu có. */
export const priceOf = (p: { salePrice: number | null; basePrice: number }) => p.salePrice ?? p.basePrice;

export interface ComboView {
  id: string;
  title: string;
  pct: number;
  items: ProductCardView[];
  /** Mỗi món một đơn vị: đúng thứ "Thêm cả combo" gửi lên giỏ. */
  lines: { variationId: string; quantity: number }[];
  /** Tổng giá lẻ các món. */
  total: number;
  /** Tổng sau giảm theo cùng phép floor từng món của `allocateBundleDiscounts` (giỏ vẫn là nguồn chính thức). */
  comboTotal: number;
  /**
   * Số tiết kiệm máy chủ (`GiftComboDTO.saving`) khác phép chia % từng món (trần tiền bộ nhân viên): giỏ cắt phần giảm theo dòng khác phép %, nên thẻ
   * không được ghi giá trong bộ của từng món (`ComboCard itemPrices`).
   */
  clamped?: true;
}

/**
 * Dạng hiển thị của một combo (BUNDLE_PCT). null khi hết hạn, dưới hai sản phẩm khác nhau, `pct` không dương, hay có món chưa chọn được
 * phân loại: không quảng cáo "mua cả bộ" cho thứ giỏ không giảm hoặc không thêm được.
 * `liveAt` là mốc so với `endAt` (mặc định `now`); `now` vẫn là giờ thật cho thẻ món. Lượt hydrate đầu của web truyền `-Infinity` để vẫn vẽ đúng các
 * combo mà HTML dựng sẵn đã vẽ, rồi kiểm hạn thật sau hydrate.
 */
export function comboView(b: BundleDTO, now: number, liveAt: number = now): ComboView | null {
  if (b.kind !== 'BUNDLE_PCT' || !bundleLive(b, liveAt)) return null;
  if (typeof b.pct !== 'number' || !(b.pct > 0)) return null;
  if (new Set(b.items.map((i) => i.productId)).size < 2) return null;
  const lines: { variationId: string; quantity: number }[] = [];
  for (const it of b.items) {
    if (!it.variationId) return null;
    lines.push({ variationId: it.variationId, quantity: 1 });
  }
  const { total, comboTotal } = comboTotals(b.items.map((i) => priceOf(i.product)), b.pct);
  const items = b.items.map((i) =>
    productCardView({ product: { ...i.product, inStock: i.inStock && i.product.inStock !== false }, flash: null, variant: 'line', now, showBrand: false }),
  );
  return withServerSaving({ id: b.id, title: b.title, pct: b.pct, items, lines, total, comboTotal }, b.saving);
}

/**
 * Giá cả bộ theo số máy chủ (`BundleDTO.saving`, cùng hàm giỏ trừ) thay cho phép tính ở máy khách, nên "Tiết kiệm Xđ" của thẻ bằng đúng số giỏ
 * trừ ở MỌI nơi vẽ thẻ (Trang chủ Mini dùng thẳng comboView). Máy chủ báo 0 thì bỏ bộ (không quảng cáo "mua cả bộ" mà giỏ không giảm). Số bị kẹp
 * thấp hơn mức % (trần tiền của bộ nhân viên tạo) thì nhãn "Combo -n%" đổi theo mức thật, làm tròn xuống, và bộ mang `clamped` (không chia được giá
 * từng món). API cũ (thiếu số hay số hỏng) thì giữ phép tính ở máy khách.
 */
function withServerSaving(v: ComboView, saving: BundleDTO['saving']): ComboView | null {
  if (typeof saving !== 'number' || !Number.isInteger(saving)) return v;
  if (saving <= 0) return null;
  const save = Math.min(saving, v.total);
  const clientSave = v.total - v.comboTotal;
  const pct = save < clientSave && v.total > 0 ? Math.floor((save * 100) / v.total) : v.pct;
  return { ...v, pct, comboTotal: v.total - save, ...(save !== clientSave ? { clamped: true as const } : {}) };
}
