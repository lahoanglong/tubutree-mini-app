'use client';

// Nguồn: apps/miniapp/src/components/ui/free-shipping-progress-bar.tsx (cùng props, cùng test-id).
import { cartGoalPick, computeCartThresholdProgress } from '@tubutree/app-core/commerce/cart-progress';
import type { CartVoucherUnlock } from '@tubutree/app-core/commerce/cart-voucher-hint';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { formatVnd } from '@/lib/format-vnd';
import { ChevronRight } from 'lucide-react';

export interface FreeShippingProgressBarProps {
  /** Tiền hàng đang chọn; giỏ có hàng gian hàng tự giao thì chỉ phần Tubu giao (xem `tubuOnly`). */
  base: number;
  threshold: number;
  /** Cờ `freeship` của máy chủ, chỉ truyền khi tin được (cả giỏ đang chọn, không dòng hết hàng). */
  serverReached?: boolean;
  /** Giỏ có hàng gian hàng tự giao: câu nói rõ miễn phí giao chỉ tính cho phần hàng Tubu Tree giao. */
  tubuOnly?: boolean;
  /** Một chạm quay lại chọn thêm món: cả dải là vùng chạm khi chưa đạt ngưỡng; đạt rồi thì không bấm được. Không truyền thì dải chỉ để đọc. */
  onShopMore?: () => void;
  /**
   * Mốc quà dùng thử (`cartGiftThreshold`, tubu-w13-01): có thì thanh đo tới mốc quà, vạch giữa thanh là mốc Miễn phí giao hàng, và thanh còn hiện
   * sau khi đã Miễn phí giao hàng, tới khi đủ mốc quà. Thiếu thì một mốc như cũ.
   */
  giftThreshold?: number | null;
  /**
   * Mã sắp mở khoá (`cartVoucherHint().unlock`, w47-01): giỏ chỉ có MỘT thanh mốc. Mốc nào gần hơn (`cartGoalPick`) thì thanh nói mốc đó, cùng một vùng
   * chạm "Mua thêm"; thanh Miễn phí giao hàng/Quà đã đạt hết mà còn mã sắp mở khoá thì thanh nói mã.
   */
  voucher?: CartVoucherUnlock | null;
}

/**
 * Thanh tiến độ ở đầu Giỏ, gọn kiểu sàn: một dòng chữ (`computeCartThresholdProgress`, app-core, dùng chung với web) và một thanh mảnh 4px. Chưa đạt
 * mà có `onShopMore`: cả dải là MỘT vùng chạm "Mua thêm ›" (nút phủ trong suốt, không còn nút riêng chiếm nửa dòng). Có mốc quà: vạch giữa thanh là mốc Miễn phí giao hàng,
 * thanh đo tới mốc quà; số còn thiếu tới quà đã nằm ngay dưới thẻ quà nên không còn hàng nhãn mốc dưới thanh. Đạt hết: một dòng chúc mừng, không thanh.
 */
export function FreeShippingProgressBar({ base, threshold, serverReached, tubuOnly = false, onShopMore, giftThreshold, voucher }: FreeShippingProgressBarProps) {
  const p = computeCartThresholdProgress(base, { freeshipThreshold: threshold, giftThreshold, serverFreeship: serverReached, tubuOnly });
  const voucherGoal = !!voucher && cartGoalPick(p, voucher) === 'voucher';
  const text = voucherGoal ? voucher!.text : p.headline;
  const pct = voucherGoal ? voucher!.pct : p.pct;
  const done = !voucherGoal && p.done;
  const tappable = !!onShopMore && (voucherGoal || !p.freeship.reached);
  const aria = voucherGoal
    ? `${fillCopy('freeship.shopMoreCta')}: ${voucher!.text}`
    : fillCopy(tubuOnly ? 'freeship.shopMoreAriaTubu' : 'freeship.shopMoreAria', { price: formatVnd(p.freeship.remaining) });
  const inner = (
    <>
      <span className="tubu-freeship-head">
        <span role="status" aria-live="polite" aria-atomic="true" data-testid={voucherGoal ? 'cart-voucher-unlock' : undefined} className="tubu-freeship-text">
          {text}
        </span>
        {tappable && <ChevronRight size={16} aria-hidden="true" className="tubu-freeship-chevron" />}
      </span>
      {!done && (
        <span className="tubu-freeship-rail">
          <span
            role="progressbar"
            data-testid={voucherGoal ? 'cart-voucher-unlock-bar' : 'freeship-bar'}
            aria-label={voucherGoal ? voucher!.barAria : p.barAria}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="tubu-freeship-track"
          >
            <span data-testid={voucherGoal ? undefined : 'freeship-fill'} className="tubu-freeship-fill" style={{ width: `${pct}%` }} />
          </span>
          {!voucherGoal && p.gift && (
            <span aria-hidden="true" data-testid="freeship-mark" className="tubu-freeship-mark" style={{ left: `${p.freeship.at}%` }} />
          )}
        </span>
      )}
    </>
  );
  return (
    <div
      data-testid="freeship-progress"
      data-goal={voucherGoal ? 'voucher' : 'progress'}
      data-reached={voucherGoal ? 'false' : p.freeship.reached ? 'true' : 'false'}
      data-gift={!voucherGoal && p.gift ? (p.gift.reached ? 'reached' : 'locked') : undefined}
      data-cta={tappable ? 'true' : undefined}
      className="tubu-freeship"
    >
      {inner}
      {/* Vùng chạm phủ cả dải, đứng cạnh (không bọc) dòng chữ và thanh: vùng status giữ nguyên một phần tử khi nút xuất hiện/biến mất nên câu
          chúc mừng lúc vừa đạt ngưỡng vẫn được đọc, và thanh tiến độ không bị nuốt vai trò như khi nằm trong nút. */}
      {tappable && <button type="button" className="tubu-freeship-hit" data-testid="freeship-shop-more-cta" aria-label={aria} onClick={onShopMore} />}
    </div>
  );
}
