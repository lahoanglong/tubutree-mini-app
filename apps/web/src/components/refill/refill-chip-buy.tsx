'use client';

import { useRouter } from 'next/navigation';
import type { RefillVariantChip } from '@tubutree/app-core/refill/refill-variant-chip';
import { useRefillOfferAdd } from '@/components/refill/use-refill-offer-add';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';

/**
 * Nút "Thêm vào giỏ" của khối mua khi chip "Túi/Can Refill" đang chọn (W301/R2, cờ `catalog.refill_variant_ui_enabled`). Thêm GÓI qua đường giỏ nhanh dùng chung
 * `useRefillOfferAdd` (nguồn ghi nhận `pdp`: khoá chạm đúp, giỏ khách, nhớ món rồi sang đăng nhập), không đi qua luồng thêm giỏ của chai trong `AddToCart`, nên giỏ khách,
 * mã mua chung, Giờ vàng và "Báo khi có hàng" của chai không lẫn phân loại hay productId của gói. Giá do giỏ tính lại; chữ trên nút chỉ là giá hiển thị.
 * Tách riêng để hook chỉ chạy khi chip được chọn (cờ tắt hay chưa chọn chip thì khối mua y như cũ).
 * Thất bại (gói vừa hết hàng, đổi giá): làm mới trang, thẻ dựng ở máy chủ nên không có truy vấn để tải lại.
 */
export function RefillChipBuy({
  chip,
  productId,
  testId,
  className,
  label,
  busyLabel,
}: {
  chip: RefillVariantChip;
  /** Sản phẩm chai (khoá làm mới cặp công khai khi máy chủ từ chối). */
  productId: string;
  testId: string;
  className: string;
  label: string;
  busyLabel: string;
}) {
  const router = useRouter();
  const paused = useOrderingPaused();
  const refill = useRefillOfferAdd('pdp', ['refill-pairs', 'public', productId], { onRejected: () => router.refresh() });
  const busy = refill.busyVariationId === chip.variationId;
  // Món khách định mua là gói (`chip.view`), không phải chai (`productId`).
  if (paused) return <ConsultButton productId={chip.view.productId} />;
  return (
    <>
      <button
        type="button"
        data-testid={testId}
        data-refill-variation={chip.variationId}
        disabled={busy}
        aria-busy={busy || undefined}
        className={className}
        onClick={(e) => refill.add(chip.view, e.currentTarget)}
      >
        {busy ? busyLabel : label}
      </button>
      {refill.feedback}
    </>
  );
}
