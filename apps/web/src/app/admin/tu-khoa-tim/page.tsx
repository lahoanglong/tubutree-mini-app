'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { SearchTermsCard } from '@/components/admin/search-terms-card';
import { HelpDrawerButton } from '@/components/admin/help-drawer-button';
import BackLink from '@/components/back-link';

/** "Từ khoá tìm kiếm": từ đồng nghĩa và cụm tìm phổ biến dự phòng của ô tìm. Chỉ ADMIN: `admin/search-synonyms` và khoá cấu hình chỉ nhận ADMIN. */
export default function SearchTermsAdminPage() {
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
  if (user?.role !== 'ADMIN') return <Center>Chỉ quản trị viên mới sửa được từ khoá tìm kiếm.</Center>;

  return (
    <main id="admin-main" className="mx-auto w-full max-w-2xl px-4 py-4 text-stone-900 md:max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="min-w-0 break-words font-display text-xl font-semibold">Từ khoá tìm kiếm</h1>
          <HelpDrawerButton title="Từ khoá tìm kiếm dùng thế nào">
            <p>
              Tìm chưa ra: cụm khách gõ mà không ra món nào, nhiều lượt nhất trước (đã bỏ email, số điện thoại, chuỗi gõ bừa). Bấm cụm gợi ý &ldquo;→ …&rdquo; là tạo từ đồng
              nghĩa ngay. Gợi ý lấy từ cụm tìm phổ biến dự phòng và cụm khách hay tìm ra hàng, khớp cả có dấu lẫn không dấu. &ldquo;Tự gõ&rdquo; điền sẵn cụm vào ô bên dưới
              để bạn gõ cụm tìm thay khác.
            </p>
            <p>
              Từ đồng nghĩa: có tác dụng khi công tắc &quot;Ô tìm chịu gõ sai&quot; bật ở Cấu hình. Chữ được lưu không dấu. Khách thấy thay đổi sau tối đa 5 phút.
            </p>
            <p>
              Cụm tìm phổ biến dự phòng: có tác dụng khi công tắc &quot;Hàng Tìm phổ biến ở ô tìm&quot; bật ở Cấu hình. Dùng khi 14 ngày qua chưa đủ 4 cụm, mỗi cụm cần từ 3
              người tìm ra hàng. Khách thấy thay đổi sau tối đa 1 giờ.
            </p>
          </HelpDrawerButton>
        </div>
        <BackLink href="/admin" showOnPhone>
          ← Trang quản trị
        </BackLink>
      </div>
      <div className="mt-2">
        <SearchTermsCard />
      </div>
    </main>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
