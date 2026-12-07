'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { sale1212Query } from '@tubutree/app-core/queries/campaign';
import { sale1212View, type Sale1212View } from '@tubutree/app-core/sale-1212-view';
import { serverNow } from '@tubutree/app-core/server-clock';
import { coreHttp } from '@/lib/core-http';
import { usePublicConfig } from '@/lib/use-public-config';

/**
 * Khối 12.12 của Trang chủ: cờ công khai (`sale1212Enabled`, đã có trong cấu hình dựng sẵn) bật mới gọi `GET /campaigns/sale-1212`; tắt thì KHÔNG có request nào
 * và hook trả null. Lần vẽ đầu (server và hydrate) luôn null để HTML khớp; sau hydrate so hạn với giờ máy chủ đã đồng bộ (cùng đồng hồ với đếm ngược) và tự ẩn khi qua hạn (kể cả khi trang mở sẵn qua nửa đêm 12/12).
 */
export function useSale1212(initialConfig?: PublicConfig): Sale1212View | null {
  const cfg = usePublicConfig(initialConfig);
  const on = cfg.sale1212Enabled === true;
  const q = useQuery({ ...sale1212Query(coreHttp), enabled: on, staleTime: 60_000, retry: false });
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!on) return;
    setNow(serverNow());
    const id = window.setInterval(() => setNow(serverNow()), 30_000);
    return () => window.clearInterval(id);
  }, [on]);
  if (!on || now === null) return null;
  return sale1212View(q.data, now);
}
