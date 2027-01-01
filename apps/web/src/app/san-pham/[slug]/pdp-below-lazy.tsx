'use client';

import dynamic from 'next/dynamic';

/**
 * Khối dưới màn đầu có sẵn HTML từ máy chủ, mã ở chunk riêng để không giành đường truyền và lượt hydrate với nút mua. Không đặt `loading`, không bọc
 * Suspense: có ranh giới đó thì context đổi lúc chunk chưa về làm React bỏ HTML máy chủ (lazy-blocks-hydrate.spec.tsx).
 */
export const PdpRails = dynamic(() => import('./pdp-rails').then((m) => m.PdpRails));
export const PdpBundles = dynamic(() => import('./pdp-bundles').then((m) => m.PdpBundles));
export const PdpCompare = dynamic(() => import('./pdp-compare').then((m) => m.PdpCompare));
