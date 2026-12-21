'use client';

import Link from 'next/link';
import BackLink from '@/components/back-link';
import { useAuth } from '@/lib/auth-context';
import { EventWheelDesk } from './event-wheel-desk';

export default function SeasonalEventAdminPage() {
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
  if (user?.role !== 'ADMIN') return <Center>Chỉ quản trị viên dùng được màn này.</Center>;
  return (
    <main id="admin-main" className="mx-auto w-full max-w-md px-4 py-6 text-stone-900 md:max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="min-w-0 break-words font-display text-xl font-semibold">Sự kiện quay quà</h1>
        <BackLink href="/admin" showOnPhone>
          ← Trang quản trị
        </BackLink>
      </div>
      <p className="mt-2 text-sm text-stone-600">Tạo vòng quay cho Giáng Sinh, Tết, 8/3, 20/10. Khách chỉ thấy khi sự kiện đang bật, trong thời gian chạy và cờ “Vòng quay quà sự kiện theo mùa” đang bật.</p>
      <Link href="/admin/su-kien-quay-qua/nhiem-vu" className="mt-2 inline-flex min-h-[44px] items-center text-sm font-semibold text-forest-700 underline">
        Lượt quay thêm: nhiệm vụ kênh, đố vui, Phân loại rác
      </Link>
      <div className="mt-4">
        <EventWheelDesk />
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
