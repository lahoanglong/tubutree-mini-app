'use client';

import dynamic from 'next/dynamic';

/** Thân dải câu chuyện ở chunk riêng, vẫn dựng ở máy chủ nên HTML và SEO giữ nguyên. Phải nằm trong tệp client: `dynamic` gọi từ server component không tách chunk. */
export const PdpStoryBand = dynamic(() => import('./pdp-story-band').then((m) => m.PdpStoryBand));
