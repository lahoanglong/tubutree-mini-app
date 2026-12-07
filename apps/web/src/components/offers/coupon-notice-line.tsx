'use client';

import { useEffect, useRef } from 'react';
import type { CouponNotice } from '@/lib/use-coupon-use';

// Chừa chỗ cho hàng tab dính (dưới vùng an toàn ở điện thoại, dưới thanh đầu từ md): cuộn tới câu báo không để nó nằm dưới thanh dính.
const SCROLL_MARGIN = 'scroll-mt-[calc(var(--safe-top)+var(--section-header-h)+var(--space-gutter))] md:scroll-mt-[calc(var(--header-h)+var(--section-header-h)+var(--space-gutter))]';

/**
 * Câu báo của "Sao chép"/"Dùng ngay"/nhận mã: một dòng `role="status"` hoặc `role="alert"`. Lần "Dùng ngay" thất bại mà trang ở lại (`cartLink`) thì
 * thêm nút "Tới giỏ hàng" và tự cuộn câu báo vào tầm nhìn (danh sách vé dài, câu báo ở đầu danh sách dễ nằm ngoài màn điện thoại), một lần cho mỗi câu mới.
 */
export function CouponNoticeLine({ notice, onCart, className = '' }: { notice: CouponNotice | null | undefined; onCart: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const text = notice?.text;
  const cartLink = notice?.cartLink === true;
  useEffect(() => {
    if (text && cartLink) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [text, cartLink]);
  if (!notice) return null;
  return (
    <div ref={ref} className={`${SCROLL_MARGIN} ${className}`}>
      <p role={notice.error ? 'alert' : 'status'} className={`text-caption ${notice.error ? 'text-danger-fg' : 'text-[color:var(--color-text-secondary)]'}`}>
        {notice.text}
      </p>
      {cartLink && (
        <button type="button" onClick={onCart} className="tubu-press mt-1 inline-flex min-h-11 items-center text-caption font-semibold text-[color:var(--color-text-link)] underline underline-offset-2">
          Tới giỏ hàng
        </button>
      )}
    </div>
  );
}
