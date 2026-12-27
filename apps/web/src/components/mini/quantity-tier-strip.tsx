'use client';

// Nguồn: apps/miniapp/src/components/ui/quantity-tier-strip.tsx (cùng tên, cùng props, cùng lớp CSS tubu-qty-tier-* ở mini.css).
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { quantityTierCartNudge, quantityTierPdpView, type QuantityTier } from '@tubutree/app-core/commerce/quantity-tier';

export interface QuantityTierStripProps {
  /** Danh sách bậc "Mua nhiều giảm sâu"; rỗng thì không vẽ gì. */
  tiers: readonly QuantityTier[];
  /** Số lượng đang chọn của sản phẩm / dòng giỏ. */
  currentQty: number;
  /** Đơn giá hiện tại của phân loại đang chọn (đồng). */
  unitPrice: number;
  /** Tồn kho tối đa (chặn chọn bậc vượt tồn kho); bỏ trống = không giới hạn. */
  maxQty?: number;
  /** Bấm một bậc → đặt số lượng bằng `minQty` của bậc đó. */
  onSelectQty?: (qty: number) => void;
  /** Gọn cho dòng giỏ hàng: vẽ một dòng nhắc lên bậc hoặc xác nhận đang giảm. */
  compact?: boolean;
  /** Đang áp giá Giờ vàng: ẩn dải (giá Giờ vàng không cộng dồn giảm mua nhiều). */
  isFlash?: boolean;
}

/**
 * Dải bậc "Mua nhiều giảm sâu" (W85):
 * - Ở trang chi tiết sản phẩm (mặc định): các nút bậc bấm chọn số lượng ("Mua từ 2 giảm 5%") + dòng tiết kiệm khi đạt bậc.
 * - Ở dòng giỏ hàng (`compact`): một dòng nhắc gọn ("Thêm 1 giảm 5%" / "Đã giảm 10% mua nhiều").
 */
export function QuantityTierStrip({
  tiers,
  currentQty,
  unitPrice,
  maxQty,
  onSelectQty,
  compact = false,
  isFlash = false,
}: QuantityTierStripProps) {
  if (isFlash) return null;
  if (compact) {
    const nudge = quantityTierCartNudge(tiers, currentQty, unitPrice, { isFlash, maxStock: maxQty });
    if (!nudge) return null;
    if (nudge.targetQty != null && onSelectQty) {
      return (
        <button
          type="button"
          data-testid="quantity-tier-nudge"
          data-kind={nudge.kind}
          aria-label={nudge.ariaLabel ?? undefined}
          className="tubu-press tubu-hit-44 tubu-qty-tier-nudge"
          onClick={() => onSelectQty(nudge.targetQty!)}
        >
          {nudge.text}
        </button>
      );
    }
    return (
      <span data-testid="quantity-tier-nudge" data-kind={nudge.kind} className="tubu-qty-tier-nudge">
        {nudge.text}
      </span>
    );
  }
  const view = quantityTierPdpView(tiers, currentQty, unitPrice);
  if (!view) return null;
  return (
    <div data-testid="quantity-tier-strip" data-saving={view.activeSaveText ? 'true' : undefined} data-many={view.pills.length > 3 ? 'true' : undefined} className="tubu-qty-tier">
      <div className="tubu-qty-tier-head">
        <span className="tubu-qty-tier-title">{view.title}</span>
        {view.activeSaveText && (
          <span data-testid="quantity-tier-save" className="tubu-qty-tier-save">
            {view.activeSaveText}
          </span>
        )}
      </div>
      <div role="group" aria-label={view.title} className="tubu-qty-tier-pills">
        {view.pills.map((pill) => {
          const overStock = maxQty != null && pill.minQty > maxQty;
          const clickable = Boolean(onSelectQty) && !overStock;
          return (
            <button
              key={pill.minQty}
              type="button"
              data-testid={`qty-tier-pill-${pill.minQty}`}
              data-active={pill.active ? 'true' : undefined}
              aria-pressed={pill.active}
              aria-label={pill.ariaLabel}
              disabled={!clickable}
              className="tubu-press tubu-hit-44 tubu-qty-tier-pill"
              onClick={() => clickable && onSelectQty?.(pill.minQty)}
            >
              <span className="md:hidden">{pill.label}</span>
              <span className="hidden md:inline">{fillWebCopy('pdp.tierShort', { n: pill.minQty, pct: pill.discountPct })}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
