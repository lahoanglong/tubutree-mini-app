'use client';

import dynamic from 'next/dynamic';

/**
 * Next tải mã của trang 404 kèm MỌI trang; thân nằm ở chunk riêng thì chỉ trang 404 thật mới tải. Không đặt `loading` và không bọc Suspense: có ranh giới đó thì
 * context đổi lúc chunk chưa về làm React bỏ HTML máy chủ, khách thấy trang trắng một nhịp (lazy-blocks-hydrate.spec.tsx).
 */
export const NotFoundLazy = dynamic(() => import('./not-found-view').then((m) => m.NotFoundView));
