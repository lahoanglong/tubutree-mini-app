'use client';

import Link from 'next/link';
import BackLink from '@/components/back-link';
import { useAuth } from '@/lib/auth-context';
import { PromoRoiBoard } from './promo-roi-board';

/**
 * "Hiệu quả khuyến mãi": chi phí quà, mã, Điểm Xanh, miễn phí giao của một sự kiện quay quà so với doanh thu tăng thêm và tỉ lệ khách quay
 * có đơn từ ngưỡng freeship. Chỉ ADMIN (điểm cuối `admin/analytics/promo-roi` chỉ nhận ADMIN), chỉ đọc.
 */
export default function PromoRoiPage() {
  const { user, status, initialized } = useAuth();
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
  if (user?.role !== 'ADMIN') return <Center>Chỉ quản trị viên xem được trang này.</Center>;
  return (
    <main id="admin-main" className="mx-auto w-full max-w-md px-4 py-6 text-stone-900 md:max-w-2xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="min-w-0 break-words font-display text-xl font-semibold">Hiệu quả khuyến mãi</h1>
        <BackLink href="/admin" showOnPhone>
          ← Trang quản trị
        </BackLink>
      </div>
      <div className="mt-4">
        <PromoRoiBoard />
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
