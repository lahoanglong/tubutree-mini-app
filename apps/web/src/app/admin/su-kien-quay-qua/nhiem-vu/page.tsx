'use client';

import Link from 'next/link';
import BackLink from '@/components/back-link';
import { useAuth } from '@/lib/auth-context';
import { EventQuestsDesk } from './quests-desk';

export default function EventQuestsAdminPage() {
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
        <h1 className="min-w-0 break-words font-display text-xl font-semibold">Lượt quay thêm</h1>
        <BackLink href="/admin/su-kien-quay-qua" showOnPhone>
          ← Sự kiện quay quà
        </BackLink>
      </div>
      <p className="mt-2 text-sm text-stone-600">
        Nhiệm vụ theo dõi kênh, chia sẻ, mời bạn, Đố vui môi trường và trò Phân loại rác cho từng sự kiện. Khách chỉ thấy khi cờ “Lượt quay thêm từ nhiệm vụ và trò chơi” và cờ vòng quay đều bật.
      </p>
      <div className="mt-4">
        <EventQuestsDesk />
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
