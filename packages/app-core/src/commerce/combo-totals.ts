// Tách khỏi shop-page.ts: thẻ combo ở Trang chủ (bundle-combo.ts, gói đầu của Mini) chỉ cần phép tính này; import shop-page.ts kéo cả trang gian hàng
// và bộ hàm thẻ voucher vào entry.

/**
 * Tổng combo để hiện "Mua cả bộ": giảm sàn từng dòng, đúng phép tính `allocateComboDiscounts` của API, nên số ở trang shop
 * khớp số giỏ trừ (giỏ vẫn là nguồn chính thức). `pct` hỏng hoặc ≤0 thì không giảm, quá 100 kẹp 100.
 */
export function comboTotals(prices: readonly number[], pct: number | null): { total: number; comboTotal: number; saving: number } {
  const total = prices.reduce((s, p) => s + p, 0);
  const rate = typeof pct === 'number' && Number.isFinite(pct) && pct > 0 ? Math.min(pct, 100) : 0;
  const saving = prices.reduce((s, p) => s + Math.floor((p * rate) / 100), 0);
  return { total, comboTotal: total - saving, saving };
}
