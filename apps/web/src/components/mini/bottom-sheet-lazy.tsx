'use client';

import dynamic from 'next/dynamic';

/** BottomSheet tải riêng cho trang có tấm chỉ hiện khi khách mở: lúc đóng BottomSheet không vẽ gì nên khung chờ rỗng giữ nguyên giao diện. */
export const BottomSheetLazy = dynamic(() => import('./bottom-sheet').then((m) => m.BottomSheet), { ssr: false, loading: () => null });
