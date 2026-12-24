'use client';

import Link from 'next/link';
import BackLink from '@/components/back-link';
import { useAuth } from '@/lib/auth-context';
import { ReminderPreviewBoard } from './reminder-preview-board';

/** "Xem trước tin nhắc": chữ mẫu, cờ và số khách sẽ nhận của từng tin nhắc khách quay lại. Chỉ ADMIN, chỉ đọc: không có nút gửi hay đổi cờ. */
export default function ReminderPreviewPage() {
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
    <main id="admin-main" className="mx-auto w-full max-w-md px-4 py-6 text-stone-900 md:max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="min-w-0 break-words font-display text-xl font-semibold">Xem trước tin nhắc</h1>
        <BackLink href="/admin" showOnPhone>
          ← Trang quản trị
        </BackLink>
      </div>
      <div className="mt-4">
        <ReminderPreviewBoard />
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
