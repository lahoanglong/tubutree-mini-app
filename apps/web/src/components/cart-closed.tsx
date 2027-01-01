'use client';

import Link from 'next/link';
import { CART_CLOSED_NOTICE } from '@tubutree/app-core/commerce/ordering-pause';
import { useOrderingPaused } from '@/components/ordering-pause';

export function CartClosedView() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-12 text-center">
      <p className="text-base text-stone-800">{CART_CLOSED_NOTICE}</p>
      <Link href="/san-pham" className="inline-flex min-h-11 items-center rounded-control bg-forest-600 px-5 text-sm font-semibold text-stone-0">
        Xem sản phẩm
      </Link>
    </div>
  );
}

/** Chặn trang giỏ với khách khi khoá tạm ngưng bật. Giỏ đã lưu không bị đụng tới. */
export function CartClosedGate({ children }: { children: React.ReactNode }) {
  return useOrderingPaused() ? <CartClosedView /> : children;
}
