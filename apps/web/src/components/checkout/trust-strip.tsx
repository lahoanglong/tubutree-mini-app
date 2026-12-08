import type { CheckoutTrustView } from '@tubutree/app-core/commerce/checkout-trust';

/** Dòng VAT và dải cam kết cạnh tổng tiền. Cả hai trống thì không thêm nút DOM nào. Trang đặt hai chỗ (dưới lg và cột "Đơn hàng" từ lg), mỗi chỗ ẩn bằng `className`. */
export function CheckoutTrust({ vatNote, strip, className }: { vatNote: string | null; strip: CheckoutTrustView | null; className: string }) {
  if (!vatNote && !strip) return null;
  return (
    <div className={`text-caption text-[color:var(--color-text-secondary)] ${className}`}>
      {vatNote && (
        <p data-ds="checkout-vat-note" className="mt-1">
          {vatNote}
        </p>
      )}
      {strip && (
        <ul role="list" data-ds="checkout-trust-strip" aria-label={strip.groupAria} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5">
          {strip.items.map((it) => (
            <li key={it.key}>
              {it.tel ? (
                <a href={`tel:${it.tel}`} className="inline-flex min-h-11 items-center underline">
                  {it.text}
                </a>
              ) : (
                it.text
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
