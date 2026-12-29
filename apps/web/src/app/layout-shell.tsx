'use client';

import { useEffect, useLayoutEffect, useState, type ComponentType, type ReactNode } from 'react';
import { Providers } from './providers';
import SiteHeader from '@/components/site-header';
import HideOnPortals from '@/components/hide-on-portals';
import PortalHeader from '@/components/admin/portal-header';
import { ReferralCapture } from '@/components/storefront-tracker';
import { AppGates } from '@/components/app-gates';
import BottomNav from '@/components/bottom-nav';
import { SiteSnowGate } from '@/components/season/site-snow-gate';
import BackButton from '@/components/mini/back-button';
import { ErrorReporter } from '@/components/error-reporter';
import { EntrySourceCapture } from '@/components/entry-source-capture';
import { ScreenTracker } from '@/components/analytics/screen-tracker';
import { LoginIntentRunner } from '@/components/login-intent-runner';
import { NavProgress } from '@/components/nav-progress';
import { PdpNavSkeleton } from '@/components/skeletons/pdp-nav-skeleton';
import { RouteSlot } from '@/components/route-slot';
import { SkipLink } from '@/components/skip-link';
import { EarlyWebVitals } from '@/lib/vitals/web-vitals-reporter';
import { MD_DOWN, useMediaQuery } from '@/lib/use-media-query';
import { MINI_APP_BAR_ATTR } from '@/lib/mini-app-attr';
import { useOptionalRouter } from '@/lib/optional-nav';
import { installQuietPrefetch } from '@/lib/quiet-prefetch';
import { usePublicConfig } from '@/lib/use-public-config';

/**
 * Cổng tải lười của "tự mở Mini App trên web điện thoại": chỉ khung nhìn điện thoại mới tải phần còn lại (đọc cờ, luật, lớp phủ, dải mời),
 * nên `lib/mini-app-auto-open.ts` không vào JS tải đầu. Server và lượt hydrate đầu là false nên HTML dựng sẵn không đổi.
 * Tự `import()` trong hiệu ứng thay vì `next/dynamic`: ranh giới Suspense của `next/dynamic` đặt cạnh nội dung trang làm thẻ `<meta>` của trang
 * cũ còn lại trong `<head>` sau khi chuyển trang phía client (hai `meta[name="robots"]` ở `/don` trên điện thoại, web-guest-checkout e2e).
 */
function MiniAppAutoOpenGate() {
  const mobile = useMediaQuery(MD_DOWN);
  const [AutoOpen, setAutoOpen] = useState<ComponentType | null>(null);
  useEffect(() => {
    if (!mobile || AutoOpen) return;
    let alive = true;
    import('@/components/layout/mini-app-auto-open')
      .then((m) => {
        if (alive) setAutoOpen(() => m.MiniAppAutoOpen);
      })
      .catch(() => {
        // Mạng chập chờn: bỏ qua tự mở ở lượt này, trang vẫn dùng bình thường; gỡ chỗ giữ cho dải mời (script ở <head> đã đoán) để không hở khoảng trống.
        document.documentElement.removeAttribute(MINI_APP_BAR_ATTR);
      });
    return () => {
      alive = false;
    };
  }, [mobile, AutoOpen]);
  return mobile && AutoOpen ? <AutoOpen /> : null;
}

/**
 * Cổng tải lười của Meta Pixel: ID để trống ở cấu hình công khai (admin xoá trắng) thì không tải gì thêm. Có ID thì tải bộ nạp pixel (components/meta-pixel), gắn âm thầm
 * cho khách, trừ lượt không được đo (Do Not Track, trình duyệt tự động); `fbevents.js` chỉ nạp sau sự kiện `load`.
 */
function MetaPixelGate() {
  const { metaPixelId, isLoaded } = usePublicConfig();
  const [Pixel, setPixel] = useState<ComponentType<{ id: string }> | null>(null);
  useEffect(() => {
    // Cấu hình về mà không có ID: pixel tắt, các lời gọi `trackMeta` sau đó không tải thêm gì.
    if (isLoaded && !metaPixelId) window.__tubuMetaOn = false;
    if (!metaPixelId || Pixel) return;
    let alive = true;
    import('@/components/meta-pixel/meta-pixel')
      .then((m) => {
        if (alive) setPixel(() => m.MetaPixel);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [metaPixelId, isLoaded, Pixel]);
  return metaPixelId && Pixel ? <Pixel id={metaPixelId} /> : null;
}

function QuietPrefetch() {
  const router = useOptionalRouter();
  // Phải gắn trước khi trình duyệt báo các link đầu tiên đã vào khung nhìn.
  useLayoutEffect(() => (router ? installQuietPrefetch(router) : undefined), [router]);
  return null;
}

/**
 * Phần client của khung trang chung, gom trong MỘT thành phần client: mỗi thành phần client mà layout server dựng trực tiếp thêm một dòng
 * tham chiếu vào dữ liệu RSC của MỌI trang, và dòng đó chép lại cả danh sách chunk của layout (~0,8 KB). Mười ba thành phần riêng là ~10 KB
 * HTML trên mỗi trang. Phần server (đo tốc độ, chân trang, nội dung trang) đi vào qua prop, đúng chỗ cũ.
 */
export function LayoutShell({ vitals, footer, children }: { vitals: ReactNode; footer: ReactNode; children: ReactNode }) {
  return (
    <Providers>
      {/* Link CTV chia sẻ thường trỏ thẳng tới trang sản phẩm kèm ?ref= — bắt ở mọi trang. */}
      <ReferralCapture />
      <EntrySourceCapture />
      <ScreenTracker />
      <EarlyWebVitals />
      {vitals}
      <ErrorReporter />
      <AppGates />
      <PdpNavSkeleton />
      <NavProgress />
      <QuietPrefetch />
      <LoginIntentRunner />
      <SkipLink />
      {/* Nút lùi nổi (position: fixed) đặt trước nội dung để thứ tự Tab/đọc màn hình khớp vị trí: ở điện thoại nó là điểm dừng đầu của trang con, không phải cuối cùng sau chân trang. */}
      <HideOnPortals>
        <BackButton className="md:!hidden" />
      </HideOnPortals>
      <HideOnPortals>
        <SiteHeader />
      </HideOnPortals>
      <PortalHeader />
      {/* Dải mời mở Zalo nằm trong luồng, ngay trên nội dung trang (không nổi đè danh sách). Ô bọc giữ sẵn đúng chiều cao dải khi script ở <head>
          đoán được dải sẽ hiện (`html[data-miniapp-bar]`, components/mini/mini.css), nên dải hiện sau không đẩy trang. */}
      <HideOnPortals>
        <div className="tubu-miniapp-slot">
          <MiniAppAutoOpenGate />
        </div>
      </HideOnPortals>
      {/* Khối bọc cao ít nhất phần khung nhìn còn lại dưới thanh đầu: chân trang luôn bắt đầu ở mép dưới màn đầu, nên khi nội dung thay khung chờ
          (dài ra hay ngắn lại) chân trang chỉ dịch ngoài tầm nhìn, không gây CLS. <main> bên trong giữ nguyên bố cục. Đích của liên kết bỏ qua tự nhận tabindex khi được kích hoạt (SkipLink). */}
      <div id="main-content" className="flex-1 min-h-[calc(100svh_-_var(--header-h))] outline-none">
        <RouteSlot>{children}</RouteSlot>
      </div>
      <HideOnPortals>
        <MetaPixelGate />
      </HideOnPortals>
      <HideOnPortals>{footer}</HideOnPortals>
      <HideOnPortals>
        <BottomNav />
      </HideOnPortals>
      <SiteSnowGate />
    </Providers>
  );
}
