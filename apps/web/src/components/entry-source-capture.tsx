'use client';

import { useEffect } from 'react';
import { trackWebEvent } from '@/lib/analytics';
import { captureFirstTouch } from '@/lib/entry-source';
import { reportLinkClick } from '@/lib/link-click';
import { captureSellerLink } from '@/lib/seller-link';

/**
 * Bắt `?src=`/`utm_*`/`card=` ở BẤT KỲ trang nào (QR, link bio, link OA thường trỏ thẳng trang sản phẩm) và nhớ nguồn chạm đầu;
 * link CTV có `?l=` thì báo một click; link người bán gửi tay thì nhớ và báo một lượt mở.
 */
export function EntrySourceCapture() {
  useEffect(() => {
    captureFirstTouch();
    const link = captureSellerLink(window.location.search);
    if (link) trackWebEvent('seller_link_opened', { link });
    reportLinkClick(window.location.search);
  }, []);
  return null;
}
