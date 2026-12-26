'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { EcoFactsCard } from '@/components/admin/eco-facts-card';
import { HelpDrawerButton } from '@/components/admin/help-drawer-button';
import BackLink from '@/components/back-link';

/** "Sự thật xanh" có nguồn cho nhãn thẻ, trang sản phẩm và Hộ chiếu Xanh. Chỉ ADMIN: các điểm cuối `admin/eco-facts` của API chỉ nhận ADMIN. */
export default function EcoFactsAdminPage() {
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
  if (user?.role !== 'ADMIN') return <Center>Chỉ quản trị viên mới duyệt được sự thật xanh.</Center>;

  return (
    <main id="admin-main" className="mx-auto w-full max-w-2xl px-4 py-4 text-stone-900 md:max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="min-w-0 break-words font-display text-xl font-semibold">Sự thật xanh</h1>
          <HelpDrawerButton title="Sự thật xanh dùng thế nào">
            <p>Mỗi dòng là một sự thật về bao bì hay giấy tờ của một sản phẩm, kèm link nguồn. Không ghi số khi chưa có nguồn.</p>
            <p>
              Chỉ dòng đã duyệt mới hiện cho khách. Trên thẻ và trang sản phẩm: khi công tắc &quot;Nhãn xanh có nguồn&quot; bật ở Cấu hình. Trong Hộ chiếu Xanh: khi công tắc
              &quot;Hộ chiếu Xanh&quot; bật ở Trung tâm tăng trưởng.
            </p>
          </HelpDrawerButton>
        </div>
        <BackLink href="/admin" showOnPhone>
          ← Trang quản trị
        </BackLink>
      </div>
      <div className="mt-2">
        <EcoFactsCard />
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
