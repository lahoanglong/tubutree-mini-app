'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { meSummaryQuery } from '@tubutree/app-core/api/me-summary';
import { coreHttp } from '@/lib/core-http';
import { homeText } from '@/lib/home-text';
import { isWebRouteReady } from '@/lib/route-map';

/**
 * Chuông thông báo ở thanh đầu máy tính, mọi trang. Dùng chung /me/summary (khoá ['me-summary']) với trang Thông báo, HomeHeader
 * của điện thoại, Cá nhân và thanh đáy nên không thêm request, và chỉ đếm chứ không tải danh sách tin. Khách chưa đăng nhập không có chuông.
 * `staff`: thanh đầu quản trị, hiện ở mọi khổ và tự đếm lại mỗi phút vì nhân viên để mở một màn cả ca mà vẫn phải thấy tin Đơn mới.
 */
export function HeaderBell({ authed, staff = false }: { authed: boolean; staff?: boolean }) {
  // Thanh đầu của khách chỉ hiện từ md; điện thoại có chuông riêng ở Trang chủ, nên không gọi thêm request ở đó (giữ như trước khi có chuông này).
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      setWide(true);
      return;
    }
    const mq = window.matchMedia('(min-width: 768px)');
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  const q = useQuery({
    ...meSummaryQuery(coreHttp),
    select: (s) => s.unreadNotifications,
    enabled: authed && (staff || wide),
    ...(staff ? { refetchInterval: 60_000, refetchOnWindowFocus: true } : {}),
  });
  if (!authed || !isWebRouteReady('/tai-khoan/thong-bao')) return null;
  const unread = q.data ?? 0;
  return (
    <Link
      href="/tai-khoan/thong-bao"
      aria-label={unread > 0 ? homeText.notificationsUnread(unread) : homeText.notifications}
      className="relative flex h-11 w-11 items-center justify-center rounded-control border border-stone-200 bg-stone-25 text-stone-700 transition hover:border-forest-600 hover:bg-forest-50 hover:text-forest-700"
    >
      <Bell className="h-5 w-5" aria-hidden="true" />
      {unread > 0 && (
        <span
          role="img"
          aria-label={homeText.unreadBadge(unread)}
          // Thanh đầu quản trị ở điện thoại chỉ hở 4px phía trên nút: chấm nhô cao như ở trang khách sẽ bị mép màn hình cắt.
          className={`absolute flex h-5 min-w-5 items-center justify-center rounded-full bg-promo-solid px-1 text-xs font-bold text-stone-900 shadow-card ring-2 ring-stone-0 ${staff ? '-right-1 -top-0.5' : '-right-1.5 -top-1.5'}`}
        >
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </Link>
  );
}
