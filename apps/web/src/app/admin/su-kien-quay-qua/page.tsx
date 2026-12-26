'use client';

import Link from 'next/link';
import BackLink from '@/components/back-link';
import { HelpButton } from '@/components/admin/help-button';
import { useAuth } from '@/lib/auth-context';
import { WheelAdmin } from './wheel-admin';

/** Sự kiện quay quà: quà, tỉ lệ trúng, nhiệm vụ, lãi lỗ, nhật ký của một đợt quay. Chỉ ADMIN (mọi API của trang chỉ nhận ADMIN). */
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
    <main id="admin-main" className="mx-auto w-full max-w-md px-4 pb-6 pt-1 text-stone-900 md:max-w-3xl">
      <div className="mb-2 flex flex-wrap items-center gap-x-2">
        <h1 className="min-w-0 break-words font-display text-base font-semibold md:text-xl">Sự kiện quay quà</h1>
        <HelpButton>
          <p>Tạo vòng quay cho Giáng Sinh, Tết, 8/3, 20/10. Khách chỉ thấy khi sự kiện đang bật, trong thời gian chạy và cờ “Vòng quay quà sự kiện theo mùa” đang bật.</p>
          <p>Lượt quay thêm (nhiệm vụ kênh, đố vui, Phân loại rác) cần bật thêm cờ “Lượt quay thêm từ nhiệm vụ và trò chơi”.</p>
        </HelpButton>
        <div className="ml-auto">
          <BackLink href="/admin" showOnPhone>
            ← Trang quản trị
          </BackLink>
        </div>
      </div>
      <WheelAdmin />
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
