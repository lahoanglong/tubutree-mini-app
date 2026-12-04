'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { CampaignWatchBoard } from './campaign-watch-board';

/**
 * "Theo dõi 12.12": một màn chỉ đọc cho người trực ngày chiến dịch (đơn theo giờ, thanh toán lỗi, món bán nhiều, hàng sắp hết, lỗi khách gặp).
 * Chỉ ADMIN (điểm cuối `admin/dashboard/campaign-watch` chỉ nhận ADMIN) và chỉ có số liệu khi cờ `admin.campaign_watch_enabled` bật (mặc định tắt).
 */
export default function CampaignWatchPage() {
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
  if (user?.role !== 'ADMIN') return <Center>Chỉ quản trị viên mới xem được trang Theo dõi 12.12.</Center>;

  return (
    <main id="admin-main" className="mx-auto w-full max-w-2xl px-4 py-6 text-stone-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="min-w-0 break-words font-display text-xl font-semibold">Theo dõi 12.12</h1>
        <Link href="/admin" className="inline-flex min-h-[44px] items-center text-sm font-medium text-forest-700 underline">
          ← Về trang quản trị
        </Link>
      </div>
      <div className="mt-4">
        <CampaignWatchBoard />
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
