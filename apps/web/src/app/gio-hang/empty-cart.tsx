'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CART_EMPTY } from '@tubutree/app-core/cart-copy';
import { ui } from '@/lib/guest-ui';
import { RecentlyViewedRail } from '@/components/catalog/recently-viewed-rail';
import { SuggestedRail } from '@/components/catalog/suggested-rail';
import { EmptyState } from '@/components/mini/empty-state';
import { MatcherEntryLink } from '@/components/game/matcher/matcher-entry-link';
import { RepurchaseDueCard } from '@/components/refill/repurchase-due-card-lazy';

/**
 * Giỏ trống như Mini App: minh hoạ + lời mời + nút, rồi kệ gợi ý (hàng ảnh đầu là phần tử LCP của trang ở 390px nên tải ưu tiên).
 * Tải lười vì chỉ khách giỏ trống mới cần. Ở điện thoại khung
 * của trang chừa lề 12px hai bên và 8px phía trên cho danh sách dòng giỏ; màn trống bỏ phần đó để kệ sát lề 16px như Mini App.
 */
export default function EmptyCart() {
  const router = useRouter();
  return (
    <div className="max-md:-mx-3 max-md:-mt-2">
      <EmptyState
        art="basket"
        heading={CART_EMPTY.heading}
        body={CART_EMPTY.body}
        ctaLabel={CART_EMPTY.cta}
        onCta={() => router.push('/san-pham')}
      />
      <div className="flex justify-center">
        <Link href="/cam-nang" data-testid="empty-cart-guide" className={`${ui.btnText} text-[color:var(--color-text-brand)]`}>
          Đọc Cẩm nang chăm sóc nhà cửa
        </Link>
      </div>
      <RepurchaseDueCard surface="cart_empty" />
      <div className="flex justify-center px-4">
        <MatcherEntryLink from="empty_cart" />
      </div>
      {/* Kiểu sàn: giỏ trống thì nhắc lại món khách vừa xem (chỉ có khi máy có lịch sử xem), trước kệ gợi ý chung. */}
      {/* Khung px-4: kệ lùi lề âm 1rem (tubu-bleed-rail) nên cần lề của trang; thiếu thì tiêu đề dính mép trái và trang rộng hơn màn hình 16px. */}
      <div className="px-4">
        <RecentlyViewedRail />
      </div>
      <SuggestedRail priorityCount={2} />
    </div>
  );
}
