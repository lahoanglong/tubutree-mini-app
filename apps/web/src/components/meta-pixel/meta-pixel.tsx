'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { metaPageView, startMetaPixel, stopMetaPixel } from '@/lib/meta-pixel';

/**
 * Meta Pixel của web (R57). Gắn âm thầm khi cấu hình công khai có ID (không hỏi đồng ý, theo chủ chốt 12/12), trừ khách bật Do Not Track và trình duyệt
 * tự động: `fbevents.js` chỉ nạp sau sự kiện `load`, `autoConfig` tắt, và chỉ trang công khai không mang tham số lạ mới gửi gì (`lib/meta-pixel-policy.ts`).
 * Chính sách bảo mật ghi rõ site dùng Meta Pixel.
 */
export function MetaPixel({ id }: { id: string }) {
  const pathname = usePathname() ?? '/';
  useEffect(() => {
    startMetaPixel(id);
    // Trang mở đầu không đủ điều kiện riêng tư (trang giới thiệu lạ) hoặc lượt không được đo: pixel không nạp, mọi sự kiện sau đó là không làm gì.
    if (typeof window.fbq !== 'function') {
      stopMetaPixel();
      return;
    }
    // Lượt đầu là PageView của trang đang mở; các lượt sau là chuyển trang phía client.
    metaPageView(pathname, window.location.search);
  }, [id, pathname]);
  return null;
}
