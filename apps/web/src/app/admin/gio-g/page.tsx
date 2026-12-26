'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';

/**
 * Bảng kiểm Giờ G nay là tab "Mở bán" của Sức khoẻ hệ thống; địa chỉ này giữ lại cho link và dấu trang cũ. Chỉ ADMIN: các điểm cuối
 * `admin/golive` chỉ nhận ADMIN.
 */
export default function GoLiveCockpitPage() {
  const { user, status, initialized } = useAuth();
  const router = useRouter();
  const isAdmin = initialized && status === 'authenticated' && user?.role === 'ADMIN';
  useEffect(() => {
    if (isAdmin) router.replace('/admin?tab=opsHealth#mo-ban');
  }, [isAdmin, router]);

  if (!initialized || status === 'loading') return <Center>Đang tải…</Center>;
  if (status !== 'authenticated')
    return (
      <Center>
        Cần đăng nhập tài khoản quản trị.{' '}
        <Link href="/dang-nhap" className="inline-flex min-h-[44px] items-center font-semibold text-forest-700 underline">
          Đăng nhập
        </Link>
      </Center>
    );
  if (user?.role !== 'ADMIN') return <Center>Chỉ quản trị viên mới xem được Bảng kiểm Giờ G.</Center>;

  return <Center>Đang mở Bảng kiểm Giờ G…</Center>;
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
