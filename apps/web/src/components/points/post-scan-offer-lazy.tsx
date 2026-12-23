'use client';

import dynamic from 'next/dynamic';

/**
 * Một điểm tải lười cho thẻ gợi ý sau khi quét (w55-01), như `repurchase-due-card-lazy.tsx`: chỉ khách vừa gửi mã thành công mới cần, nên không vào gói của `/quet-ma`.
 * Không vẽ ở máy chủ: thẻ chỉ hiện sau khi có kết quả gửi mã.
 */
export const PostScanOffer = dynamic(() => import('./post-scan-offer'), { ssr: false });

/** Kệ mua tiếp của khách chưa đăng nhập. Tải mảnh JS hỏng (mạng rớt, bản web vừa đổi) thì bỏ kệ: để lỗi ném ra là mất cả thẻ kết quả vừa quét. */
export const ScanShopShelf = dynamic(() => import('./scan-shop-shelf').catch(() => ({ default: () => null })), { ssr: false });
