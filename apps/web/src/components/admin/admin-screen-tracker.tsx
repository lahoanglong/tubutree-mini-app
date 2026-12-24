'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useOptionalAuth } from '@/lib/auth-context';
import { apiFetch } from '@/lib/client-api';

/** Tên màn của một trang riêng trong quản trị: đoạn đầu sau `/admin/`, bỏ phần sau (mã bài, mã đơn). `/admin` là trang tab, tự đếm theo tab. */
export function screenOfPath(path: string | null): string | null {
  return /^\/admin\/([A-Za-z][A-Za-z0-9-]{0,59})(?:\/|$)/.exec(path ?? '')?.[1] ?? null;
}

/** Đếm một lượt mở màn (chỉ gửi tên màn). Gửi ngầm: lỗi thì mất một lượt đếm, không làm phiền người đang làm việc. */
export function AdminScreenTracker({ screen }: { screen: string }) {
  useEffect(() => {
    void apiFetch('/admin/screen-views', { method: 'POST', body: { screen } }).catch(() => undefined);
  }, [screen]);
  return null;
}

/** Đếm các trang riêng (`/admin/cam-nang`, `/admin/pos`…); đặt một chỗ ở layout nên trang thêm sau này tự được đếm. */
export function AdminPageTracker() {
  const screen = screenOfPath(usePathname());
  const auth = useOptionalAuth();
  const role = auth?.initialized && auth.status === 'authenticated' ? auth.user?.role : undefined;
  return screen && (role === 'ADMIN' || role === 'STAFF') ? <AdminScreenTracker screen={screen} /> : null;
}
