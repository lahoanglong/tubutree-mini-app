'use client';

import { useEffect, useState } from 'react';
import { wheelCopy } from '@tubutree/app-core/commerce/event-wheel';
import { useAuth } from '@/lib/auth-context';
import { actionErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import { usePublicConfig } from '@/lib/use-public-config';
import { takeZaloLinkResult } from '@/lib/zalo-link';

/** Sự kiện chỉ cho tài khoản Zalo: lời báo và nút nối Zalo, nối xong quay lại `returnTo`. Dùng ở vòng quay, đố vui, phân loại rác. */
export function NeedZaloCard({ returnTo }: { returnTo: string }) {
  const cfg = usePublicConfig();
  const { startZaloLink } = useAuth();
  const [error, setError] = useState('');
  // Vừa từ Zalo quay lại mà nối không được: trang nhận mã để lại lý do, đọc một lần.
  useEffect(() => {
    const back = takeZaloLinkResult();
    if (back && back.kind !== 'linked') setError(back.message);
  }, []);
  return (
    <div className="mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4">
      <p className="text-sm text-[color:var(--color-text-primary)]">{wheelCopy.needZalo}</p>
      {/* Đăng nhập Zalo trên web chờ Zalo duyệt ứng dụng (cờ auth.zalo_link_public): cờ tắt thì chỉ báo chữ. */}
      {cfg.zaloLinkPublic === true && (
        <button
          type="button"
          className={`${ui.btnPrimary} mt-3 w-full`}
          onClick={() => {
            setError('');
            void startZaloLink(returnTo).catch((e: unknown) => setError(actionErrorText(e)));
          }}
        >
          {wheelCopy.loginZalo}
        </button>
      )}
      {error && <p role="alert" className={`mt-2 ${ui.error}`}>{error}</p>}
    </div>
  );
}
