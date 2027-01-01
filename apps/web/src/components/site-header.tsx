'use client';

import Image from 'next/image';
import Link from 'next/link';
import { ShoppingBag, User } from 'lucide-react';
import { givenName } from '@tubutree/app-core/person-name';
import { accountDisplayName } from '@tubutree/app-core/profile-name';
import { useAuth } from '@/lib/auth-context';
import { useAuthPhase } from '@/lib/auth-phase';
import { useCartBadgeCount } from '@/lib/guest-cart/use-cart-badge-count';
import SiteSearch from '@/components/site-search';
import { useOrderingPaused } from '@/components/ordering-pause';
import { HeaderBell } from '@/components/header-bell';
import { useCartBumpKey } from '@/lib/cart-feedback';
import { PAGE_WIDE } from '@/lib/page-frame';
import { useShellPathname } from '@/lib/shell-pathname';
import { usePublicConfig } from '@/lib/use-public-config';
import { isDesktopNavActive, readyDesktopNav, webNavLabelsV2On } from '@/lib/web-nav';
import tubuLogo from '@/assets/tubu-logo.png';

export default function SiteHeader() {
  const { user, status } = useAuth();
  const accountName = accountDisplayName(user);
  const sessionDown = useAuthPhase() === 'unavailable';
  const pathname = useShellPathname();
  const count = useCartBadgeCount();
  const bumpKey = useCartBumpKey();
  const paused = useOrderingPaused();
  // Bộ nhãn đơn (cờ `web.nav_labels_v2_enabled`): chỉ đổi chữ hai mục; cờ tắt, chưa tải cấu hình hay API cũ thì nhãn như cũ.
  const navItems = readyDesktopNav({ labelsV2: webNavLabelsV2On(usePublicConfig()) });

  return (
    <header
      data-site-header
      className="sticky top-0 z-40 hidden md:block border-b border-stone-200 bg-stone-0/90 backdrop-blur-md"
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
    >
      {/* Hàng 1 luôn một hàng cao 64px (logo, ô tìm, chuông, giỏ, tài khoản); hàng 2 là điều hướng mục chính. Chiều cao tổng
          cố định = --header-h trong globals.css (6.75rem + 2px viền, 110px ở chữ mặc định), để cột dính của các trang đặt đúng dưới thanh. */}
      <div className={`${PAGE_WIDE} flex h-16 items-center gap-3`}>
        {/* Logo thật của thương hiệu (đã có sẵn khẩu hiệu), không dựng lại bằng biểu tượng + chữ. Không `priority`: header này `hidden md:block`, preload sẽ tải logo trên điện thoại nơi nó bị ẩn. */}
        <Link href="/" aria-label="Tubu Tree — trang chủ" className="flex min-h-11 flex-none items-center">
          <Image src={tubuLogo} alt="Tubu Tree" width={99} height={36} className="h-9 w-auto" />
        </Link>

        {/* data-site-search: html[data-tenant-host] ẩn khung này từ khung hình đầu trên host gian hàng CTV (globals.css).
            Khung luôn giữ chỗ (kể cả host gian hàng CTV, nơi ô bị ẩn) để chuông, giỏ, tài khoản không nhảy giữa các trang. */}
        <div data-site-search className="flex min-w-0 flex-1 md:max-w-2xl">
          <SiteSearch />
        </div>

        {/* Chuông, giỏ hàng & tài khoản */}
        <nav aria-label="Tài khoản và giỏ hàng" className="ml-auto flex items-center gap-2 text-sm sm:gap-3">
          <HeaderBell authed={status === 'authenticated'} />
          {!paused && (
            <Link
              href="/gio-hang"
              data-cart-target=""
              aria-label={count > 0 ? `Giỏ hàng, ${count} sản phẩm` : 'Giỏ hàng'}
              className="relative flex h-11 w-11 items-center justify-center rounded-control border border-stone-200 bg-stone-25 text-stone-700 transition hover:border-forest-600 hover:bg-forest-50 hover:text-forest-700"
            >
              <ShoppingBag className="h-5 w-5" aria-hidden="true" />
              {count > 0 && (
                <span
                  key={bumpKey}
                  aria-hidden="true"
                  className={`absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-forest-600 px-1 text-xs font-bold tabular-nums text-stone-0 shadow-card ring-2 ring-stone-0${bumpKey > 0 ? ' cart-badge-bump' : ''}`}
                >
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </Link>
          )}

          {status === 'authenticated' || sessionDown ? (
            <Link
              href="/tai-khoan"
              className="flex min-h-11 items-center gap-1.5 rounded-control border border-stone-200 bg-stone-0 px-3 text-xs font-semibold text-stone-800 shadow-card transition hover:border-stone-300 hover:bg-stone-50"
            >
              <div aria-hidden="true" className="flex h-6 w-6 items-center justify-center rounded-full bg-forest-100 text-xs font-bold text-forest-800">
                {accountName ? accountName.slice(0, 1).toUpperCase() : <User className="h-3.5 w-3.5" aria-hidden="true" />}
              </div>
              <span className="max-w-[100px] truncate">
                {givenName(accountName) ?? 'Tài khoản'}
              </span>
            </Link>
          ) : (
            <Link
              href="/dang-nhap"
              className="flex min-h-11 items-center rounded-control bg-forest-600 px-4 text-sm font-semibold text-stone-0 shadow-card transition hover:bg-forest-700 active:scale-95"
            >
              Đăng nhập
            </Link>
          )}
        </nav>
      </div>

      {/* Máy tính: 5 mục điều hướng chính ổn định (thêm "Bộ quà tặng" từ lg), không cuộn ngang ở 768px–1440px và không nhảy sau hydrate. */}
      <nav aria-label="Điều hướng chính" data-desktop-nav className="border-t border-stone-100">
        <ul className={`${PAGE_WIDE} flex h-11 items-center gap-2 text-sm lg:gap-4`}>
          {navItems.map((t) => {
            const active = isDesktopNavActive(pathname, t);
            return (
              <li key={t.path} className={t.wideOnly ? 'flex-none max-lg:hidden' : 'flex-none'}>
                <Link
                  href={t.path}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-11 min-w-11 items-center justify-center whitespace-nowrap rounded-control px-3 font-medium transition hover:bg-forest-50 hover:text-forest-700 ${active ? 'text-forest-700 underline decoration-2 underline-offset-8' : 'text-stone-700'}`}
                >
                  {t.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </header>
  );
}
