'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { LoadError } from '@/components/admin/ui';
import BackLink from '@/components/back-link';
import { getOpsAccess } from '@/lib/admin-client';
import { useAuth } from '@/lib/auth-context';
import { PackingDesk } from './packing-desk';

/** Màn "Quét đóng gói" cho kho (ADMIN và nhân viên KHO): tra mã đơn bằng `GET /staff/packing/lookup` rồi chụp ảnh gói hàng. Thiết kế cho 375px. */
export default function PackingPage() {
  const { user, status, initialized } = useAuth();
  const role = user?.role;
  const accessQ = useQuery({ queryKey: ['admin-ops-access'], queryFn: getOpsAccess, enabled: status === 'authenticated' && role === 'STAFF' });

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
  if (role === 'STAFF' && accessQ.isLoading) return <Center>Đang tải…</Center>;
  if (role === 'STAFF' && accessQ.isError)
    return (
      <Center>
        <LoadError message="Không tải được quyền của bạn." onRetry={() => accessQ.refetch()} retrying={accessQ.isFetching} />
      </Center>
    );
  const allowed = role === 'ADMIN' || (role === 'STAFF' && (accessQ.data?.staffPermissions ?? []).includes('KHO'));
  if (!allowed) return <Center>Chỉ quản trị viên và nhân viên kho dùng được màn đóng gói.</Center>;

  return (
    <main id="admin-main" className="mx-auto w-full max-w-md px-4 py-6 text-stone-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="min-w-0 break-words font-display text-xl font-semibold">Quét đóng gói</h1>
        <BackLink href="/admin" showOnPhone>
          ← Trang quản trị
        </BackLink>
      </div>
      <p className="mt-2 text-sm text-stone-600">Quét hoặc gõ mã đơn để xem đơn trước khi đóng gói.</p>
      <div className="mt-4">
        <PackingDesk />
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
