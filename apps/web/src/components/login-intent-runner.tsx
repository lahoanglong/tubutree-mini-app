'use client';

import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthPhase } from '@/lib/auth-phase';
import { dropLoginIntentElsewhere, dropSeenLoginIntent, takeLoginIntent } from '@/lib/login-intent';
import { announceNotice } from '@/lib/notice';
import { useShellPathname } from '@/lib/shell-pathname';

/** Còn trong đường đăng nhập: các trang nhận mã, và Điều khoản/Chính sách mở từ chính trang đăng nhập. */
const LOGIN_FLOW = /^\/(dang-nhap|chinh-sach)(\/|$)/;

/**
 * Làm nốt lần bấm tim trước khi đăng nhập, và quên việc của lần đăng nhập bỏ dở. Đặt ở khung chung vì trang quay về có thể không vẽ lại đúng thẻ khách đã bấm
 * (danh sách đã lật trang, kệ đổi món). Mở nhóm và vào nhóm do chính màn đó làm nốt.
 */
export function LoginIntentRunner() {
  const phase = useAuthPhase();
  const pathname = useShellPathname();
  const qc = useQueryClient();
  useEffect(() => {
    if (LOGIN_FLOW.test(pathname ?? '')) return;
    if (phase === 'guest') dropSeenLoginIntent();
    if (phase !== 'authenticated') return;
    // Việc báo hàng về đăng ký theo `pending-restock.ts`; ở đây chỉ dọn câu lý do.
    takeLoginIntent('restock');
    const intent = takeLoginIntent('wishlist');
    if (!intent) {
      dropLoginIntentElsewhere(pathname);
      return;
    }
    import('./catalog/wishlist-heart')
      .then((m) => m.saveToWishlist(qc, intent.id))
      .then(
        (saved) => {
          if (saved) announceNotice('Đã lưu vào Yêu thích.');
        },
        () => announceNotice('Chưa lưu được vào Yêu thích. Bạn bấm lại nhé.'),
      );
  }, [phase, pathname, qc]);
  return null;
}
