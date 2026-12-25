'use client';

import dynamic from 'next/dynamic';

/** Tách khỏi JS mở trang chi tiết, cùng cách và cùng lý do với `app/not-found-lazy.tsx`. */
export const ProductNotFoundLazy = dynamic(() => import('./not-found-view').then((m) => m.ProductNotFoundView));
