'use client';

import dynamic from 'next/dynamic';

/**
 * Thân dải câu chuyện ở chunk riêng: món không có câu chuyện không tải gì. HTML vẫn dựng đủ ở máy chủ, nên không bọc Suspense (xem `app/not-found-lazy.tsx`).
 * Phải nằm trong tệp client: `dynamic` gọi từ server component không tách chunk.
 */
export const PdpStoryBand = dynamic(() => import('./pdp-story-band').then((m) => m.PdpStoryBand));
