'use client';

import Link from 'next/link';
import BackLink from '@/components/back-link';
import { useAuth } from '@/lib/auth-context';
import { SellerLinkDesk } from './seller-link-desk';
import { SellerLinkResults } from './seller-link-results';

/** Màn "Link bán hàng" (chỉ ADMIN): tạo link gắn nguồn để người bán tự gửi, in mã QR, xem kết quả theo từng link. Thiết kế cho 375px. */
export default function SellerLinksPage() {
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
    <main id="admin-main" className="mx-auto w-full max-w-md px-4 py-6 text-stone-900 md:max-w-2xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="min-w-0 break-words font-display text-xl font-semibold">Link bán hàng</h1>
        <BackLink href="/admin" showOnPhone>
          ← Trang quản trị
        </BackLink>
      </div>
      <p className="mt-2 text-sm text-stone-600">Mỗi nơi gửi một link riêng để biết link nào ra đơn. Bạn tự gửi tay, web không tự gửi tin.</p>
      <div className="mt-4 space-y-6">
        <SellerLinkDesk />
        <SellerLinkResults />
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
