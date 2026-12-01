'use client';

import { useContext } from 'react';
import { QueryClientContext, useQuery } from '@tanstack/react-query';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { coreHttp } from './core-http';

/**
 * Ngưỡng miễn phí giao hàng cho nhãn trên thẻ. Chỉ khi cấu hình đã về từ máy chủ: giá trị mặc định của `usePublicConfig` chỉ để giữ chỗ
 * UI, hứa con số đó lên thẻ rồi đổi ý thì nhãn "Miễn phí giao hàng" chớp rồi tắt. Thẻ vẽ ngoài QueryClientProvider (test, khung dựng
 * sẵn) thì không có nhãn. Dùng chung khoá ['public-config'] nên không phát sinh request mới.
 */
export function useFreeShipThreshold(): number | null {
  const hasClient = useContext(QueryClientContext) !== undefined;
  // Có hay không có provider phía trên là cố định suốt đời một component (thêm hay bỏ provider dựng lại cả cây con), nên số hook mỗi lần vẽ
  // không đổi. Không dựng QueryClient dự phòng cho nhánh thiếu provider: chỉ cần nhập lớp đó là queryClient/queryCache/mutationCache vào chunk
  // của trang, trùng với chunk layout (~4 KB gzip ở /gio-hang).
  // eslint-disable-next-line react-hooks/rules-of-hooks -- xem trên
  return hasClient ? useThresholdQuery() : null;
}

function useThresholdQuery(): number | null {
  return useQuery({ ...publicConfigQuery(coreHttp), staleTime: 5 * 60_000, select: (c) => c.freeshipThreshold }).data ?? null;
}
