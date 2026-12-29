'use client';

import { useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Leaf, LogOut, Settings, Store } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { isPortalPath } from '@/lib/site';
import { HeaderBell } from '@/components/header-bell';
import { BTN_SECONDARY } from './ui-classes';

// Tải riêng: thanh này nằm trong khung chung của mọi trang, khách không phải tải mã của nút chỉ quản trị viên thấy.
const OpenMssButton = dynamic(() => import('./open-mss-button').then((m) => m.OpenMssButton), { ssr: false });

/** Nhãn cổng theo đường dẫn; null ở trang khách. /admin gồm cả POS (/admin/pos). */
export function portalLabel(pathname: string | null | undefined): string | null {
  if (!isPortalPath(pathname)) return null;
  return pathname === '/admin' || pathname!.startsWith('/admin/') ? 'Quản trị' : 'Đối tác';
}

/** Biến CSS giữ chiều cao thật của thanh đầu cổng; thanh dính của admin-nav đọc đúng tên này (`var(--portal-header-h, …)`) để khỏi nằm dưới thanh. */
const PORTAL_HEADER_H_VAR = '--portal-header-h';

/**
 * Thanh đầu riêng của quản trị, POS và đối tác. Thay SiteHeader (giỏ hàng, tìm sản phẩm, tài khoản khách) vốn vô nghĩa ở đây
 * và chiếm chỗ của bảng làm việc. Không có h1: mỗi trang tự giữ tiêu đề của mình.
 */
export default function PortalHeader() {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const label = portalLabel(pathname);
  const headerRef = useRef<HTMLElement>(null);
  const shown = label !== null;
  // Chiều cao thay đổi theo khổ chữ, inset tai thỏ và việc nút chữ co lại ở máy hẹp: đo thật thay vì đoán một hằng số.
  useEffect(() => {
    const el = headerRef.current;
    if (!shown || !el) return;
    const root = document.documentElement;
    const sync = () => root.style.setProperty(PORTAL_HEADER_H_VAR, `${el.getBoundingClientRect().height}px`);
    sync();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', sync);
      return () => {
        window.removeEventListener('resize', sync);
        root.style.removeProperty(PORTAL_HEADER_H_VAR);
      };
    }
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty(PORTAL_HEADER_H_VAR);
    };
  }, [shown]);
  if (!label) return null;

  return (
    <header ref={headerRef} className="sticky top-0 z-40 border-b border-stone-200 bg-stone-0/90 backdrop-blur-md" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
      {/* Có nút Mở MSS thì màn hẹp không đủ chỗ: dưới 1024px ẩn tên người dùng, dưới 768px ẩn nút Về cửa hàng (logo cũng về đó), ở điện thoại ẩn cả chữ Tubu Tree. */}
      <div className="group/bar mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-1 sm:gap-3 sm:py-2">
        <Link href="/" className="flex min-h-[44px] min-w-[44px] items-center gap-2 whitespace-nowrap sm:gap-2.5" aria-label={`Tubu Tree, cổng ${label}`}>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-forest-600 text-stone-0 shadow-card">
            <Leaf className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-display text-base font-semibold leading-tight tracking-tight text-stone-900 max-[399px]:sr-only max-sm:group-has-[[data-open-mss]]/bar:sr-only sm:text-lg">Tubu Tree</span>
          <span data-portal-label className="shrink-0 rounded-control max-[359px]:sr-only bg-forest-50 px-2 py-0.5 text-xs font-semibold text-forest-700">
            {label}
          </span>
        </Link>

        <nav aria-label="Điều hướng cổng" className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Link href="/" className={`${BTN_SECONDARY} max-md:group-has-[[data-open-mss]]/bar:hidden inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] justify-center text-xs max-sm:px-3`}>
            <Store className="h-4 w-4" aria-hidden="true" />
            <span className="max-sm:sr-only">Về cửa hàng</span>
          </Link>
          {user && (
            <>
              <span data-portal-user className="hidden max-w-[120px] truncate text-xs font-semibold text-stone-800 sm:block max-lg:group-has-[[data-open-mss]]/bar:hidden">
                {user.fullName ? user.fullName.split(' ').slice(-1)[0] : 'Tài khoản'}
              </span>
              {(user.role === 'ADMIN' || user.role === 'STAFF') && label === 'Quản trị' && <HeaderBell authed staff />}
              {user.role === 'ADMIN' && label === 'Quản trị' && <OpenMssButton />}
              {/* Chỉ ADMIN, chỉ ở /admin: lối thẳng tới Cấu hình (Bật/tắt tính năng...). Thẻ <a> thường để trang nạp lại và đọc ?tab=config, vì /admin chỉ đọc URL lúc mở. */}
              {user.role === 'ADMIN' && label === 'Quản trị' && (
                <a href="/admin?tab=config" data-portal-settings className={`${BTN_SECONDARY} inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] justify-center text-xs max-sm:px-3`}>
                  <Settings className="h-4 w-4" aria-hidden="true" />
                  <span className="max-sm:sr-only">Cài đặt</span>
                </a>
              )}
              <button type="button" onClick={() => void logout()} className={`${BTN_SECONDARY} inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] justify-center text-xs max-sm:px-3`}>
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="max-sm:sr-only">Đăng xuất</span>
              </button>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
